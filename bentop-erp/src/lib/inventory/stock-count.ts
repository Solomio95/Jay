import type { Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * Counter stock counts.
 *
 * 1. An admin requests a count for a location (status REQUESTED).
 * 2. A promoter at that counter enters a full, blind count: they never see the system figure.
 *    Submitting records the system figure at that moment, but changes no stock (SUBMITTED).
 * 3. An admin reviews the differences and approves (APPROVED): stock is corrected by
 *    counted - system-at-submit, so sales made after submitting are not wiped out.
 *    Consignment shipment figures are only shown for comparison, never changed.
 */

export const OPEN_COUNT_STATUSES = ["REQUESTED", "SUBMITTED"] as const;
export const MAX_COUNT_QUANTITY = 100_000;

type Tx = Prisma.TransactionClient;

export class StockCountError extends Error {
  constructor(readonly code: string, message: string, readonly status = 409) {
    super(message);
  }
}

export function generateCountNumber(now = new Date()) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur" }).format(now).replaceAll("-", "");
  return `SC-${day}-${randomBytes(2).toString("hex").toUpperCase()}`;
}

export type CountItem = {
  productVariantId: string;
  sku: string;
  barcode: string | null;
  color: string;
  size: string;
  parentSku: string;
  productName: string;
};

/** The SKUs a counter must count: every active SKU the ERP holds a stock record for there. */
export async function loadCountItems(tx: Tx, locationId: string): Promise<CountItem[]> {
  const rows = await tx.stockLevel.findMany({
    where: { locationId, batchId: null, productVariant: { isActive: true, product: { isActive: true } } },
    distinct: ["productVariantId"],
    select: {
      productVariant: {
        select: {
          id: true,
          sku: true,
          barcode: true,
          color: true,
          size: true,
          product: { select: { name: true, skuPrefix: true } },
        },
      },
    },
  });
  return rows
    .map(({ productVariant: v }) => ({
      productVariantId: v.id,
      sku: v.sku,
      barcode: v.barcode,
      color: v.color,
      size: v.size,
      parentSku: v.product.skuPrefix,
      productName: v.product.name,
    }))
    .sort((a, b) => a.parentSku.localeCompare(b.parentSku) || a.sku.localeCompare(b.sku));
}

/** What the ERP thinks is on hand per SKU at a location (aggregate rows only). */
export async function loadSystemQuantities(tx: Tx, locationId: string, variantIds: string[]) {
  const sums = await tx.stockLevel.groupBy({
    by: ["productVariantId"],
    where: { locationId, batchId: null, productVariantId: { in: variantIds } },
    _sum: { quantityOnHand: true },
  });
  const map = new Map<string, number>(variantIds.map((id) => [id, 0]));
  for (const s of sums) map.set(s.productVariantId, s._sum.quantityOnHand ?? 0);
  return map;
}

export type CountEntry = { productVariantId: string; countedQuantity: number };

/**
 * Checks a submitted count: every listed SKU needs a number (0 if none), no duplicates,
 * whole numbers only. Extra SKUs (found at the counter but not listed) are allowed.
 */
export function validateCountEntries(listedVariantIds: string[], entries: CountEntry[]) {
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.productVariantId)) throw new StockCountError("DUPLICATE_ITEM", "An item was entered twice.", 400);
    seen.add(e.productVariantId);
    if (!Number.isInteger(e.countedQuantity) || e.countedQuantity < 0 || e.countedQuantity > MAX_COUNT_QUANTITY) {
      throw new StockCountError("INVALID_QUANTITY", "Counts must be whole numbers from 0 up.", 400);
    }
  }
  const missing = listedVariantIds.filter((id) => !seen.has(id));
  if (missing.length > 0) {
    throw new StockCountError(
      "COUNT_INCOMPLETE",
      `${missing.length} item(s) have no count. Enter 0 for items that aren't there, or refresh if the list changed.`,
      409
    );
  }
}

export type AdjustmentPlan = { productVariantId: string; delta: number; from: number; to: number };

/**
 * How approving changes stock. The difference found at submit time (counted - system) is
 * applied to today's on-hand figure; on-hand never goes below zero.
 */
export function planCountAdjustment(line: { countedQuantity: number; systemQuantity: number }, currentOnHand: number) {
  const difference = line.countedQuantity - line.systemQuantity;
  const to = Math.max(0, currentOnHand + difference);
  return { difference, from: currentOnHand, to, applied: to - currentOnHand };
}

/** Approves a submitted count and corrects stock. Runs inside the caller's transaction. */
export async function applyApprovedCount(
  tx: Tx,
  count: { id: string; countNumber: string; locationId: string; submittedById: string | null },
  adminId: string
) {
  const lines = await tx.stockCountLine.findMany({ where: { stockCountId: count.id } });
  const changes: AdjustmentPlan[] = [];

  for (const line of lines) {
    if (line.countedQuantity === line.systemQuantity) {
      await tx.stockCountLine.update({ where: { id: line.id }, data: { appliedDelta: 0 } });
      continue;
    }
    // The primary aggregate row (lowest id), the same row stock reservations use.
    let row = await tx.stockLevel.findFirst({
      where: { productVariantId: line.productVariantId, locationId: count.locationId, batchId: null },
      orderBy: { id: "asc" },
    });
    const otherRows = await tx.stockLevel.aggregate({
      where: {
        productVariantId: line.productVariantId,
        locationId: count.locationId,
        batchId: null,
        ...(row ? { id: { not: row.id } } : {}),
      },
      _sum: { quantityOnHand: true },
    });
    const currentTotal = (row?.quantityOnHand ?? 0) + (otherRows._sum.quantityOnHand ?? 0);
    const plan = planCountAdjustment(line, currentTotal);
    // Never push the primary row itself below zero.
    const applied = Math.max(plan.applied, -(row?.quantityOnHand ?? 0));

    if (applied !== 0) {
      if (row) {
        row = await tx.stockLevel.update({ where: { id: row.id }, data: { quantityOnHand: { increment: applied } } });
      } else {
        row = await tx.stockLevel.create({
          data: { productVariantId: line.productVariantId, locationId: count.locationId, quantityOnHand: applied },
        });
      }
      await tx.stockMovement.create({
        data: {
          productVariantId: line.productVariantId,
          fromLocationId: applied < 0 ? count.locationId : null,
          toLocationId: applied > 0 ? count.locationId : null,
          movementType: "ADJUSTMENT",
          quantity: Math.abs(applied),
          referenceNumber: count.countNumber,
          reason: `Stock count ${count.countNumber}`,
          performedById: count.submittedById ?? adminId,
          approvedById: adminId,
        },
      });
    }
    await tx.stockCountLine.update({ where: { id: line.id }, data: { appliedDelta: applied } });
    changes.push({ productVariantId: line.productVariantId, delta: applied, from: currentTotal, to: currentTotal + applied });
  }
  return changes;
}

/**
 * For consignment counters: units the consignment shipments say should still be there
 * (shipped - sold - returned on open shipments), per SKU. Shown for comparison only.
 */
export async function loadConsignmentRemaining(tx: Tx, locationId: string) {
  const items = await tx.consignmentShipmentItem.findMany({
    where: { shipment: { toLocationId: locationId, status: { in: ["SHIPPED", "PARTIAL_SETTLED"] } } },
    select: { productVariantId: true, quantityShipped: true, quantitySold: true, quantityReturned: true },
  });
  const map = new Map<string, number>();
  for (const i of items) {
    const remaining = Math.max(0, i.quantityShipped - i.quantitySold - i.quantityReturned);
    map.set(i.productVariantId, (map.get(i.productVariantId) ?? 0) + remaining);
  }
  return map;
}
