import { NextResponse } from "next/server";
import { z } from "zod";
import { connectDB, User, safeLogActivity } from "@/lib/db";
import { consumeAuthRateLimit, extractClientIp } from "@/lib/rate-limit";

/* ---------------------------------------------------------
 * POST /api/register — daftar user baru
 * Validasi zod → rate limit → cek duplikat → simpan (bcrypt hash di model)
 * ------------------------------------------------------- */
const registerSchema = z.object({
  name: z.string().trim().min(2, "Nama minimal 2 karakter").max(100),
  email: z.string().trim().email("Format email tidak valid").transform((v) => v.toLowerCase()),
  password: z
    .string()
    .min(8, "Password minimal 8 karakter")
    .max(72, "Password maksimal 72 karakter")
    .refine((v) => new TextEncoder().encode(v).length <= 72, "Password maksimal 72 byte UTF-8"),
  institution: z.string().trim().max(150).optional().default(""),
});

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === 11000
  );
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: "Body tidak valid" }, { status: 400 });
    }

    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      const firstError = parsed.error.issues[0]?.message ?? "Data tidak valid";
      return NextResponse.json({ error: firstError }, { status: 400 });
    }

    const { name, email, password, institution } = parsed.data;
    await connectDB();

    const ip = extractClientIp(req);
    const gate = await consumeAuthRateLimit(`register:${ip}:${email}`, 5, 900);
    if (!gate.allowed) {
      return NextResponse.json(
        { error: "Terlalu banyak percobaan pendaftaran. Silakan coba beberapa saat lagi." },
        { status: 429, headers: { "Retry-After": String(gate.retryAfterSec) } }
      );
    }

    // Cek duplikat email
    const existing = await User.findOne({ email }).select("_id").lean();
    if (existing) {
      return NextResponse.json(
        { error: "Email sudah terdaftar. Silakan login." },
        { status: 409 }
      );
    }

    let user;
    try {
      user = await User.create({
        name,
        email,
        passwordHash: password,
        institution,
        authProvider: "credentials",
        lastLoginAt: null,
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        return NextResponse.json(
          { error: "Email sudah terdaftar. Silakan login." },
          { status: 409 }
        );
      }
      throw err;
    }

    await safeLogActivity({
      userId: user._id,
      action: "login",
      metadata: { kind: "register" },
    });

    return NextResponse.json(
      {
        user: {
          id: String(user._id),
          name: user.name,
          email: user.email,
          institution: user.institution,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("[register] error:", err);
    return NextResponse.json(
      { error: "Terjadi kesalahan server. Coba lagi." },
      { status: 500 }
    );
  }
}
