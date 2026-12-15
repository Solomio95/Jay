// Checks that each stock row's "reserved" quantity matches what open orders and
// transfers are actually holding, and optionally fixes it.
//
//   node --env-file=.env scripts/reconcile-reserved-stock.mjs            # report only
//   node --env-file=.env scripts/reconcile-reserved-stock.mjs --apply    # fix mismatches
//
// Stock is held by:
//   - sales orders in CONFIRMED status (released when they move to PROCESSING)
//   - stock transfers in REQUESTED, APPROVED or IN_TRANSIT status (held at the source)
// Fixes are written in one transaction with an AuditLog entry per row.
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const apply = process.argv.includes("--apply");
const HOLDING_TRANSFER_STATUSES = ["REQUESTED", "APPROVED", "IN_TRANSIT"];

const key = (variantId, locationId) => `${variantId}|${locationId}`;

async function expectedReservations() {
  const expected = new Map();
  const add = (variantId, locationId, quantity) =>
    expected.set(key(variantId, locationId), (expected.get(key(variantId, locationId)) ?? 0) + quantity);

  const orderItems = await prisma.orderItem.findMany({
    where: { order: { status: "CONFIRMED", locationId: { not: null } } },
    select: { productVariantId: true, quantity: true, order: { select: { locationId: true } } },
  });
  for (const item of orderItems) add(item.productVariantId, item.order.locationId, item.quantity);

  const transferItems = await prisma.stockTransferItem.findMany({
    where: { transfer: { status: { in: HOLDING_TRANSFER_STATUSES } } },
    select: { productVariantId: true, quantity: true, transfer: { select: { fromLocationId: true } } },
  });
  for (const item of transferItems) add(item.productVariantId, item.transfer.fromLocationId, item.quantity);

  return { expected, orderLines: orderItems.length, transferLines: transferItems.length };
}

async function main() {
  const { expected, orderLines, transferLines } = await expectedReservations();

  const rows = await prisma.stockLevel.findMany({
    where: { batchId: null },
    select: {
      id: true,
      productVariantId: true,
      locationId: true,
      quantityOnHand: true,
      quantityReserved: true,
      productVariant: { select: { sku: true } },
      location: { select: { name: true } },
    },
    orderBy: { id: "asc" },
  });

  // Reservations always land on the first aggregate row (lowest id) for a
  // variant + location, so compare against that one and report any duplicates.
  const primary = new Map();
  const duplicates = [];
  for (const row of rows) {
    const k = key(row.productVariantId, row.locationId);
    if (primary.has(k)) duplicates.push(row);
    else primary.set(k, row);
  }

  const mismatches = [];
  for (const [k, row] of primary) {
    const want = expected.get(k) ?? 0;
    if (row.quantityReserved !== want) mismatches.push({ row, want });
  }
  const missingRows = [...expected.entries()].filter(([k, qty]) => qty > 0 && !primary.has(k));

  console.log(`Open holds found: ${orderLines} confirmed-order line(s), ${transferLines} open transfer line(s)`);
  console.log(`Stock rows checked: ${primary.size}\n`);

  if (mismatches.length === 0) {
    console.log("All reserved quantities match open orders and transfers.");
  } else {
    console.log(`${mismatches.length} row(s) with the wrong reserved quantity:`);
    console.table(
      mismatches.map(({ row, want }) => ({
        sku: row.productVariant.sku,
        location: row.location.name,
        onHand: row.quantityOnHand,
        reservedNow: row.quantityReserved,
        shouldBe: want,
        note: want > row.quantityOnHand ? "open orders/transfers need more than is on hand" : "",
      })),
    );
  }

  if (missingRows.length > 0) {
    console.log(`\n${missingRows.length} open hold(s) at a location with no stock row (cannot be fixed automatically):`);
    for (const [k, qty] of missingRows) console.log(`  variant|location ${k}: ${qty} held`);
  }
  if (duplicates.length > 0) {
    console.log(`\n${duplicates.length} duplicate stock row(s) for the same SKU + location (review manually):`);
    for (const row of duplicates) console.log(`  ${row.productVariant.sku} @ ${row.location.name} (row ${row.id})`);
  }

  if (!apply) {
    if (mismatches.length > 0) console.log("\nReport only. Re-run with --apply to correct the rows above.");
    return;
  }
  if (mismatches.length === 0) return;

  const admin = await prisma.user.findFirst({
    where: { role: "ADMIN", isActive: true },
    orderBy: { createdAt: "asc" },
    select: { id: true, email: true },
  });
  if (!admin) throw new Error("No active ADMIN user to record the fix against in the audit log.");

  await prisma.$transaction(async (tx) => {
    for (const { row, want } of mismatches) {
      await tx.stockLevel.update({ where: { id: row.id }, data: { quantityReserved: want } });
      await tx.auditLog.create({
        data: {
          userId: admin.id,
          action: "RESERVED_STOCK_RECONCILED",
          entityType: "StockLevel",
          entityId: row.id,
          oldValue: { quantityReserved: row.quantityReserved },
          newValue: { quantityReserved: want, sku: row.productVariant.sku, location: row.location.name },
        },
      });
    }
  });
  console.log(`\nFixed ${mismatches.length} row(s). Audit entries recorded under ${admin.email}.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
