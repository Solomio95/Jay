import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  loadCountItems,
  loadSystemQuantities,
  MAX_COUNT_QUANTITY,
  StockCountError,
  validateCountEntries,
} from "./stock-count";

/**
 * Counting, shared by promoters (their own counters) and office staff (any location,
 * e.g. HQ Warehouse Kedah). `"all"` means every location.
 */
export type CountScope = string[] | "all";

const scopeWhere = (scope: CountScope) => (scope === "all" ? {} : { locationId: { in: scope } });
const inScope = (scope: CountScope, locationId: string) => scope === "all" || scope.includes(locationId);

/** Open counts with their items, and the last few sent. Blind: system quantities are never included. */
export async function listOpenCounts(scope: CountScope) {
  const [open, recent] = await Promise.all([
    prisma.stockCount.findMany({
      where: { ...scopeWhere(scope), status: "REQUESTED" },
      orderBy: { requestedAt: "asc" },
      select: {
        id: true,
        countNumber: true,
        note: true,
        dueDate: true,
        requestedAt: true,
        location: { select: { id: true, name: true } },
      },
    }),
    prisma.stockCount.findMany({
      where: { ...scopeWhere(scope), status: { in: ["SUBMITTED", "APPROVED"] } },
      orderBy: { submittedAt: "desc" },
      take: 5,
      select: {
        countNumber: true,
        status: true,
        submittedAt: true,
        location: { select: { name: true } },
        submittedBy: { select: { name: true } },
      },
    }),
  ]);
  const counts = await Promise.all(open.map(async (c) => ({ ...c, items: await loadCountItems(prisma, c.location.id) })));
  return { counts, recent };
}

/** One active SKU by exact barcode or SKU (any case), for items found that aren't on the list. */
export async function lookupCountItem(code: string) {
  if (!code) return null;
  const v = await prisma.productVariant.findFirst({
    where: {
      isActive: true,
      product: { isActive: true },
      OR: [{ barcode: code }, { sku: { equals: code, mode: "insensitive" } }],
    },
    select: { id: true, sku: true, barcode: true, color: true, size: true, product: { select: { name: true, skuPrefix: true } } },
  });
  return v
    ? {
        productVariantId: v.id,
        sku: v.sku,
        barcode: v.barcode,
        color: v.color,
        size: v.size,
        parentSku: v.product.skuPrefix,
        productName: v.product.name,
      }
    : null;
}

export const countSubmitSchema = z.object({
  entries: z
    .array(
      z.object({
        productVariantId: z.string().min(1),
        countedQuantity: z.number().int().min(0).max(MAX_COUNT_QUANTITY),
      }),
    )
    .min(1)
    .max(5000),
});

/** Sends a full count. Stock is not changed until an admin approves. */
export async function submitCount(
  id: string,
  entries: z.infer<typeof countSubmitSchema>["entries"],
  userId: string,
  scope: CountScope,
) {
  return prisma.$transaction(async (tx) => {
    const current = await tx.stockCount.findUnique({
      where: { id },
      select: { id: true, countNumber: true, locationId: true, status: true },
    });
    if (!current || !inScope(scope, current.locationId)) {
      throw new StockCountError("NOT_FOUND", "This count isn't for your counter.", 404);
    }
    // Only the first submit wins (double taps, two people at one location).
    const claimed = await tx.stockCount.updateMany({
      where: { id, status: "REQUESTED" },
      data: { status: "SUBMITTED", submittedById: userId, submittedAt: new Date() },
    });
    if (claimed.count === 0) throw new StockCountError("STATUS_CHANGED", "This count was already submitted or withdrawn.");

    const listed = await loadCountItems(tx, current.locationId);
    validateCountEntries(
      listed.map((i) => i.productVariantId),
      entries,
    );

    const extraIds = entries.map((e) => e.productVariantId).filter((v) => !listed.some((i) => i.productVariantId === v));
    if (extraIds.length > 0) {
      const found = await tx.productVariant.count({ where: { id: { in: extraIds }, isActive: true } });
      if (found !== extraIds.length) throw new StockCountError("UNKNOWN_ITEM", "One of the added items no longer exists.", 400);
    }

    const system = await loadSystemQuantities(
      tx,
      current.locationId,
      entries.map((e) => e.productVariantId),
    );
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
        userId,
        action: "STOCK_COUNT_SUBMITTED",
        entityType: "StockCount",
        entityId: id,
        newValue: { countNumber: current.countNumber, items: entries.length },
      },
    });
    return current;
  });
}

export function stockCountErrorResponse(error: unknown) {
  if (!(error instanceof StockCountError)) return null;
  return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status });
}
