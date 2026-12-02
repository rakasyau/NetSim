import mongoose from "mongoose";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ActivityLog, connectDB, isValidObjectId, Project, User } from "@/lib/db";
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
  const [projects, totalProjects, completedCount, draftCount, nodeTotal, recentLogs, user] =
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
      User.findById(ownerObjectId).select("name").lean<{ name?: string } | null>(),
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
      <div className="mx-auto max-w-[1680px] p-4 sm:p-6 xl:p-8">
        {/* Page Header */}
        <div className="mb-8">
          <h2 className="text-[28px] sm:text-[32px] font-semibold tracking-tight text-primary mb-1">
            Halo, {(user?.name || session.user.name || "Pengguna").trim().split(/\s+/)[0]}
          </h2>
          <p className="text-[15px] sm:text-[16px] text-secondary">
            Pantau topologi aktif dan ringkasan perangkat jaringanmu.
          </p>
        </div>

        <div className="mb-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_1.35fr]">
          {[
            { label: "Total Proyek", icon: "folder", value: totalProjects, detail: `${draftCount} draft` },
            { label: "Proyek Selesai", icon: "checkCircle", value: completedCount, detail: `${completedRatioPct}% dari total`, progress: completedRatioPct },
            { label: "Perangkat Tersimpan", icon: "server", value: nodeSum, detail: "node" },
          ].map((metric) => (
            <section key={metric.label} className="card-dark flex flex-col gap-4 p-4 xl:p-5">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 shrink-0 grid place-items-center rounded-lg bg-surface-2 text-secondary"><Icon name={metric.icon} size={18} /></span>
                <h3 className="text-[13px] font-medium text-secondary">{metric.label}</h3>
              </div>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="tabular-nums text-4xl font-semibold tracking-tight">{metric.value}</span>
                <span className="tabular-nums text-xs text-dim">{metric.detail}</span>
              </div>
              {metric.progress !== undefined && (
                <div className="h-1 rounded-full bg-surface-2">
                  <div className="h-full rounded-full bg-neon/75" style={{ width: `${metric.progress}%` }} />
                </div>
              )}
            </section>
          ))}
          <section className="card-dark p-4 xl:p-5">
            <div className="mb-2 flex items-center gap-2.5">
              <span className="grid w-9 h-9 place-items-center rounded-lg bg-surface-2 text-secondary"><Icon name="history" size={18} /></span>
              <h3 className="text-[13px] font-medium text-secondary">Aktivitas Terakhir</h3>
            </div>
            {recent.length === 0 && <p className="text-xs text-dim">Belum ada aktivitas tercatat.</p>}
            <ul className="divide-y divide-border-soft">
              {recent.map((r) => (
                <li key={r.id} className="flex items-center gap-2 py-1.5">
                  <span className="flex-1 truncate text-xs text-primary" title={r.label}>{r.label}</span>
                  <span className="tabular-nums shrink-0 text-[11px] text-dim">{r.ago}</span>
                </li>
              ))}
            </ul>
          </section>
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
