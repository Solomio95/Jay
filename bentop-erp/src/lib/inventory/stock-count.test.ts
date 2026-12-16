import { test } from "node:test";
import assert from "node:assert/strict";
import { generateCountNumber, planCountAdjustment, StockCountError, validateCountEntries } from "./stock-count";
import { PROMOTER_HOME, promoterMayCallApi, promoterMayOpen } from "../promoter/paths";

test("count numbers use the Malaysian date", () => {
  // 20:00 UTC on 15 Dec is 04:00 on 16 Dec in Kuala Lumpur.
  const n = generateCountNumber(new Date("2026-12-15T20:00:00Z"));
  assert.match(n, /^SC-20261216-[0-9A-F]{4}$/);
});

test("approving applies the difference found at submit time", () => {
  // Counted 8, system said 10 → 2 short.
  assert.deepEqual(planCountAdjustment({ countedQuantity: 8, systemQuantity: 10 }, 10), { difference: -2, from: 10, to: 8, applied: -2 });
  // One sold after the count was sent: stock now 9, correction still -2, not an overwrite to 8.
  assert.deepEqual(planCountAdjustment({ countedQuantity: 8, systemQuantity: 10 }, 9), { difference: -2, from: 9, to: 7, applied: -2 });
  // Found extra.
  assert.deepEqual(planCountAdjustment({ countedQuantity: 5, systemQuantity: 3 }, 3), { difference: 2, from: 3, to: 5, applied: 2 });
  // Matching count changes nothing.
  assert.equal(planCountAdjustment({ countedQuantity: 4, systemQuantity: 4 }, 2).applied, 0);
});

test("approving never takes stock below zero", () => {
  assert.deepEqual(planCountAdjustment({ countedQuantity: 0, systemQuantity: 5 }, 3), { difference: -5, from: 3, to: 0, applied: -3 });
});

const code = (fn: () => void) => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof StockCountError);
    return e.code;
  }
  return "OK";
};

test("a count must cover every listed item", () => {
  assert.equal(code(() => validateCountEntries(["a", "b"], [{ productVariantId: "a", countedQuantity: 1 }])), "COUNT_INCOMPLETE");
  assert.equal(
    code(() => validateCountEntries(["a"], [{ productVariantId: "a", countedQuantity: 0 }, { productVariantId: "x", countedQuantity: 2 }])),
    "OK",
    "extra items found at the counter are allowed"
  );
});

test("count entries must be whole numbers, once each", () => {
  const one = (q: number) => code(() => validateCountEntries(["a"], [{ productVariantId: "a", countedQuantity: q }]));
  assert.equal(one(-1), "INVALID_QUANTITY");
  assert.equal(one(1.5), "INVALID_QUANTITY");
  assert.equal(one(100_001), "INVALID_QUANTITY");
  assert.equal(one(0), "OK");
  assert.equal(
    code(() => validateCountEntries(["a"], [{ productVariantId: "a", countedQuantity: 1 }, { productVariantId: "a", countedQuantity: 2 }])),
    "DUPLICATE_ITEM"
  );
});

test("promoters may open only their own pages", () => {
  for (const p of [PROMOTER_HOME, "/promoter/count", "/promoter/stock", "/profile", "/oauth/authorize"]) assert.ok(promoterMayOpen(p), p);
  for (const p of ["/", "/inventory", "/inventory/stock-counts", "/sales/orders", "/settings/users", "/consignment", "/promoter/reports", "/promoterx", "/profiles"]) {
    assert.ok(!promoterMayOpen(p), p);
  }
});

test("promoters may call only the data their own pages use", () => {
  for (const [p, m] of [["/api/v1/promoter/stock", "GET"], ["/api/v1/promoter/stock-count/x/submit", "POST"], ["/api/v1/profile", "PATCH"], ["/api/v1/assistant/chat", "POST"], ["/api/v1/transfers", "GET"]]) {
    assert.ok(promoterMayCallApi(p, m), `${m} ${p}`);
  }
  for (const [p, m] of [["/api/v1/orders", "GET"], ["/api/v1/customers", "GET"], ["/api/v1/suppliers", "GET"], ["/api/v1/stock-movements", "GET"], ["/api/v1/purchase-orders", "GET"], ["/api/v1/transfers", "POST"], ["/api/v1/transfers/abc", "GET"], ["/api/v1/stock-counts", "GET"], ["/api/v1/stock-counts/open", "GET"], ["/api/v1/stock-counts/lookup", "GET"], ["/api/v1/stock-counts/abc/submit", "POST"], ["/api/v1/promoterx", "GET"]]) {
    assert.ok(!promoterMayCallApi(p, m), `${m} ${p}`);
  }
});

test("promoters cannot open the office count page", () => {
  assert.ok(!promoterMayOpen("/inventory/count"));
});
