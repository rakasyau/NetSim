import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { connectDB, isValidObjectId, Project } from "@/lib/db";
import AppShell from "@/components/app-shell";
import { ProjectsTable } from "@/components/projects-table";

/* ---------------------------------------------------------
 * My Projects — tabel CyberNet
 * Mengirimkan tipe & vendor node asli untuk filter akurat.
 * ------------------------------------------------------- */
export const dynamic = "force-dynamic";

type ProjectTableRow = {
  _id: unknown;
  name: string;
  description?: string;
  status: string;
  tags?: string[];
  topology?: {
    nodes?: { type: string; vendor?: string }[];
  };
  updatedAt: Date | string;
};

export default async function ProjectsPage() {
  const session = await auth();
  if (!session?.user?.id || !isValidObjectId(session.user.id)) redirect("/login");

  await connectDB();
  const projects = await Project.find({ ownerId: session.user.id, deletedAt: null })
    .sort({ updatedAt: -1 })
    .limit(100)
    .select("name description status tags topology.nodes.type topology.nodes.vendor updatedAt")
    .lean<ProjectTableRow[]>();

  const serialized = projects.map((p) => ({
    id: String(p._id),
    name: p.name,
    description: p.description ?? "",
    status: p.status,
    tags: p.tags ?? [],
    nodes: (p.topology?.nodes ?? []).map((n) => ({
      type: n.type,
      vendor: n.vendor ?? "generic",
    })),
    updatedAt: p.updatedAt instanceof Date ? p.updatedAt.toISOString() : String(p.updatedAt),
  }));

  return (
    <AppShell active="projects" title="Proyek Saya">
      <div className="p-6 sm:p-8">
        <ProjectsTable
          key={serialized.map((p) => `${p.id}:${p.updatedAt}:${p.status}`).join("|")}
          initialProjects={serialized}
        />
      </div>
    </AppShell>
  );
}
