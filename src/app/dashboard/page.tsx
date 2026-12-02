import mongoose from "mongoose";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ActivityLog, connectDB, isValidObjectId, Project } from "@/lib/db";
import { ProjectList } from "@/components/project-list";
import AppShell from "@/components/app-shell";
import { Icon } from "@/components/icons";

/* ---------------------------------------------------------
 * Dashboard — Overview: metric bento CyberNet
 * Menggunakan ObjectId eksplisit untuk agregasi & ActivityLog asli.
 * ------------------------------------------------------- */
export const dynamic = "force-dynamic";

type DashboardProjectRow = {
  _id: unknown;
  name: string;
  description?: string;
  status: string;
  tags?: string[];
  topology?: { nodes?: unknown[] };
  updatedAt: Date | string;
};

type ActivityRow = {
  _id: unknown;
  action: string;
  metadata?: { name?: string };
  createdAt: Date | string;
};

const ACTION_LABEL: Record<string, string> = {
  project_created: "Membuat proyek",
  project_updated: "Memperbarui proyek",
  project_deleted: "Menghapus proyek",
  project_duplicated: "Menduplikasi proyek",
  project_shared: "Membagikan proyek",
  ai_generated_topology: "AI membuat topologi",
  ai_generated_config: "AI membuat config",
  config_exported: "Mengekspor konfigurasi",
  version_snapshot_created: "Menyimpan versi",
  login: "Masuk ke akun",
};

export default async function DashboardPage() {
  const session = await auth();
  if (!session?.user?.id || !isValidObjectId(session.user.id)) redirect("/login");

  const ownerObjectId = new mongoose.Types.ObjectId(session.user.id);

  await connectDB();
  const [projects, totalProjects, completedCount, draftCount, nodeTotal, recentLogs] =
    await Promise.all([
      Project.find({ ownerId: ownerObjectId, deletedAt: null })
        .sort({ updatedAt: -1 })
        .limit(50)
        .select("name description status tags topology.nodes updatedAt")
        .lean<DashboardProjectRow[]>(),
      Project.countDocuments({ ownerId: ownerObjectId, deletedAt: null }),
      Project.countDocuments({
        ownerId: ownerObjectId,
        deletedAt: null,
        status: "completed",
      }),
      Project.countDocuments({
        ownerId: ownerObjectId,
        deletedAt: null,
        status: "draft",
      }),
      Project.aggregate<{ _id: null; total: number }>([
        { $match: { ownerId: ownerObjectId, deletedAt: null } },
        { $project: { n: { $size: { $ifNull: ["$topology.nodes", []] } } } },
        { $group: { _id: null, total: { $sum: "$n" } } },
      ]),
      ActivityLog.find({ userId: ownerObjectId })
        .sort({ createdAt: -1 })
        .limit(3)
        .select("action metadata createdAt")
        .lean<ActivityRow[]>(),
    ]);

  const serialized = projects.map((p) => ({
    id: String(p._id),
    name: p.name,
    description: p.description ?? "",
    status: p.status,
    tags: p.tags ?? [],
    nodeCount: p.topology?.nodes?.length ?? 0,
    updatedAt: p.updatedAt instanceof Date ? p.updatedAt.toISOString() : String(p.updatedAt),
  }));

  const nodeSum = nodeTotal[0]?.total ?? 0;
  const completedRatioPct =
    totalProjects > 0 ? Math.round((completedCount / totalProjects) * 100) : 0;

  const recent = recentLogs.map((log) => ({
    id: String(log._id),
    label: log.metadata?.name
      ? `${ACTION_LABEL[log.action] ?? log.action}: ${log.metadata.name}`
      : (ACTION_LABEL[log.action] ?? log.action),
    ago: formatAgo(log.createdAt),
  }));

  return (
    <AppShell active="dashboard" title="Ringkasan">
      <div className="p-6 sm:p-8 bg-[radial-gradient(ellipse_at_top_right,rgba(30,35,41,0.5),transparent_60%)]">
        {/* Page Header */}
        <div className="mb-8">
          <h2 className="text-[28px] sm:text-[32px] font-semibold tracking-tight text-primary mb-1">
            Halo, {session.user.name?.split(" ")[0] ?? "Pengguna"}
          </h2>
          <p className="text-[15px] sm:text-[16px] text-secondary">
            Pantau topologi aktif dan ringkasan perangkat jaringanmu.
          </p>
        </div>

        {/* Metrics Bento Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
          {/* Metric 1: Total Proyek */}
          <div className="glass-panel rounded-xl p-6 relative overflow-hidden group hover:border-neon/50 transition-colors">
            <div className="absolute top-0 right-0 p-4 opacity-10 group-hover:opacity-20 transition-opacity">
              <Icon name="folder" size={56} className="text-neon" />
            </div>
            <p className="label-caps text-secondary mb-2">Total Proyek</p>
            <div className="flex items-end">
              <span className="text-[44px] font-bold leading-none text-primary">
                {totalProjects}
              </span>
              <span className="text-[13px] text-neon ml-2 mb-1 flex items-center gap-1">
                <Icon name="trend" size={14} /> {draftCount} draft
              </span>
            </div>
          </div>

          {/* Metric 2: Proyek Selesai */}
          <div className="glass-panel rounded-xl p-6 relative overflow-hidden group hover:border-neon/50 transition-colors">
            <div className="absolute top-0 right-0 p-4 opacity-10 group-hover:opacity-20 transition-opacity">
              <Icon name="memory" size={56} className="text-neon" />
            </div>
            <div className="flex justify-between items-center mb-2">
              <p className="label-caps text-secondary">Proyek Selesai</p>
              <span className="w-2 h-2 rounded-full bg-neon shadow-[0_0_8px_#c3f400]" />
            </div>
            <div className="flex items-end mb-3">
              <span className="text-[44px] font-bold leading-none text-neon text-glow">
                {completedCount}
              </span>
              <span className="text-[13px] text-secondary ml-2 mb-1">
                dari {totalProjects} ({completedRatioPct}%)
              </span>
            </div>
            <div className="w-full bg-surface-2 rounded-full h-1.5">
              <div
                className="bg-neon h-1.5 rounded-full"
                style={{ width: `${completedRatioPct}%` }}
              />
            </div>
          </div>

          {/* Metric 3: Perangkat Tersimpan */}
          <div className="glass-panel rounded-xl p-6 relative overflow-hidden group hover:border-neon/50 transition-colors">
            <div className="absolute top-0 right-0 p-4 opacity-10 group-hover:opacity-20 transition-opacity">
              <Icon name="dns" size={56} className="text-neon" />
            </div>
            <p className="label-caps text-secondary mb-2">Perangkat Tersimpan</p>
            <div className="flex items-end">
              <span className="text-[44px] font-bold leading-none text-primary">{nodeSum}</span>
              <span className="text-[13px] text-secondary ml-2 mb-1">node</span>
            </div>
          </div>

          {/* Metric 4: Aktivitas Terakhir */}
          <div className="glass-panel rounded-xl p-6 relative overflow-hidden group hover:border-neon/50 transition-colors">
            <div className="absolute top-0 right-0 p-4 opacity-10 group-hover:opacity-20 transition-opacity">
              <Icon name="history" size={56} className="text-neon" />
            </div>
            <p className="label-caps text-secondary mb-2">Aktivitas Terakhir</p>
            <div className="flex flex-col gap-3 mt-2 pr-12">
              {recent.length === 0 && (
                <p className="text-[13px] text-dim">Belum ada aktivitas tercatat.</p>
              )}
              {recent.map((r) => (
                <div key={r.id} className="flex items-center gap-2 min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-neon flex-shrink-0" />
                  <span className="text-[12.5px] text-primary truncate flex-1" title={r.label}>
                    {r.label}
                  </span>
                  <span className="text-[11.5px] text-dim shrink-0">{r.ago}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Proyek Terakhir */}
        <h3 className="text-[18px] font-semibold text-primary mb-4">
          Proyek <span className="text-secondary font-normal text-[13px]">({totalProjects})</span>
        </h3>
        <ProjectList
          key={serialized.map((p) => `${p.id}:${p.updatedAt}:${p.status}`).join("|")}
          initialProjects={serialized}
        />
      </div>
    </AppShell>
  );
}

function formatAgo(d: Date | string): string {
  const date = d instanceof Date ? d : new Date(d);
  const diff = Date.now() - date.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "baru saja";
  if (mins < 60) return `${mins} mnt lalu`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} hari lalu`;
  return date.toLocaleDateString("id-ID", { day: "numeric", month: "short" });
}
