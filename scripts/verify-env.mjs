/* Verifikasi kredensial NetSim: cek kesiapan .env.local, konektivitas MongoDB & model Gemini.
 * Jalankan: node scripts/verify-env.mjs (dari root NetSim)
 */
import fs from 'fs';
import path from 'path';

const REQUIRED_MODELS = ['gemini-4-hydrogen', 'gemini-3.6-flash', 'gemini-2.5-flash'];

function loadEnvLocal() {
  const p = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(p)) return {};
  const content = fs.readFileSync(p, 'utf8');
  const out = {};
  for (const line of content.split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

const env = loadEnvLocal();
const uri = env.MONGODB_URI;
const key = env.GEMINI_API_KEY;
const authSecret = env.AUTH_SECRET;

if (!uri || !key || !authSecret) {
  console.error(
    'FAIL: Pastikan MONGODB_URI, GEMINI_API_KEY, dan AUTH_SECRET sudah terisi di .env.local.'
  );
  process.exit(1);
}
console.log('Env vars : MONGODB_URI, GEMINI_API_KEY, AUTH_SECRET tersedia (nilai disamarkan).');

// --- Tes 1: MongoDB ping ---
import { MongoClient } from 'mongodb';
let mongoOk = false;
try {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
  await client.connect();
  const ping = await client.db().command({ ping: 1 });
  mongoOk = ping?.ok === 1;
  console.log('MongoDB  :', mongoOk ? 'OK (ping berhasil)' : 'GAGAL (ping tidak ok)');
  await client.close();
} catch (e) {
  console.error('MongoDB  : GAGAL —', e instanceof Error ? e.message : 'Koneksi gagal');
}

// --- Tes 2: Gemini auth + kecocokan model utama & fallback ---
let geminiOk = true;
try {
  for (const model of REQUIRED_MODELS) {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}`,
      {
        headers: {
          'x-goog-api-key': key,
        },
        signal: AbortSignal.timeout(15000),
      }
    );
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.error) {
      geminiOk = false;
      console.error(`Gemini   : GAGAL (${model}) —`, data?.error?.message ?? `HTTP ${r.status}`);
    } else {
      const methods = Array.isArray(data.supportedGenerationMethods)
        ? data.supportedGenerationMethods
        : [];
      const supportsGenerate = methods.includes('generateContent');
      const okModel = data.name === `models/${model}` && supportsGenerate;
      if (!okModel) geminiOk = false;
      console.log(
        'Gemini   :',
        okModel
          ? `OK (model ${model} mendukung generateContent)`
          : `GAGAL (model ${model} tidak mendukung generateContent)`
      );
    }
  }
} catch (e) {
  geminiOk = false;
  console.error('Gemini   : GAGAL —', e instanceof Error ? e.message : 'Permintaan gagal');
}

console.log('\nRESULT:', mongoOk && geminiOk ? 'SEMUA VALID' : 'ADA YANG GAGAL');
process.exit(mongoOk && geminiOk ? 0 : 1);
