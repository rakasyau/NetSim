import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { connectDB, isValidObjectId, Project } from "@/lib/db";
import { geminiGenerate, GeminiError } from "@/lib/gemini";
import { SYSTEM_PROMPT_EXPLAIN } from "@/lib/prompts/explain";
import { consumeDailyQuota, QuotaExceededError } from "@/lib/rate-limit";

/* ============================================================
 * POST /api/ai/chat — Mode 3: tanya jawab konsep (markdown)
 * Tidak memakai cache global agar konteks proyek/user terisolasi.
 * Body: { projectId, prompt }
 * Response: { reply: string, remaining, resetAt }
 * ============================================================ */

const chatBodySchema = z.object({
  projectId: z.string().refine((v) => isValidObjectId(v), "projectId tidak valid."),
  prompt: z.string().trim().min(1, "Pertanyaan wajib diisi.").max(4000, "Pertanyaan maksimal 4000 karakter."),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant", "model"]),
        text: z.string().max(4000),
      })
    )
    .max(16)
    .optional(),
});

type ProjectChatIface = { name?: string; ip?: string; vlan?: number | null };
type ProjectChatNode = {
  id: string;
  vendor: string;
  type: string;
  properties?: { hostname?: string; interfaces?: ProjectChatIface[] };
};
type StoredChatEntry = {
  role: "user" | "assistant";
  message: string;
};

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rawBody = await req.json().catch(() => null);
  const parsed = chatBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstErr = parsed.error.issues[0]?.message ?? "Input tidak valid.";
    return NextResponse.json({ error: firstErr }, { status: 400 });
  }

  const { projectId, prompt } = parsed.data;

  await connectDB();
  const project = await Project.findOne({
    _id: projectId,
    ownerId: session.user.id,
    deletedAt: null,
  })
    .select("name topology.nodes aiChatHistory")
    .lean<{
      _id: unknown;
      name: string;
      topology?: { nodes?: ProjectChatNode[] };
      aiChatHistory?: StoredChatEntry[];
    } | null>();

  if (!project) {
    return NextResponse.json({ error: "Proyek tidak ditemukan." }, { status: 404 });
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
    console.error("[ai/chat] quota DB error:", e);
    return NextResponse.json(
      { error: "Gagal memeriksa kuota AI. Coba lagi sebentar." },
      { status: 503 }
    );
  }

  // Ringkasan topologi milik proyek pengguna sebagai data konteks
  const nodes = project.topology?.nodes ?? [];
  const topoSummary = nodes
    .slice(0, 30)
    .map((n) => {
      const ifaces = (n.properties?.interfaces ?? [])
        .map((i) => `${i.name ?? ""}${i.ip ? `=${i.ip}` : ""}${i.vlan ? ` vlan${i.vlan}` : ""}`)
        .join(",");
      return `${n.properties?.hostname ?? n.id} (${n.vendor}/${n.type}): ${ifaces}`;
    })
    .join("\n");
  const context = `Proyek "${project.name}" — ${nodes.length} perangkat:\n${topoSummary || "(kosong)"}`;

  // Gunakan riwayat tersimpan dari server (terisolasi per proyek), fallback hanya bila masih kosong
  const dbHistory = (project.aiChatHistory ?? []).slice(-8).map((h) => ({
    role: h.role === "user" ? ("user" as const) : ("model" as const),
    text: h.message,
  }));

  try {
    const res = await geminiGenerate({
      mode: "chat",
      systemPrompt: SYSTEM_PROMPT_EXPLAIN,
      userPrompt: prompt,
      history: dbHistory,
      extra: context,
    });
    const reply = res.text;

    await Project.updateOne(
      { _id: project._id, ownerId: session.user.id, deletedAt: null },
      {
        $push: {
          aiChatHistory: {
            $each: [
              { role: "user", message: prompt, actionType: "none", applied: false, timestamp: new Date() },
              { role: "assistant", message: reply, actionType: "explain", applied: false, timestamp: new Date() },
            ],
            $slice: -100,
          },
        },
      }
    );

    return NextResponse.json({
      reply,
      remaining: quota.remaining,
      resetAt: quota.resetAt,
      modelUsed: res.modelUsed,
      fallbackUsed: res.fallbackUsed,
    });
  } catch (e) {
    if (e instanceof GeminiError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error("[ai/chat] error:", e);
    return NextResponse.json({ error: "Terjadi gangguan saat memproses chat AI." }, { status: 502 });
  }
}
