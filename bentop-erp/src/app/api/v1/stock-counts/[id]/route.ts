import { z } from "zod";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api-error";
import { requireAdminSession } from "@/lib/oauth/admin";
import { applyApprovedCount, loadConsignmentRemaining, StockCountError } from "@/lib/inventory/stock-count";

/** One count with every line: counted, system at submit, difference, and current stock. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdminSession();
    if (!admin.ok) return admin.response;
    const { id } = await params;

    const count = await prisma.stockCount.findUnique({
      where: { id },
      include: {
        location: { select: { id: true, name: true, type: true } },
        requestedBy: { select: { name: true } },
        submittedBy: { select: { name: true } },
        reviewedBy: { select: { name: true } },
        lines: {
          include: {
            productVariant: {
              select: { sku: true, color: true, size: true, sellingPriceMyr: true, product: { select: { name: true, skuPrefix: true } } },
            },
          },
        },
      },
    });
    if (!count) return Response.json({ error: { code: "NOT_FOUND", message: "Count not found" } }, { status: 404 });

    const isConsignment = count.location.type === "CONSIGNMENT";
    const consignment = isConsignment ? await loadConsignmentRemaining(prisma, count.locationId) : null;

    const lines = count.lines
      .map((l) => {
        const difference = l.countedQuantity - l.systemQuantity;
        const consignmentRemaining = consignment ? (consignment.get(l.productVariantId) ?? 0) : null;
        return {
          id: l.id,
          sku: l.productVariant.sku,
          parentSku: l.productVariant.product.skuPrefix,
          productName: l.productVariant.product.name,
          color: l.productVariant.color,
          size: l.productVariant.size,
          countedQuantity: l.countedQuantity,
          systemQuantity: l.systemQuantity,
          difference,
          differenceValueMyr: Math.round(difference * Number(l.productVariant.sellingPriceMyr) * 100) / 100,
          appliedDelta: l.appliedDelta,
          consignmentRemaining,
          consignmentDifference: consignmentRemaining === null ? null : l.countedQuantity - consignmentRemaining,
        };
      })
      .sort((a, b) => a.parentSku.localeCompare(b.parentSku) || a.sku.localeCompare(b.sku));

    return Response.json({
      data: {
        id: count.id,
        countNumber: count.countNumber,
        status: count.status,
        note: count.note,
        dueDate: count.dueDate,
        requestedAt: count.requestedAt,
        requestedBy: count.requestedBy.name,
        submittedAt: count.submittedAt,
        submittedBy: count.submittedBy?.name ?? null,
        reviewedAt: count.reviewedAt,
        reviewedBy: count.reviewedBy?.name ?? null,
        reviewNote: count.reviewNote,
        location: count.location,
        isConsignment,
        lines,
        summary: {
          items: lines.length,
          itemsDifferent: lines.filter((l) => l.difference !== 0).length,
          unitsOver: lines.reduce((s, l) => s + Math.max(0, l.difference), 0),
          unitsShort: lines.reduce((s, l) => s + Math.max(0, -l.difference), 0),
          netValueMyr: Math.round(lines.reduce((s, l) => s + l.differenceValueMyr, 0) * 100) / 100,
          consignmentItemsDifferent: consignment ? lines.filter((l) => l.consignmentDifference !== 0).length : null,
        },
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

const actionSchema = z.object({
  action: z.enum(["approve", "recount", "cancel"]),
  note: z.string().trim().max(500).optional(),
});

const TRANSITIONS = {
  approve: { from: ["SUBMITTED"], to: "APPROVED", audit: "STOCK_COUNT_APPROVED" },
  recount: { from: ["SUBMITTED"], to: "REQUESTED", audit: "STOCK_COUNT_RECOUNT_REQUESTED" },
  cancel: { from: ["REQUESTED", "SUBMITTED"], to: "CANCELLED", audit: "STOCK_COUNT_CANCELLED" },
} as const;

/** Admin decision on a count: approve (corrects stock), ask for a recount, or cancel. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdminSession();
    if (!admin.ok) return admin.response;
    const { id } = await params;
    const parsed = actionSchema.safeParse(await request.json());
    if (!parsed.success) return Response.json({ error: { code: "VALIDATION_ERROR", message: "Unknown action" } }, { status: 400 });
    const { action, note } = parsed.data;
    const t = TRANSITIONS[action];

    const result = await prisma.$transaction(async (tx) => {
      const count = await tx.stockCount.findUnique({
        where: { id },
        select: { id: true, countNumber: true, locationId: true, status: true, submittedById: true },
      });
      if (!count) throw new StockCountError("NOT_FOUND", "Count not found", 404);

      // Claim the status first so double clicks or two admins can't apply a count twice.
      const claimed = await tx.stockCount.updateMany({
        where: { id, status: { in: [...t.from] } },
        data:
          action === "recount"
            ? { status: t.to, submittedById: null, submittedAt: null, reviewNote: note || null }
            : { status: t.to, reviewedById: admin.adminId, reviewedAt: new Date(), reviewNote: note || null },
      });
      if (claimed.count === 0) {
        throw new StockCountError("STATUS_CHANGED", `This count is ${count.status.toLowerCase()} and can't be changed that way. Refresh the page.`);
      }

      let changes: Awaited<ReturnType<typeof applyApprovedCount>> = [];
      if (action === "approve") changes = await applyApprovedCount(tx, count, admin.adminId);
      if (action === "recount") await tx.stockCountLine.deleteMany({ where: { stockCountId: id } });

      await tx.auditLog.create({
        data: {
          userId: admin.adminId,
          action: t.audit,
          entityType: "StockCount",
          entityId: id,
          oldValue: { status: count.status },
          newValue: {
            countNumber: count.countNumber,
            status: t.to,
            note: note || null,
            ...(action === "approve" ? { adjustedItems: changes.filter((c) => c.delta !== 0).length, changes } : {}),
          },
        },
      });
      return { status: t.to, adjustedItems: changes.filter((c) => c.delta !== 0).length };
    });

    return Response.json({ data: result });
  } catch (error) {
    if (error instanceof StockCountError) {
      return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status });
    }
    return handleApiError(error);
  }
}
