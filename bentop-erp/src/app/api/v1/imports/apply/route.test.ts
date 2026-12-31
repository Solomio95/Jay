import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ensureDefaultCommissionTier } from "./route";

function fakeTx(existingTiers: number) {
  const created: Array<Record<string, unknown>> = [];
  const tx = {
    consignmentCommissionTier: {
      count: async () => existingTiers,
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        created.push(...data);
        return { count: data.length };
      },
    },
  };
  return { tx: tx as never, created };
}

describe("partner import commission tiers", () => {
  it("gives a partner with no tiers 5 tiers: one all-prices tier in use, 4 switched off", async () => {
    const { tx, created } = fakeTx(0);
    assert.equal(await ensureDefaultCommissionTier(tx, "p1", 25), true);
    assert.equal(created.length, 5);
    const [first, ...rest] = created;
    assert.equal(first.partnerId, "p1");
    assert.equal(first.name, "Standard");
    assert.equal(String(first.minPrice), "0");
    assert.equal(first.maxPrice, null);
    assert.equal(String(first.commissionRate), "25");
    assert.equal(first.isAvailable, true);
    assert.deepEqual(rest.map((t) => t.name), ["Tier 2", "Tier 3", "Tier 4", "Tier 5"]);
    assert.ok(rest.every((t) => t.isAvailable === false && t.partnerId === "p1"));
    assert.deepEqual(created.map((t) => t.sortOrder), [1, 2, 3, 4, 5]);
  });

  it("leaves a partner's existing tiers alone", async () => {
    const { tx, created } = fakeTx(3);
    assert.equal(await ensureDefaultCommissionTier(tx, "p1", 25), false);
    assert.equal(created.length, 0);
  });
});
