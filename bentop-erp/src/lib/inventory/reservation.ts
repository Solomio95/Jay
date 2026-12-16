import type { Prisma } from "@prisma/client";

export function calculateAvailableStock(
  quantityOnHand: number,
  quantityReserved: number,
) {
  return Math.max(0, quantityOnHand - quantityReserved);
}

export function assertEnoughAvailableStock(input: {
  available: number;
  requested: number;
  itemLabel: string;
}) {
  if (input.available < input.requested) {
    throw new Error(
      `INSUFFICIENT_STOCK:Only ${input.available} available for ${input.itemLabel}, requested ${input.requested}`,
    );
  }
}

export function mergeRequestedQuantities<
  T extends { productVariantId: string; quantity: number },
>(items: T[]) {
  const quantities = new Map<string, number>();

  for (const item of items) {
    quantities.set(
      item.productVariantId,
      (quantities.get(item.productVariantId) ?? 0) + item.quantity,
    );
  }

  return quantities;
}

// ─── Atomic database operations ──────────────────────────────────────────────
//
// Stock availability is tracked on the aggregate stock row (batchId = null) for
// each variant + location. Each helper below checks availability and changes the
// row in a single conditional UPDATE. PostgreSQL locks the row and re-evaluates
// the WHERE clause against the latest committed values, so two concurrent
// requests can never both claim the same units. Call these inside the
// transaction that records the order, sale or transfer, so a later failure
// rolls the reservation back.

type StockTx = Pick<Prisma.TransactionClient, "$executeRaw" | "stockLevel">;

type StockTarget = {
  productVariantId: string;
  locationId: string;
  quantity: number;
};

async function throwInsufficient(
  tx: StockTx,
  input: StockTarget & { itemLabel: string },
): Promise<never> {
  const row = await tx.stockLevel.findFirst({
    where: {
      productVariantId: input.productVariantId,
      locationId: input.locationId,
      batchId: null,
    },
    orderBy: { id: "asc" },
  });
  // The conditional update already failed; this read only builds the message.
  // Under concurrent load it may be slightly stale, so cap it below the request.
  const available = Math.min(
    calculateAvailableStock(row?.quantityOnHand ?? 0, row?.quantityReserved ?? 0),
    input.quantity - 1,
  );
  throw new Error(
    `INSUFFICIENT_STOCK:Only ${available} available for ${input.itemLabel}, requested ${input.quantity}`,
  );
}

/** Hold stock for an order or transfer. Throws INSUFFICIENT_STOCK:… if not enough is free. */
export async function reserveStock(
  tx: StockTx,
  input: StockTarget & { itemLabel: string },
) {
  if (input.quantity <= 0) return;

  const updated = await tx.$executeRaw`
    UPDATE "stock_levels"
    SET "quantityReserved" = "quantityReserved" + ${input.quantity},
        "updatedAt" = NOW()
    WHERE "id" = (
        SELECT "id" FROM "stock_levels"
        WHERE "productVariantId" = ${input.productVariantId}
          AND "locationId" = ${input.locationId}
          AND "batchId" IS NULL
        ORDER BY "id"
        LIMIT 1
      )
      AND "quantityOnHand" - "quantityReserved" >= ${input.quantity}`;

  if (updated === 0) await throwInsufficient(tx, input);
}

/** Take stock immediately (e.g. a promoter sale), without touching other people's reservations. */
export async function consumeAvailableStock(
  tx: StockTx,
  input: StockTarget & { itemLabel: string },
) {
  if (input.quantity <= 0) return;

  const updated = await tx.$executeRaw`
    UPDATE "stock_levels"
    SET "quantityOnHand" = "quantityOnHand" - ${input.quantity},
        "updatedAt" = NOW()
    WHERE "id" = (
        SELECT "id" FROM "stock_levels"
        WHERE "productVariantId" = ${input.productVariantId}
          AND "locationId" = ${input.locationId}
          AND "batchId" IS NULL
        ORDER BY "id"
        LIMIT 1
      )
      AND "quantityOnHand" - "quantityReserved" >= ${input.quantity}`;

  if (updated === 0) await throwInsufficient(tx, input);
}

/** Give back a reservation (order or transfer cancelled). Never goes below zero. */
export async function releaseStock(tx: StockTx, input: StockTarget) {
  if (input.quantity <= 0) return;

  await tx.$executeRaw`
    UPDATE "stock_levels"
    SET "quantityReserved" = GREATEST(0, "quantityReserved" - ${input.quantity}),
        "updatedAt" = NOW()
    WHERE "id" = (
        SELECT "id" FROM "stock_levels"
        WHERE "productVariantId" = ${input.productVariantId}
          AND "locationId" = ${input.locationId}
          AND "batchId" IS NULL
        ORDER BY "id"
        LIMIT 1
      )`;
}
