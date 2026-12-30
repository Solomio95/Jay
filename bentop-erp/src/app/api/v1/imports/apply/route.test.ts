import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ensureDefaultCommissionTier } from "./route";

function fakeTx(existingTiers: number) {
  const created: Array<Record<string, unknown>> = [];
  const tx = {
    consignmentCommissionTier: {
      count: async () => existingTiers,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return data;
      },
    },
  };
  return { tx: tx as never, created };
}

describe("partner import commission tier", () => {
  it("gives a partner with no tiers one all-prices tier at the file's rate", async () => {
    const { tx, created } = fakeTx(0);
    assert.equal(await ensureDefaultCommissionTier(tx, "p1", 25), true);
    assert.equal(created.length, 1);
    const t = created[0];
    assert.equal(t.partnerId, "p1");
    assert.equal(t.name, "Standard");
    assert.equal(String(t.minPrice), "0");
    assert.equal(t.maxPrice, null);
    assert.equal(String(t.commissionRate), "25");
  });

  it("leaves a partner's existing tiers alone", async () => {
    const { tx, created } = fakeTx(3);
    assert.equal(await ensureDefaultCommissionTier(tx, "p1", 25), false);
    assert.equal(created.length, 0);
  });
});
