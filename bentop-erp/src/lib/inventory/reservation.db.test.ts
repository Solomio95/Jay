// Concurrency tests for stock reservation against a real PostgreSQL database.
// Skipped unless TEST_DATABASE_URL points at a disposable database with the
// Prisma schema pushed, e.g.:
//   TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5433/erp_test npm run test:unit
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import {
  consumeAvailableStock,
  releaseStock,
  reserveStock,
} from "./reservation";

const url = process.env.TEST_DATABASE_URL;

describe("stock reservation (database)", { skip: !url && "TEST_DATABASE_URL not set" }, () => {
  const prisma = new PrismaClient({ datasourceUrl: url });
  const suffix = Date.now().toString(36);
  let variantId = "";
  let locationId = "";

  before(async () => {
    const category = await prisma.category.create({
      data: { name: `Test ${suffix}`, slug: `test-${suffix}` },
    });
    const product = await prisma.product.create({
      data: {
        name: `Test slack ${suffix}`,
        slug: `test-slack-${suffix}`,
        skuPrefix: `T${suffix}`,
        categoryId: category.id,
        baseCostMyr: 10,
      },
    });
    const variant = await prisma.productVariant.create({
      data: { productId: product.id, sku: `T${suffix}-01-32`, size: "32", color: "Navy" },
    });
    const location = await prisma.location.create({
      data: { name: `Test store ${suffix}`, type: "WAREHOUSE" },
    });
    variantId = variant.id;
    locationId = location.id;
  });

  beforeEach(async () => {
    await prisma.stockLevel.deleteMany({ where: { productVariantId: variantId } });
    await prisma.stockLevel.create({
      data: { productVariantId: variantId, locationId, batchId: null, quantityOnHand: 5 },
    });
  });

  after(async () => {
    await prisma.$disconnect();
  });

  const aggregate = () =>
    prisma.stockLevel.findFirstOrThrow({
      where: { productVariantId: variantId, locationId, batchId: null },
    });

  const attempt = (fn: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<unknown>) =>
    prisma.$transaction(fn).then(
      () => "ok" as const,
      (error: Error) => {
        assert.match(error.message, /^INSUFFICIENT_STOCK:/);
        return "rejected" as const;
      },
    );

  it("two simultaneous requests for the last 5 units: exactly one wins", async () => {
    const results = await Promise.all(
      [1, 2].map(() =>
        attempt((tx) =>
          reserveStock(tx, { productVariantId: variantId, locationId, quantity: 5, itemLabel: "T-01-32" }),
        ),
      ),
    );

    assert.deepEqual([...results].sort(), ["ok", "rejected"]);
    const row = await aggregate();
    assert.equal(row.quantityReserved, 5);
    assert.equal(row.quantityOnHand, 5);
  });

  it("ten simultaneous 1-unit requests against 5 units: exactly five win", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        attempt((tx) =>
          reserveStock(tx, { productVariantId: variantId, locationId, quantity: 1, itemLabel: "T-01-32" }),
        ),
      ),
    );

    assert.equal(results.filter((r) => r === "ok").length, 5);
    assert.equal((await aggregate()).quantityReserved, 5);
  });

  it("direct sales cannot take stock that is already reserved", async () => {
    await prisma.$transaction((tx) =>
      reserveStock(tx, { productVariantId: variantId, locationId, quantity: 3, itemLabel: "T-01-32" }),
    );

    const tooMuch = await attempt((tx) =>
      consumeAvailableStock(tx, { productVariantId: variantId, locationId, quantity: 3, itemLabel: "T-01-32" }),
    );
    assert.equal(tooMuch, "rejected");

    const fits = await attempt((tx) =>
      consumeAvailableStock(tx, { productVariantId: variantId, locationId, quantity: 2, itemLabel: "T-01-32" }),
    );
    assert.equal(fits, "ok");

    const row = await aggregate();
    assert.equal(row.quantityOnHand, 3);
    assert.equal(row.quantityReserved, 3);
  });

  it("a failed transaction leaves no reservation behind", async () => {
    const result = await attempt(async (tx) => {
      await reserveStock(tx, { productVariantId: variantId, locationId, quantity: 4, itemLabel: "line 1" });
      await reserveStock(tx, { productVariantId: variantId, locationId, quantity: 4, itemLabel: "line 2" });
    });

    assert.equal(result, "rejected");
    assert.equal((await aggregate()).quantityReserved, 0);
  });

  it("releasing never drives the reserved count below zero", async () => {
    await prisma.$transaction((tx) =>
      reserveStock(tx, { productVariantId: variantId, locationId, quantity: 2, itemLabel: "T-01-32" }),
    );
    await prisma.$transaction((tx) =>
      releaseStock(tx, { productVariantId: variantId, locationId, quantity: 5 }),
    );

    assert.equal((await aggregate()).quantityReserved, 0);
  });

  it("rejects when the location has no stock row at all", async () => {
    await prisma.stockLevel.deleteMany({ where: { productVariantId: variantId } });

    const result = await attempt((tx) =>
      reserveStock(tx, { productVariantId: variantId, locationId, quantity: 1, itemLabel: "T-01-32" }),
    );
    assert.equal(result, "rejected");
  });
});
