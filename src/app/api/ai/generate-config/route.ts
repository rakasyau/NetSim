import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { connectDB, isValidObjectId, Project, safeLogActivity } from "@/lib/db";
import { geminiGenerate, GeminiError, PROMPT_SCHEMA_VERSION } from "@/lib/gemini";
import { SYSTEM_PROMPT_GENERATE_CONFIG } from "@/lib/prompts/config";
import { consumeDailyQuota, getCached, QuotaExceededError, setCached } from "@/lib/rate-limit";
import { lintConfig } from "@/lib/linters";

/* ============================================================
 * POST /api/ai/generate-config — Mode 2: topologi → pratinjau config per node
 * Body: { projectId: string, apply?: boolean }
 * Default apply=false mengembalikan pratinjau tanpa menimpa config manual;
 * user memilih node yang ingin diterapkan melalui PUT /configs atau apply=true.
 * ============================================================ */

const requestSchema = z.object({
  projectId: z.string().refine((v) => isValidObjectId(v), "projectId tidak valid."),
  apply: z.boolean().optional().default(false),
});

const aiConfigOutputSchema = z.object({
  configs: z
    .array(
      z.object({
        nodeId: z.string().min(1),
        vendor: z.string().optional(),
        script: z.string(),
      })
    )
    .min(1, "AI mengembalikan daftar konfigurasi kosong."),
});

const CONFIGURABLE_TYPES = new Set(["router", "switch", "server", "firewall"]);

type TopoNode = {
  id: string;
  type: string;
  vendor: "mikrotik" | "cisco" | "linux" | "generic";
  properties?: {
    hostname?: string;
    interfaces?: { name: string; ip?: string; vlan?: number | null }[];
  };
};

type TopoEdge = {
  source: string;
  target: string;
  sourceInterface?: string;
  targetInterface?: string;
  linkType?: string;
};

type ExistingConfig = {
  nodeId: string;
  vendor: "mikrotik" | "cisco" | "linux" | "generic";
  script: string;
  generatedBy: "user" | "ai";
  lastValidatedAt: Date | null;
  isValid: boolean | null;
};

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rawBody = await req.json().catch(() => null);
  const parsedReq = requestSchema.safeParse(rawBody);
  if (!parsedReq.success) {
    const firstErr = parsedReq.error.issues[0]?.message ?? "Body JSON tidak valid.";
    return NextResponse.json({ error: firstErr }, { status: 400 });
  }

  const { projectId, apply } = parsedReq.data;

  await connectDB();
  const project = await Project.findOne({
    _id: projectId,
    ownerId: session.user.id,
    deletedAt: null,
  });
  if (!project) {
    return NextResponse.json({ error: "Proyek tidak ditemukan." }, { status: 404 });
  }

  const rawNodes = (project.topology?.nodes ?? []) as unknown as TopoNode[];
  const rawEdges = (project.topology?.edges ?? []) as unknown as TopoEdge[];

  const nodes = rawNodes.map((n) => ({
    id: n.id,
    type: n.type,
    vendor: n.vendor,
    hostname: n.properties?.hostname ?? n.id,
    interfaces: n.properties?.interfaces ?? [],
  }));
  const edges = rawEdges.map((e) => ({
    source: e.source,
    target: e.target,
    sourceInterface: e.sourceInterface,
    targetInterface: e.targetInterface,
    linkType: e.linkType,
  }));

  if (nodes.length === 0) {
    return NextResponse.json(
      { error: "Topologi masih kosong — tambahkan perangkat dulu." },
      { status: 400 }
    );
  }

  const configurableNodes = nodes.filter((n) => CONFIGURABLE_TYPES.has(n.type));
  if (configurableNodes.length === 0) {
    return NextResponse.json(
      { error: "Topologi belum memiliki perangkat configurable (router/switch/server/firewall)." },
      { status: 400 }
    );
  }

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
    console.error("[ai/generate-config] quota DB error:", e);
    return NextResponse.json(
      { error: "Gagal memeriksa kuota AI. Coba lagi sebentar." },
      { status: 503 }
    );
  }

  const promptPayload = JSON.stringify({
    topologyRevision: project.topologyRevision ?? 0,
    nodes,
    edges,
  });
  const cacheScope = `${session.user.id}:${String(project._id)}:${PROMPT_SCHEMA_VERSION}`;

  try {
    const cached = await getCached("config", cacheScope, promptPayload);
    let validatedItems: { nodeId: string; script: string }[];
    let modelUsed = "cache";
    let fallbackUsed = false;

    if (cached) {
      const parsedCache = aiConfigOutputSchema.safeParse(cached);
      if (parsedCache.success) {
        validatedItems = parsedCache.data.configs.map((c) => ({
          nodeId: c.nodeId,
          script: c.script,
        }));
      } else {
        validatedItems = [];
      }
    } else {
      validatedItems = [];
    }

    if (validatedItems.length === 0) {
      const res = await geminiGenerate({
        mode: "config",
        systemPrompt: SYSTEM_PROMPT_GENERATE_CONFIG,
        userPrompt: "Generate konfigurasi untuk semua perangkat configurable pada topologi berikut:",
        extra: promptPayload,
      });
      modelUsed = res.modelUsed;
      fallbackUsed = res.fallbackUsed;

      const parsedOut = aiConfigOutputSchema.safeParse(res.json);
      if (!parsedOut.success) {
        return NextResponse.json(
          { error: "AI tidak menghasilkan format konfigurasi yang valid." },
          { status: 502 }
        );
      }

      // Cek duplikasi nodeId dan hanya terima node yang ada di topologi
      const seenNodeIds = new Set<string>();
      const nodeMapCheck = new Map(nodes.map((n) => [n.id, n]));
      const deduped: { nodeId: string; script: string }[] = [];
      for (const item of parsedOut.data.configs) {
        if (!nodeMapCheck.has(item.nodeId) || seenNodeIds.has(item.nodeId)) continue;
        seenNodeIds.add(item.nodeId);
        deduped.push({ nodeId: item.nodeId, script: item.script });
      }

      if (deduped.length === 0) {
        return NextResponse.json(
          { error: "AI tidak mengembalikan konfigurasi untuk node mana pun di topologi." },
          { status: 502 }
        );
      }

      validatedItems = deduped;
      await setCached("config", cacheScope, promptPayload, { configs: validatedItems });
    }

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const existingList = (project.configs ?? []) as unknown as ExistingConfig[];
    const existingMap = new Map(existingList.map((c) => [c.nodeId, c]));

    const results = validatedItems
      .filter((c) => nodeMap.has(c.nodeId))
      .map((c) => {
        const node = nodeMap.get(c.nodeId)!;
        const lint = lintConfig({ type: node.type, vendor: node.vendor }, c.script);
        const existing = existingMap.get(c.nodeId);
        return {
          nodeId: c.nodeId,
          vendor: node.vendor,
          script: c.script,
          isValid: lint.isValid,
          issues: lint.issues,
          placeholders: lint.placeholders,
          hasExistingConfig: Boolean(existing && existing.script.trim().length > 0),
          existingGeneratedBy: existing?.generatedBy ?? null,
        };
      });

    if (apply) {
      const merged = new Map<string, ExistingConfig>();
      for (const ex of existingList) {
        if (nodeMap.has(ex.nodeId)) {
          merged.set(ex.nodeId, ex);
        }
      }
      const now = new Date();
      for (const r of results) {
        merged.set(r.nodeId, {
          nodeId: r.nodeId,
          vendor: r.vendor,
          script: r.script,
          generatedBy: "ai",
          isValid: r.isValid,
          lastValidatedAt: now,
        });
      }

      await Project.updateOne(
        { _id: project._id, ownerId: session.user.id, deletedAt: null },
        {
          $set: { configs: [...merged.values()] },
          $push: {
            aiChatHistory: {
              $each: [
                {
                  role: "assistant",
                  message: `Config AI diterapkan untuk ${results.length} perangkat.`,
                  actionType: "generate_config",
                  applied: true,
                  timestamp: now,
                },
              ],
              $slice: -100,
            },
          },
        }
      );
    }

    await safeLogActivity({
      userId: session.user.id,
      projectId: project._id,
      action: "ai_generated_config",
      metadata: { configs: results.length, applied: apply, remaining: quota.remaining },
    });

    return NextResponse.json({
      configs: results,
      remaining: quota.remaining,
      resetAt: quota.resetAt,
      applied: apply,
      modelUsed,
      fallbackUsed,
    });
  } catch (e) {
    if (e instanceof GeminiError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error("[ai/generate-config] error:", e);
    return NextResponse.json(
      { error: "Gagal menghasilkan konfigurasi AI." },
      { status: 502 }
    );
  }
}
