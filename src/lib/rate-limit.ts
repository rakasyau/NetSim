import mongoose, { Schema, type Model } from "mongoose";
import { createHash } from "crypto";

/* ============================================================
 * Rate limiting AI + pembatas autentikasi + cache terisolasi.
 * Pakai MongoDB agar persist di serverless (Vercel).
 * Limit AI: 20 permintaan per user per hari (UTC).
 * ============================================================ */

const DAILY_LIMIT = 20;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 jam
const USAGE_RETENTION_SECONDS = 7 * 24 * 60 * 60; // 7 hari
const CACHE_VERSION = "v2";

export class QuotaExceededError extends Error {
  status = 429;
  code = "rate_limited";
  resetAt: string;

  constructor(message: string, resetAt: string) {
    super(message);
    this.name = "QuotaExceededError";
    this.resetAt = resetAt;
  }
}

/* ---------- Model: penggunaan harian ---------- */
const AiUsageSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  date: { type: String, required: true }, // "YYYY-MM-DD"
  count: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
});
AiUsageSchema.index({ userId: 1, date: 1 }, { unique: true });
AiUsageSchema.index({ createdAt: 1 }, { expireAfterSeconds: USAGE_RETENTION_SECONDS });

type AiUsageDoc = { userId: unknown; date: string; count: number; createdAt?: Date };
type AiUsageModel = Model<AiUsageDoc>;
const AiUsage =
  (mongoose.models.AiUsage as AiUsageModel | undefined) ||
  mongoose.model<AiUsageDoc, AiUsageModel>("AiUsage", AiUsageSchema);

/* ---------- Model: cache prompt (v2 ber-scope) ---------- */
const AiCacheSchema = new Schema({
  promptHash: { type: String, required: true, unique: true, index: true },
  mode: { type: String, required: true },
  response: { type: Schema.Types.Mixed, required: true },
  createdAt: { type: Date, default: Date.now },
});
AiCacheSchema.index({ createdAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

type AiCacheDoc = { promptHash: string; mode: string; response: unknown; createdAt: Date };
type AiCacheModel = Model<AiCacheDoc>;
const AiCache =
  (mongoose.models.AiCache as AiCacheModel | undefined) ||
  mongoose.model<AiCacheDoc, AiCacheModel>("AiCache", AiCacheSchema);

/* ---------- Model: pembatas percobaan autentikasi ---------- */
const AuthAttemptSchema = new Schema({
  bucketKey: { type: String, required: true, unique: true, index: true },
  count: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true },
});
AuthAttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

type AuthAttemptDoc = { bucketKey: string; count: number; expiresAt: Date };
type AuthAttemptModel = Model<AuthAttemptDoc>;
const AuthAttempt =
  (mongoose.models.AuthAttempt as AuthAttemptModel | undefined) ||
  mongoose.model<AuthAttemptDoc, AuthAttemptModel>("AuthAttempt", AuthAttemptSchema);

/* ---------- Util ---------- */
export function hashPrompt(mode: string, scope: string, promptPayload: string): string {
  return createHash("sha256")
    .update(`${CACHE_VERSION}:${mode}:${scope}:${promptPayload}`)
    .digest("hex");
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function nextUtcMidnightIso(): string {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return next.toISOString();
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === 11000
  );
}

/** Cek & increment quota harian secara atomik; hanya naik jika count < DAILY_LIMIT. */
export async function consumeDailyQuota(
  userId: string
): Promise<{ remaining: number; resetAt: string }> {
  const date = todayKey();
  const resetAt = nextUtcMidnightIso();

  const updated = await AiUsage.findOneAndUpdate(
    { userId, date, count: { $lt: DAILY_LIMIT } },
    { $inc: { count: 1 }, $setOnInsert: { createdAt: new Date() } },
    { returnDocument: "after" }
  );
  if (updated) {
    return { remaining: Math.max(0, DAILY_LIMIT - updated.count), resetAt };
  }

  try {
    const created = await AiUsage.create({ userId, date, count: 1, createdAt: new Date() });
    return { remaining: Math.max(0, DAILY_LIMIT - created.count), resetAt };
  } catch (err) {
    if (!isDuplicateKeyError(err)) {
      throw err;
    }
    const retried = await AiUsage.findOneAndUpdate(
      { userId, date, count: { $lt: DAILY_LIMIT } },
      { $inc: { count: 1 } },
      { returnDocument: "after" }
    );
    if (retried) {
      return { remaining: Math.max(0, DAILY_LIMIT - retried.count), resetAt };
    }
    throw new QuotaExceededError(
      `Batas harian AI tercapai (${DAILY_LIMIT} permintaan/hari). Kuota reset pukul 00:00 UTC.`,
      resetAt
    );
  }
}

/** Cari cache ber-scope & periksa TTL secara eksplisit; null jika miss atau kedaluwarsa. */
export async function getCached(
  mode: string,
  scope: string,
  promptPayload: string
): Promise<unknown | null> {
  const cutoff = new Date(Date.now() - CACHE_TTL_MS);
  const doc = await AiCache.findOne({
    promptHash: hashPrompt(mode, scope, promptPayload),
    createdAt: { $gt: cutoff },
  }).lean();
  return doc?.response ?? null;
}

/** Simpan cache ber-scope. */
export async function setCached(
  mode: string,
  scope: string,
  promptPayload: string,
  response: unknown
): Promise<void> {
  await AiCache.updateOne(
    { promptHash: hashPrompt(mode, scope, promptPayload) },
    { $set: { mode, response, createdAt: new Date() } },
    { upsert: true }
  );
}

/** Pembatas percobaan autentikasi/registrasi dalam window bergeser sederhana. */
export async function consumeAuthRateLimit(
  bucketKey: string,
  limit: number,
  windowSeconds: number
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const now = new Date();
  const nextExpiry = new Date(now.getTime() + windowSeconds * 1000);

  // Hapus bucket kedaluwarsa lebih dulu agar bisa memulai window baru secara bersih
  await AuthAttempt.deleteOne({ bucketKey, expiresAt: { $lte: now } });

  const updated = await AuthAttempt.findOneAndUpdate(
    { bucketKey, expiresAt: { $gt: now }, count: { $lt: limit } },
    { $inc: { count: 1 } },
    { returnDocument: "after" }
  );
  if (updated) {
    return { allowed: true, retryAfterSec: 0 };
  }

  try {
    await AuthAttempt.create({ bucketKey, count: 1, expiresAt: nextExpiry });
    return { allowed: true, retryAfterSec: 0 };
  } catch (err) {
    if (!isDuplicateKeyError(err)) {
      throw err;
    }
    const existing = await AuthAttempt.findOne({ bucketKey }).lean();
    if (!existing || existing.expiresAt <= now) {
      return { allowed: true, retryAfterSec: 0 };
    }
    if (existing.count < limit) {
      const retried = await AuthAttempt.findOneAndUpdate(
        { bucketKey, expiresAt: { $gt: now }, count: { $lt: limit } },
        { $inc: { count: 1 } },
        { returnDocument: "after" }
      );
      if (retried) return { allowed: true, retryAfterSec: 0 };
    }
    const retryAfterSec = Math.max(
      1,
      Math.ceil((new Date(existing.expiresAt).getTime() - now.getTime()) / 1000)
    );
    return { allowed: false, retryAfterSec };
  }
}

/** Ekstrak IP dari header terkelola (Vercel/Cloudflare), abaikan header spoof umum. */
export function extractClientIp(source?: Request | Headers | null): string {
  if (!source) return "unknown";
  const headers = source instanceof Request ? source.headers : source;
  const vercelIp = headers.get("x-vercel-forwarded-for");
  if (vercelIp) return vercelIp.split(",")[0].trim() || "unknown";
  const cfIp = headers.get("cf-connecting-ip");
  if (cfIp) return cfIp.trim() || "unknown";
  return "unknown";
}

export { DAILY_LIMIT };
