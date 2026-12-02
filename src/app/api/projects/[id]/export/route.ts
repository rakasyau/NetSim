import { NextResponse } from "next/server";
import JSZip from "jszip";
import { auth } from "@/lib/auth";
import { connectDB, isValidObjectId, Project, safeLogActivity } from "@/lib/db";
import { hasUnresolvedPlaceholders, scriptArtifactMeta } from "@/lib/linters";

/* ============================================================
 * GET /api/projects/[id]/export — ZIP semua config + topology.json
 * Query: ?allowPlaceholders=1 (opsional, untuk mengunduh draf ber-placeholder)
 * Response: application/zip (download)
 * ============================================================ */

type ExportNode = {
  id: string;
  type: string;
  vendor: string;
  properties?: { hostname?: string };
};

type ExportConfig = {
  nodeId: string;
  vendor: string;
  script?: string;
};

export async function GET(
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

  const allowPlaceholders =
    new URL(req.url).searchParams.get("allowPlaceholders") === "1";

  await connectDB();
  const project = await Project.findOne({
    _id: id,
    ownerId: session.user.id,
    deletedAt: null,
  });
  if (!project) {
    return NextResponse.json({ error: "Proyek tidak ditemukan." }, { status: 404 });
  }

  const nodes = (project.topology?.nodes ?? []) as unknown as ExportNode[];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const configs = (project.configs ?? []) as unknown as ExportConfig[];

  // Hanya proses config yang node-nya masih ada di topologi aktif (abaikan config yatim)
  const activeConfigs = configs.filter((c) => nodeMap.has(c.nodeId));

  // Tolak ekspor siap-terap bila masih ada placeholder kredensial yang belum diisi
  if (!allowPlaceholders) {
    const blocked = activeConfigs
      .map((cfg) => {
        const placeholders = hasUnresolvedPlaceholders(cfg.script ?? "");
        if (placeholders.length === 0) return null;
        const hostname = nodeMap.get(cfg.nodeId)?.properties?.hostname ?? cfg.nodeId;
        return { nodeId: cfg.nodeId, hostname, placeholders };
      })
      .filter((x): x is { nodeId: string; hostname: string; placeholders: string[] } => x !== null);

    if (blocked.length > 0) {
      const names = blocked.map((b) => `${b.hostname} (${b.placeholders.join(", ")})`).join("; ");
      return NextResponse.json(
        {
          error: `Ekspor ditolak: konfigurasi pada ${names} masih berisi placeholder kredensial wajib yang belum diganti.`,
          code: "unresolved_placeholders",
          blocked,
        },
        { status: 422 }
      );
    }
  }

  const zip = new JSZip();

  // topology.json di root arsip
  zip.file(
    "topology.json",
    JSON.stringify(
      {
        name: project.name,
        description: project.description,
        exportedAt: new Date().toISOString(),
        topology: project.topology,
      },
      null,
      2
    )
  );

  // config per node di subdirektori configs/<vendor>/ — deduplikasi case-insensitive
  const usedPathsLower = new Set<string>(["topology.json", "readme.txt"]);
  for (const cfg of activeConfigs) {
    const node = nodeMap.get(cfg.nodeId)!;
    const rawHost = node.properties?.hostname || cfg.nodeId;
    const base = rawHost.replace(/[^a-zA-Z0-9-_]/g, "-") || "device";
    const scriptText = cfg.script ?? "";
    const meta = scriptArtifactMeta(node.vendor || cfg.vendor, scriptText);

    let candidatePath = `${meta.subdir}/${base}.${meta.ext}`;
    let suffix = 2;
    while (usedPathsLower.has(candidatePath.toLowerCase())) {
      candidatePath = `${meta.subdir}/${base}-${suffix}.${meta.ext}`;
      suffix += 1;
    }
    usedPathsLower.add(candidatePath.toLowerCase());

    zip.file(
      candidatePath,
      scriptText.trim().length > 0 ? scriptText : `# (belum ada script untuk ${rawHost})`
    );
  }

  // README ringkas di root arsip
  const summary = nodes
    .map((n) => `- ${n.properties?.hostname ?? n.id} (${n.vendor}/${n.type})`)
    .join("\n");
  zip.file(
    "README.txt",
    `NetSim Export — ${project.name}\nDibuat: ${new Date().toLocaleString("id-ID")}\n\nPerangkat:\n${summary || "- (kosong)"}\n\nFile config tersimpan di folder configs/ dan topologi lengkap di topology.json.`
  );

  await safeLogActivity({
    userId: session.user.id,
    projectId: project._id,
    action: "config_exported",
    metadata: { format: "zip", configCount: activeConfigs.length },
  });

  const buf = await zip.generateAsync({ type: "nodebuffer" });
  const safeName = (project.name || "netsim-topologi").replace(/[^a-zA-Z0-9-_ ]/g, "").trim() || "netsim-topologi";

  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${safeName}.zip"`,
    },
  });
}
