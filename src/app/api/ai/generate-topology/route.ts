import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { connectDB, safeLogActivity } from "@/lib/db";
import { geminiGenerate, GeminiError, PROMPT_SCHEMA_VERSION } from "@/lib/gemini";
import { SYSTEM_PROMPT_GENERATE_TOPOLOGY } from "@/lib/prompts/topology";
import { consumeDailyQuota, getCached, QuotaExceededError, setCached } from "@/lib/rate-limit";

/* ============================================================
 * POST /api/ai/generate-topology — Mode 1: prompt → topologi
 * Body: { prompt: string }
 * Response: { nodes, edges, remaining, resetAt, error? }
 * ============================================================ */

const VALID_TYPES = new Set([
  "router",
  "switch",
  "server",
  "pc",
  "laptop",
  "ap",
  "firewall",
  "cloud",
  "printer",
]);
const VALID_VENDORS = new Set(["mikrotik", "cisco", "linux", "generic"]);
const VALID_LINK_TYPES = new Set(["ethernet", "fiber", "wireless"]);

const bodySchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(3, "Deskripsi topologi minimal 3 karakter.")
    .max(2000, "Prompt maksimal 2000 karakter."),
});

const aiOutputSchema = z.object({
  nodes: z.array(z.record(z.string(), z.unknown())).optional(),
  edges: z.array(z.record(z.string(), z.unknown())).optional(),
  error: z.string().optional(),
});

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rawBody = await req.json().catch(() => null);
  const parsedBody = bodySchema.safeParse(rawBody);
  if (!parsedBody.success) {
    const firstErr = parsedBody.error.issues[0]?.message ?? "Prompt tidak valid.";
    return NextResponse.json({ error: firstErr }, { status: 400 });
  }

  const { prompt } = parsedBody.data;
  await connectDB();

  let quota: { remaining: number; resetAt: string };
  try {
    quota = await consumeDailyQuota(session.user.id);
  } catch (e) {
    if (e instanceof QuotaExceededError) {
      return NextResponse.json(
        { error: e.message, code: e.code, resetAt: e.resetAt },
        { status: 429 }
      );
    }
    console.error("[ai/generate-topology] quota DB error:", e);
    return NextResponse.json(
      { error: "Gagal memeriksa kuota AI. Coba lagi sebentar." },
      { status: 503 }
    );
  }

  try {
    const cacheScope = `${PROMPT_SCHEMA_VERSION}`;
    const cached = await getCached("topology", cacheScope, prompt);
    let parsedRaw: z.infer<typeof aiOutputSchema> | null = null;
    let modelUsed = "cache";
    let fallbackUsed = false;

    if (cached) {
      const check = aiOutputSchema.safeParse(cached);
      if (check.success && Array.isArray(check.data.nodes) && check.data.nodes.length > 0 && !check.data.error) {
        parsedRaw = check.data;
      }
    }

    if (!parsedRaw) {
      const res = await geminiGenerate({
        mode: "topology",
        systemPrompt: SYSTEM_PROMPT_GENERATE_TOPOLOGY,
        userPrompt: prompt,
      });
      modelUsed = res.modelUsed;
      fallbackUsed = res.fallbackUsed;
      const check = aiOutputSchema.safeParse(res.json);
      if (!check.success) {
        return NextResponse.json(
          { nodes: [], edges: [], error: "Format topologi dari AI tidak sesuai skema." },
          { status: 502 }
        );
      }
      parsedRaw = check.data;
      // Hanya simpan ke cache jika respons valid dan berisi minimal 1 node tanpa error
      if (!parsedRaw.error && Array.isArray(parsedRaw.nodes) && parsedRaw.nodes.length > 0) {
        await setCached("topology", cacheScope, prompt, parsedRaw);
      }
    }

    if (parsedRaw.error || !Array.isArray(parsedRaw.nodes) || parsedRaw.nodes.length === 0) {
      return NextResponse.json(
        {
          nodes: [],
          edges: [],
          remaining: quota.remaining,
          resetAt: quota.resetAt,
          error: parsedRaw.error ?? "AI tidak menghasilkan perangkat apa pun.",
        },
        { status: 200 }
      );
    }

    const { nodes, idMap } = normalizeNodes(parsedRaw.nodes);
    const edges = normalizeEdges(parsedRaw.edges ?? [], idMap);

    await safeLogActivity({
      userId: session.user.id,
      projectId: null,
      action: "ai_generated_topology",
      metadata: { nodesAdded: nodes.length, edgesAdded: edges.length, remaining: quota.remaining },
    });

    return NextResponse.json({
      nodes,
      edges,
      remaining: quota.remaining,
      resetAt: quota.resetAt,
      modelUsed,
      fallbackUsed,
    });
  } catch (e) {
    if (e instanceof GeminiError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error("[ai/generate-topology] error:", e);
    return NextResponse.json(
      { error: "Gagal memproses generasi topologi AI." },
      { status: 502 }
    );
  }
}

/* ---------- Normalisasi ---------- */
type AiNode = {
  id?: unknown;
  type?: unknown;
  vendor?: unknown;
  hostname?: unknown;
  position?: { x?: unknown; y?: unknown };
  interfaces?: { name?: unknown; ip?: unknown; vlan?: unknown; description?: unknown }[];
};

function sanitizeSlug(raw: string, prefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  const full = cleaned.startsWith(prefix) ? cleaned : `${prefix}${cleaned || "item"}`;
  return full.slice(0, 56);
}

function normalizeNodes(raw: unknown[]): {
  nodes: Record<string, unknown>[];
  idMap: Map<string, string>;
} {
  const nodes: Record<string, unknown>[] = [];
  const idMap = new Map<string, string>();
  const usedIds = new Set<string>();

  for (const r of raw.slice(0, 40)) {
    const n = r as AiNode;
    const type = typeof n?.type === "string" ? n.type : "";
    if (!n || !VALID_TYPES.has(type)) continue;

    const rawId = typeof n.id === "string" && n.id.trim() ? n.id.trim() : `ai-${nodes.length + 1}`;
    const baseId = sanitizeSlug(rawId, "node-");
    let finalId = baseId;
    let suffix = 2;
    while (usedIds.has(finalId)) {
      finalId = `${baseId.slice(0, 50)}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(finalId);
    idMap.set(rawId, finalId);

    const usedIfNames = new Set<string>();
    const interfaces = (Array.isArray(n.interfaces) ? n.interfaces : [])
      .slice(0, 12)
      .map((i, idx) => {
        const baseIf = String(i?.name ?? `eth${idx}`).trim().slice(0, 26) || `eth${idx}`;
        let ifName = baseIf;
        let ifIdx = 2;
        while (usedIfNames.has(ifName)) {
          ifName = `${baseIf.slice(0, 22)}-${ifIdx}`;
          ifIdx += 1;
        }
        usedIfNames.add(ifName);
        return {
          name: ifName,
          ip: String(i?.ip ?? "").trim().slice(0, 40),
          vlan: typeof i?.vlan === "number" && Number.isInteger(i.vlan) && i.vlan >= 1 && i.vlan <= 4094 ? i.vlan : null,
          description: String(i?.description ?? "").trim().slice(0, 200),
        };
      });

    const vendor =
      typeof n.vendor === "string" && VALID_VENDORS.has(n.vendor)
        ? n.vendor
        : inferVendor(type);

    nodes.push({
      id: finalId,
      type,
      vendor,
      position: {
        x: typeof n.position?.x === "number" && Number.isFinite(n.position.x) ? Math.round(n.position.x) : 100 + (nodes.length % 4) * 240,
        y: typeof n.position?.y === "number" && Number.isFinite(n.position.y) ? Math.round(n.position.y) : 100 + Math.floor(nodes.length / 4) * 200,
      },
      properties: {
        hostname: String(n.hostname ?? `Node-${nodes.length + 1}`).trim().slice(0, 60) || `Node-${nodes.length + 1}`,
        interfaces,
      },
    });
  }

  return { nodes, idMap };
}

function inferVendor(type: string): string {
  if (type === "router" || type === "firewall") return "mikrotik";
  if (type === "switch") return "cisco";
  if (type === "server") return "linux";
  return "generic";
}

function normalizeEdges(
  raw: unknown[],
  idMap: Map<string, string>
): Record<string, unknown>[] {
  const edges: Record<string, unknown>[] = [];
  const usedEdgeIds = new Set<string>();

  for (const r of raw.slice(0, 80)) {
    const e = r as {
      id?: unknown;
      source?: unknown;
      target?: unknown;
      sourceInterface?: unknown;
      targetInterface?: unknown;
      linkType?: unknown;
    };
    if (!e || typeof e.source !== "string" || typeof e.target !== "string") continue;

    const source = idMap.get(e.source.trim());
    const target = idMap.get(e.target.trim());
    if (!source || !target) continue;

    const rawEdgeId = typeof e.id === "string" && e.id.trim() ? e.id.trim() : `${edges.length + 1}`;
    const baseEdgeId = sanitizeSlug(rawEdgeId, "edge-");
    let finalEdgeId = baseEdgeId;
    let suffix = 2;
    while (usedEdgeIds.has(finalEdgeId)) {
      finalEdgeId = `${baseEdgeId.slice(0, 50)}-${suffix}`;
      suffix += 1;
    }
    usedEdgeIds.add(finalEdgeId);

    const linkType =
      typeof e.linkType === "string" && VALID_LINK_TYPES.has(e.linkType)
        ? e.linkType
        : "ethernet";

    edges.push({
      id: finalEdgeId,
      source,
      target,
      sourceInterface: String(e.sourceInterface ?? "").trim().slice(0, 30),
      targetInterface: String(e.targetInterface ?? "").trim().slice(0, 30),
      linkType,
    });
  }

  return edges;
}
