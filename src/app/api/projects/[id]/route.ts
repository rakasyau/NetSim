import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { connectDB, isValidObjectId, Project, safeLogActivity } from "@/lib/db";
import { parseIPv4Cidr } from "@/lib/topology-validation";

/* ---------------------------------------------------------
 * GET    /api/projects/[id] — detail proyek (ownership check)
 * PUT    /api/projects/[id] — update metadata / topologi (berversi)
 * DELETE /api/projects/[id] — soft delete (deletedAt)
 * ------------------------------------------------------- */
const interfaceSchema = z.object({
  name: z.string().trim().min(1).max(30),
  ip: z
    .string()
    .trim()
    .max(40)
    .optional()
    .default("")
    .refine((val) => parseIPv4Cidr(val) !== null, {
      message: "Format IP/CIDR tidak valid (gunakan IPv4/CIDR atau 'dhcp').",
    }),
  vlan: z.number().int().min(1).max(4094).nullable().optional(),
  description: z.string().trim().max(200).optional().default(""),
});

const topologySchema = z
  .object({
    nodes: z
      .array(
        z.object({
          id: z.string().min(1).max(60),
          type: z.enum(["router", "switch", "server", "pc", "laptop", "ap", "firewall", "cloud", "printer"]),
          vendor: z.enum(["mikrotik", "cisco", "linux", "generic"]),
          position: z.object({
            x: z.number().finite(),
            y: z.number().finite(),
          }),
          properties: z.object({
            hostname: z.string().trim().min(1).max(60),
            interfaces: z.array(interfaceSchema).max(24),
          }),
        })
      )
      .max(200),
    edges: z
      .array(
        z.object({
          id: z.string().min(1).max(60),
          source: z.string().min(1).max(60),
          target: z.string().min(1).max(60),
          sourceInterface: z.string().max(30).optional(),
          targetInterface: z.string().max(30).optional(),
          linkType: z.enum(["ethernet", "fiber", "wireless"]).optional(),
        })
      )
      .max(400),
  })
  .superRefine((topo, ctx) => {
    const nodeIds = new Set<string>();
    for (const node of topo.nodes) {
      if (nodeIds.has(node.id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplikat node ID: ${node.id}` });
        return;
      }
      nodeIds.add(node.id);
      const ifNames = new Set<string>();
      for (const iface of node.properties.interfaces) {
        if (ifNames.has(iface.name)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Interface duplikat '${iface.name}' pada ${node.properties.hostname}`,
          });
          return;
        }
        ifNames.add(iface.name);
      }
    }
    const edgeIds = new Set<string>();
    for (const edge of topo.edges) {
      if (edgeIds.has(edge.id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplikat edge ID: ${edge.id}` });
        return;
      }
      edgeIds.add(edge.id);
      if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Kabel ${edge.id} merujuk ke perangkat yang tidak ada di topologi`,
        });
        return;
      }
    }
  });

const updateSchema = z.object({
  name: z.string().trim().min(2, "Nama minimal 2 karakter").max(150).optional(),
  description: z.string().trim().max(1000).optional(),
  status: z.enum(["draft", "completed", "shared"]).optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(10).optional(),
  topology: topologySchema.optional(),
  expectedRevision: z.number().int().min(0).optional(),
});

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!isValidObjectId(id)) {
    return NextResponse.json({ error: "ID proyek tidak valid" }, { status: 400 });
  }

  await connectDB();

  const project = await Project.findOne({
    _id: id,
    ownerId: session.user.id,
    deletedAt: null,
  });

  if (!project) {
    return NextResponse.json({ error: "Proyek tidak ditemukan" }, { status: 404 });
  }

  return NextResponse.json({ project });
}

export async function PUT(req: Request, { params }: Ctx) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!isValidObjectId(id)) {
    return NextResponse.json({ error: "ID proyek tidak valid" }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  if (!body) {
    return NextResponse.json({ error: "Body tidak valid" }, { status: 400 });
  }

  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    const firstError = parsed.error.issues[0]?.message ?? "Data tidak valid";
    return NextResponse.json({ error: firstError }, { status: 400 });
  }

  const { expectedRevision, ...fieldsToSet } = parsed.data;
  if (Object.keys(fieldsToSet).length === 0) {
    return NextResponse.json({ error: "Tidak ada perubahan yang dikirim" }, { status: 400 });
  }

  await connectDB();

  const filter: Record<string, unknown> = {
    _id: id,
    ownerId: session.user.id,
    deletedAt: null,
  };
  if (fieldsToSet.topology && expectedRevision !== undefined) {
    filter.$or = [
      { topologyRevision: expectedRevision },
      ...(expectedRevision === 0 ? [{ topologyRevision: { $exists: false } }] : []),
    ];
  }

  const updateOp: Record<string, unknown> = { $set: fieldsToSet };
  if (fieldsToSet.topology) {
    updateOp.$inc = { topologyRevision: 1 };
  }

  const project = await Project.findOneAndUpdate(filter, updateOp, {
    returnDocument: "after",
  }).select("name status topologyRevision updatedAt");

  if (!project) {
    if (fieldsToSet.topology && expectedRevision !== undefined) {
      const latest = await Project.findOne({
        _id: id,
        ownerId: session.user.id,
        deletedAt: null,
      })
        .select("topologyRevision")
        .lean<{ topologyRevision?: number } | null>();
      if (latest) {
        return NextResponse.json(
          {
            error: "Konflik versi: proyek telah diperbarui di tab atau sesi lain.",
            code: "revision_conflict",
            topologyRevision: latest.topologyRevision ?? 0,
          },
          { status: 409 }
        );
      }
    }
    return NextResponse.json({ error: "Proyek tidak ditemukan" }, { status: 404 });
  }

  await safeLogActivity({
    userId: session.user.id,
    projectId: project._id,
    action: "project_updated",
    metadata: { fields: Object.keys(fieldsToSet) },
  });

  return NextResponse.json({
    ok: true,
    project: {
      id: String(project._id),
      name: project.name,
      status: project.status,
      topologyRevision: project.topologyRevision ?? 0,
      updatedAt: project.updatedAt,
    },
  });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!isValidObjectId(id)) {
    return NextResponse.json({ error: "ID proyek tidak valid" }, { status: 400 });
  }

  await connectDB();

  const project = await Project.findOneAndUpdate(
    { _id: id, ownerId: session.user.id, deletedAt: null },
    { $set: { deletedAt: new Date() } },
    { returnDocument: "after" }
  );

  if (!project) {
    return NextResponse.json({ error: "Proyek tidak ditemukan" }, { status: 404 });
  }

  await safeLogActivity({
    userId: session.user.id,
    projectId: project._id,
    action: "project_deleted",
    metadata: { name: project.name },
  });

  return NextResponse.json({ ok: true, deletedAt: project.deletedAt });
}
