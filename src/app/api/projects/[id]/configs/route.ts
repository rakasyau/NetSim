import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { connectDB, isValidObjectId, Project } from "@/lib/db";
import { lintConfig } from "@/lib/linters";

/* ============================================================
 * PUT /api/projects/[id]/configs — simpan/merge config per node
 * Body: { nodeId, script, generatedBy? }
 *    atau { configs: [{ nodeId, script, generatedBy? }] }
 * ============================================================ */

const itemSchema = z.object({
  nodeId: z.string().min(1).max(60),
  script: z.string().max(20000),
  generatedBy: z.enum(["user", "ai"]).optional().default("user"),
});

const bodySchema = z.union([
  itemSchema,
  z.object({
    configs: z.array(itemSchema).min(1).max(200),
  }),
]);

type TopologyNodeRef = {
  id: string;
  type: string;
  vendor: "mikrotik" | "cisco" | "linux" | "generic";
};

type ConfigEntry = {
  nodeId: string;
  vendor: "mikrotik" | "cisco" | "linux" | "generic";
  script: string;
  generatedBy: "user" | "ai";
  lastValidatedAt: Date | null;
  isValid: boolean | null;
};

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!isValidObjectId(id)) {
    return NextResponse.json({ error: "ID proyek tidak valid." }, { status: 400 });
  }

  const rawBody = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Body tidak valid (nodeId + script atau configs[])." }, { status: 400 });
  }

  const items = "configs" in parsed.data ? parsed.data.configs : [parsed.data];

  await connectDB();

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const project = await Project.findOne({ _id: id, ownerId: session.user.id, deletedAt: null });
    if (!project) {
      return NextResponse.json({ error: "Proyek tidak ditemukan." }, { status: 404 });
    }

    const nodes = (project.topology?.nodes ?? []) as unknown as TopologyNodeRef[];
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));

    for (const item of items) {
      if (!nodeMap.has(item.nodeId)) {
        return NextResponse.json(
          { error: `Node '${item.nodeId}' tidak ditemukan di topologi.` },
          { status: 404 }
        );
      }
    }

    const existingList = (project.configs ?? []) as unknown as ConfigEntry[];
    const byNode = new Map<string, ConfigEntry>();
    for (const cfg of existingList) {
      // Hanya pertahankan entri unik per nodeId yang masih berada di topologi
      if (nodeMap.has(cfg.nodeId) && !byNode.has(cfg.nodeId)) {
        byNode.set(cfg.nodeId, {
          nodeId: cfg.nodeId,
          vendor: cfg.vendor,
          script: cfg.script ?? "",
          generatedBy: cfg.generatedBy === "ai" ? "ai" : "user",
          lastValidatedAt: cfg.lastValidatedAt ?? null,
          isValid: cfg.isValid ?? null,
        });
      }
    }

    const now = new Date();
    for (const item of items) {
      const node = nodeMap.get(item.nodeId)!;
      const lint = lintConfig({ type: node.type, vendor: node.vendor }, item.script);
      byNode.set(item.nodeId, {
        nodeId: item.nodeId,
        vendor: node.vendor,
        script: item.script,
        generatedBy: item.generatedBy,
        lastValidatedAt: now,
        isValid: lint.isValid,
      });
    }

    project.set("configs", [...byNode.values()]);

    try {
      await project.save();
      return NextResponse.json({
        ok: true,
        configs: [...byNode.values()],
      });
    } catch (err) {
      const isVersionErr = err instanceof Error && err.name === "VersionError";
      if (isVersionErr && attempt === 0) {
        continue;
      }
      throw err;
    }
  }

  return NextResponse.json({ error: "Konflik saat menyimpan konfigurasi. Coba lagi." }, { status: 409 });
}
