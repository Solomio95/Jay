import { test } from "node:test";
import assert from "node:assert/strict";
import { partnerAcceptsCounter, PartnerCounterError, requestedCounterIds, setPartnerCounters } from "./partner-counters";

test("counter ids come from locationIds, or the old single locationId", () => {
  assert.deepEqual(requestedCounterIds({ locationIds: ["a", "b", "a"] }), ["a", "b"]);
  assert.deepEqual(requestedCounterIds({ locationId: "a" }), ["a"]);
  assert.deepEqual(requestedCounterIds({ locationId: null }), []);
  assert.equal(requestedCounterIds({}), undefined, "nothing sent leaves counters as they are");
});

test("a chain partner accepts shipments to any of its counters only", () => {
  assert.ok(partnerAcceptsCounter({ locationIds: ["c1", "c2"] }, "c2"));
  assert.ok(!partnerAcceptsCounter({ locationIds: ["c1", "c2"] }, "c3"));
  assert.ok(partnerAcceptsCounter({ locationIds: [] }, "c3"), "a partner with no counters isn't restricted");
});

function fakeTx(locations: { id: string; name: string; type: string; consignmentPartnerId: string | null; partner?: string }[]) {
  const calls: unknown[] = [];
  return {
    calls,
    tx: {
      location: {
        findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
          locations
            .filter((l) => where.id.in.includes(l.id))
            .map((l) => ({ ...l, consignmentPartner: l.partner ? { name: l.partner } : null })),
        updateMany: async (args: unknown) => {
          calls.push(args);
          return { count: 1 };
        },
      },
    } as never,
  };
}

test("setting counters releases dropped ones and links the new ones", async () => {
  const { tx, calls } = fakeTx([
    { id: "c1", name: "Billion Bangi", type: "CONSIGNMENT", consignmentPartnerId: "p1" },
    { id: "c2", name: "Billion Semenyih", type: "CONSIGNMENT", consignmentPartnerId: null },
  ]);
  assert.deepEqual(await setPartnerCounters(tx, "p1", ["c1", "c2", "c2"]), ["c1", "c2"]);
  assert.deepEqual(calls, [
    { where: { consignmentPartnerId: "p1", id: { notIn: ["c1", "c2"] } }, data: { consignmentPartnerId: null } },
    { where: { id: { in: ["c1", "c2"] } }, data: { consignmentPartnerId: "p1" } },
  ]);
});

test("a counter already with another partner is refused, not moved", async () => {
  const { tx, calls } = fakeTx([
    { id: "c1", name: "Pacific Prai", type: "CONSIGNMENT", consignmentPartnerId: "p2", partner: "Pacific" },
  ]);
  await assert.rejects(setPartnerCounters(tx, "p1", ["c1"]), (e: unknown) => {
    assert.ok(e instanceof PartnerCounterError);
    assert.equal(e.code, "COUNTER_TAKEN");
    assert.match(e.message, /Pacific Prai \(Pacific\)/);
    return true;
  });
  assert.equal(calls.length, 0);
});

test("only consignment counters can belong to a partner", async () => {
  const { tx } = fakeTx([{ id: "w", name: "HQ Warehouse Kedah", type: "WAREHOUSE", consignmentPartnerId: null }]);
  await assert.rejects(setPartnerCounters(tx, "p1", ["w"]), /Only consignment counters/);
});

test("unknown counters are refused", async () => {
  const { tx } = fakeTx([]);
  await assert.rejects(setPartnerCounters(tx, "p1", ["nope"]), /not found/);
});
