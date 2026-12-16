import { z } from "zod";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api-error";
import { requireAdminSession } from "@/lib/oauth/admin";
import { generateCountNumber, OPEN_COUNT_STATUSES } from "@/lib/inventory/stock-count";

export async function GET(request: Request) {
  try {
    const admin = await requireAdminSession();
    if (!admin.ok) return admin.response;
    const status = new URL(request.url).searchParams.get("status");
    const counts = await prisma.stockCount.findMany({
      where: status ? { status: status as never } : {},
      orderBy: { requestedAt: "desc" },
      take: 200,
      select: {
        id: true,
        countNumber: true,
        status: true,
        dueDate: true,
        requestedAt: true,
        submittedAt: true,
        reviewedAt: true,
        location: { select: { id: true, name: true, type: true } },
        submittedBy: { select: { name: true } },
        _count: { select: { lines: true } },
      },
    });
    return Response.json({ data: counts });
  } catch (error) {
    return handleApiError(error);
  }
}

const requestSchema = z.object({
  locationIds: z.array(z.string().min(1)).min(1).max(200),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  note: z.string().trim().max(500).optional(),
});

/** An admin asks one or more counters for a full stock count. */
export async function POST(request: Request) {
  try {
    const admin = await requireAdminSession();
    if (!admin.ok) return admin.response;
    const parsed = requestSchema.safeParse(await request.json());
    if (!parsed.success) {
      return Response.json({ error: { code: "VALIDATION_ERROR", message: "Pick at least one location." } }, { status: 400 });
    }
    const { locationIds, dueDate, note } = parsed.data;

    const result = await prisma.$transaction(async (tx) => {
      const locations = await tx.location.findMany({
        where: { id: { in: locationIds }, isActive: true },
        select: { id: true, name: true },
      });
      const open = await tx.stockCount.findMany({
        where: { locationId: { in: locationIds }, status: { in: [...OPEN_COUNT_STATUSES] } },
        select: { locationId: true },
      });
      const busy = new Set(open.map((o) => o.locationId));
      const created = [];
      const skipped = [];
      for (const loc of locations) {
        if (busy.has(loc.id)) {
          skipped.push({ location: loc.name, reason: "already has an open count" });
          continue;
        }
        const count = await tx.stockCount.create({
          data: {
            countNumber: generateCountNumber(),
            locationId: loc.id,
            requestedById: admin.adminId,
            dueDate: dueDate ? new Date(`${dueDate}T23:59:59.999+08:00`) : null,
            note: note || null,
          },
          select: { id: true, countNumber: true },
        });
        await tx.auditLog.create({
          data: {
            userId: admin.adminId,
            action: "STOCK_COUNT_REQUESTED",
            entityType: "StockCount",
            entityId: count.id,
            newValue: { countNumber: count.countNumber, location: loc.name, dueDate: dueDate ?? null },
          },
        });
        created.push({ ...count, location: loc.name });
      }
      return { created, skipped };
    });

    return Response.json({ data: result }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
