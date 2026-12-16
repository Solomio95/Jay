import { z } from "zod";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api-error";
import { requirePromoter } from "@/lib/promoter/current";
import {
  loadCountItems,
  loadSystemQuantities,
  MAX_COUNT_QUANTITY,
  StockCountError,
  validateCountEntries,
} from "@/lib/inventory/stock-count";

const bodySchema = z.object({
  entries: z
    .array(
      z.object({
        productVariantId: z.string().min(1),
        countedQuantity: z.number().int().min(0).max(MAX_COUNT_QUANTITY),
      })
    )
    .min(1)
    .max(5000),
});

/** A promoter submits a full count. Stock is not changed until an admin approves. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const promoter = await requirePromoter();
    if (!promoter.ok) return promoter.response;
    const { id } = await params;

    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return Response.json({ error: { code: "VALIDATION_ERROR", message: "Counts must be whole numbers from 0 up." } }, { status: 400 });
    }
    const entries = parsed.data.entries;

    const count = await prisma.$transaction(async (tx) => {
      const current = await tx.stockCount.findUnique({ where: { id }, select: { id: true, countNumber: true, locationId: true, status: true } });
      if (!current || !promoter.allowedLocationIds.includes(current.locationId)) {
        throw new StockCountError("NOT_FOUND", "This count isn't for your counter.", 404);
      }
      // Only the first submit wins (double taps, two promoters at one counter).
      const claimed = await tx.stockCount.updateMany({
        where: { id, status: "REQUESTED" },
        data: { status: "SUBMITTED", submittedById: promoter.user.id, submittedAt: new Date() },
      });
      if (claimed.count === 0) throw new StockCountError("STATUS_CHANGED", "This count was already submitted or withdrawn.");

      const listed = await loadCountItems(tx, current.locationId);
      validateCountEntries(listed.map((i) => i.productVariantId), entries);

      const extraIds = entries.map((e) => e.productVariantId).filter((v) => !listed.some((i) => i.productVariantId === v));
      if (extraIds.length > 0) {
        const found = await tx.productVariant.count({ where: { id: { in: extraIds }, isActive: true } });
        if (found !== extraIds.length) throw new StockCountError("UNKNOWN_ITEM", "One of the added items no longer exists.", 400);
      }

      const system = await loadSystemQuantities(tx, current.locationId, entries.map((e) => e.productVariantId));
      await tx.stockCountLine.createMany({
        data: entries.map((e) => ({
          stockCountId: id,
          productVariantId: e.productVariantId,
          countedQuantity: e.countedQuantity,
          systemQuantity: system.get(e.productVariantId) ?? 0,
        })),
      });
      await tx.auditLog.create({
        data: {
          userId: promoter.user.id,
          action: "STOCK_COUNT_SUBMITTED",
          entityType: "StockCount",
          entityId: id,
          newValue: { countNumber: current.countNumber, items: entries.length },
        },
      });
      return current;
    });

    return Response.json({ data: { id: count.id, countNumber: count.countNumber, status: "SUBMITTED" } });
  } catch (error) {
    if (error instanceof StockCountError) {
      return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status });
    }
    return handleApiError(error);
  }
}
