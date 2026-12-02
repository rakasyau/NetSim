import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { connectDB, Project, safeLogActivity } from "@/lib/db";

/* ---------------------------------------------------------
 * GET  /api/projects — daftar proyek milik user (aktif)
 *      Query: ?search=&status=&tag=&sort=&limit=&offset=
 * POST /api/projects — buat proyek baru
 * ------------------------------------------------------- */
const createSchema = z.object({
  name: z.string().trim().min(2, "Nama minimal 2 karakter").max(150),
  description: z.string().trim().max(1000).optional().default(""),
});

function parseBoundedInt(raw: string | null, defaultVal: number, min: number, max: number): number {
  if (raw === null || raw.trim() === "") return defaultVal;
  const num = Number(raw);
  if (!Number.isFinite(num)) return defaultVal;
  const intVal = Math.trunc(num);
  return Math.min(max, Math.max(min, intVal));
}

type ProjectListRow = {
  _id: unknown;
  name: string;
  description?: string;
  status: string;
  tags?: string[];
  topology?: {
    nodes?: { type: string; vendor?: string }[];
  };
  updatedAt?: Date | string;
  createdAt?: Date | string;
};

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const search = searchParams.get("search")?.trim() ?? "";
  const status = searchParams.get("status")?.trim() ?? "";
  const tag = searchParams.get("tag")?.trim() ?? "";
  const sort = searchParams.get("sort") ?? "updatedAt";
  const limit = parseBoundedInt(searchParams.get("limit"), 50, 1, 100);
  const offset = parseBoundedInt(searchParams.get("offset"), 0, 0, 100_000);

  await connectDB();

  const filter: Record<string, unknown> = {
    ownerId: session.user.id,
    deletedAt: null,
  };

  if (status && ["draft", "completed", "shared"].includes(status)) {
    filter.status = status;
  }
  if (tag) {
    filter.tags = tag;
  }
  if (search) {
    filter.$text = { $search: search };
  }

  const sortField: Record<string, 1 | -1> =
    sort === "name" ? { name: 1 } : sort === "createdAt" ? { createdAt: -1 } : { updatedAt: -1 };

  const [projects, total] = await Promise.all([
    Project.find(filter)
      .sort(sortField)
      .skip(offset)
      .limit(limit)
      .select("name description status tags topology.nodes.type topology.nodes.vendor updatedAt createdAt")
      .lean<ProjectListRow[]>(),
    Project.countDocuments(filter),
  ]);

  return NextResponse.json({
    projects: projects.map((p) => {
      const nodes = p.topology?.nodes ?? [];
      return {
        id: String(p._id),
        name: p.name,
        description: p.description ?? "",
        status: p.status,
        tags: p.tags ?? [],
        nodeCount: nodes.length,
        nodes: nodes.map((n) => ({ type: n.type, vendor: n.vendor ?? "generic" })),
        updatedAt: p.updatedAt instanceof Date ? p.updatedAt.toISOString() : String(p.updatedAt ?? ""),
        createdAt: p.createdAt instanceof Date ? p.createdAt.toISOString() : String(p.createdAt ?? ""),
      };
    }),
    total,
  });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  if (!body) {
    return NextResponse.json({ error: "Body tidak valid" }, { status: 400 });
  }

  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    const firstError = parsed.error.issues[0]?.message ?? "Data tidak valid";
    return NextResponse.json({ error: firstError }, { status: 400 });
  }

  await connectDB();
  const project = await Project.create({
    ownerId: session.user.id,
    name: parsed.data.name,
    description: parsed.data.description,
    topology: { nodes: [], edges: [] },
    topologyRevision: 0,
    configs: [],
    aiChatHistory: [],
    versions: [],
  });

  await safeLogActivity({
    userId: session.user.id,
    projectId: project._id,
    action: "project_created",
    metadata: { name: parsed.data.name },
  });

  return NextResponse.json({ project: { id: String(project._id) } }, { status: 201 });
}
