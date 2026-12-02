import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { connectDB, isValidObjectId, Project } from "@/lib/db";
import { EditorClient } from "@/components/editor/editor-client";

/* ---------------------------------------------------------
 * /editor/[id] — halaman editor topologi.
 * Server component: validasi ObjectId + auth + ownership,
 * serialisasi topologi, revisi, config tersimpan & riwayat chat.
 * ------------------------------------------------------- */
export const dynamic = "force-dynamic";

type LeanConfig = {
  nodeId: string;
  vendor: "mikrotik" | "cisco" | "linux" | "generic";
  script?: string;
  generatedBy?: "user" | "ai";
  isValid?: boolean | null;
};

type LeanChatMsg = {
  role: "user" | "assistant";
  message: string;
};

type LeanProject = {
  _id: unknown;
  name: string;
  description?: string;
  topologyRevision?: number;
  topology?: {
    nodes?: unknown[];
    edges?: unknown[];
  };
  configs?: LeanConfig[];
  aiChatHistory?: LeanChatMsg[];
};

export default async function EditorPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const { id } = await params;
  if (!isValidObjectId(id)) redirect("/dashboard");

  await connectDB();

  const project = await Project.findOne({
    _id: id,
    ownerId: session.user.id,
    deletedAt: null,
  }).lean<LeanProject | null>();

  if (!project) redirect("/dashboard");

  const serialized = {
    id: String(project._id),
    name: project.name,
    description: project.description ?? "",
    topologyRevision: project.topologyRevision ?? 0,
    topology: {
      nodes: project.topology?.nodes ?? [],
      edges: project.topology?.edges ?? [],
    },
    configs: (project.configs ?? []).map((c) => ({
      nodeId: c.nodeId,
      vendor: c.vendor,
      script: c.script ?? "",
      generatedBy: (c.generatedBy === "ai" ? "ai" : "user") as "user" | "ai",
      isValid: c.isValid ?? null,
    })),
    initialChatHistory: (project.aiChatHistory ?? []).slice(-30).map((m) => ({
      role: m.role,
      text: m.message,
    })),
  };

  return <EditorClient project={serialized} />;
}
