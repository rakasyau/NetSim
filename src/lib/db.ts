import mongoose from 'mongoose';
import User from '@/models/User';
import Project from '@/models/Project';
import ActivityLog from '@/models/ActivityLog';

/* ---------------------------------------------------------
 * Koneksi MongoDB dengan global cache (Next.js hot-reload safe)
 * Port dari bahan/skema mongoose/index.js
 * ------------------------------------------------------- */
const globalForMongoose = globalThis as unknown as {
  _mongooseConn?: { conn: typeof mongoose | null; promise: Promise<typeof mongoose> | null };
};

let cached = globalForMongoose._mongooseConn;
if (!cached) {
  cached = globalForMongoose._mongooseConn = { conn: null, promise: null };
}

export async function connectDB(): Promise<typeof mongoose> {
  if (cached!.conn) return cached!.conn;

  if (!cached!.promise) {
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error('MONGODB_URI belum diset di environment variable');

    cached!.promise = mongoose.connect(uri, {
      bufferCommands: false,
    });
  }

  try {
    cached!.conn = await cached!.promise;
    return cached!.conn;
  } catch (err) {
    cached!.promise = null;
    cached!.conn = null;
    throw err;
  }
}

export function isValidObjectId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-fA-F0-9]{24}$/.test(id);
}

export async function safeLogActivity(entry: {
  userId: string | mongoose.Types.ObjectId;
  projectId?: string | mongoose.Types.ObjectId | null;
  action:
    | 'project_created'
    | 'project_updated'
    | 'project_deleted'
    | 'project_duplicated'
    | 'project_shared'
    | 'ai_generated_topology'
    | 'ai_generated_config'
    | 'config_exported'
    | 'version_snapshot_created'
    | 'login';
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await ActivityLog.create({
      userId: entry.userId,
      projectId: entry.projectId ?? null,
      action: entry.action,
      metadata: entry.metadata ?? {},
    });
  } catch (err) {
    console.error('[ActivityLog] gagal mencatat aktivitas:', err);
  }
}

export { User, Project, ActivityLog };
export default connectDB;
