import { test } from "node:test";
import assert from "node:assert/strict";
import { importTemplateHeaders, mergeImportErrors, parseYesNo, splitList, validateImportRows } from "./validation";

const counter = (extra: Record<string, string> = {}) => ({
  name: "Billion Alor Setar",
  type: "CONSIGNMENT",
  address: "Alor Setar, Kedah",
  state: "Kedah",
  ...extra,
});

test("the locations template has the new counter columns", () => {
  assert.deepEqual(importTemplateHeaders("locations"), [
    "name",
    "type",
    "address",
    "state",
    "contactPerson",
    "contactPhone",
    "isActive",
    "partnerName",
    "supervisorEmails",
  ]);
});

test("yes/no cells", () => {
  for (const v of ["yes", "Y", "TRUE", "1", "active"]) assert.equal(parseYesNo(v), true, v);
  for (const v of ["no", "n", "false", "0", "Inactive"]) assert.equal(parseYesNo(v), false, v);
  assert.equal(parseYesNo("maybe"), null);
});

test("several emails in one cell", () => {
  assert.deepEqual(splitList(" a@x.com; b@x.com ,c@x.com|"), ["a@x.com", "b@x.com", "c@x.com"]);
  assert.deepEqual(splitList(undefined), []);
});

test("a full counter row is valid; blank optional cells are fine", () => {
  const r = validateImportRows("locations", [
    counter({ isActive: "no", partnerName: "Billion", supervisorEmails: "shanti@bentop.com" }),
    { name: "HQ Warehouse Kedah", type: "WAREHOUSE" },
  ]);
  assert.equal(r.invalidRows, 0, JSON.stringify(r.errors));
});

test("bad counter rows are caught", () => {
  const r = validateImportRows("locations", [
    counter({ isActive: "closed" }),
    { name: "HQ Warehouse Kedah", type: "WAREHOUSE", partnerName: "Billion" },
    counter({ name: "X", supervisorEmails: "not-an-email" }),
    counter(),
  ]);
  const byRow = new Map(r.errors.map((e) => [e.rowNumber, e.messages.join(" ")]));
  assert.match(byRow.get(2) ?? "", /isActive must be yes or no/);
  assert.match(byRow.get(3) ?? "", /Only CONSIGNMENT counters can have a partnerName/);
  assert.match(byRow.get(4) ?? "", /supervisorEmails/);
  assert.match(byRow.get(5) ?? "", /Duplicate location Billion Alor Setar/);
});

test("database checks are merged into the row errors", () => {
  const base = validateImportRows("locations", [counter(), counter({ name: "Two", isActive: "closed" })]);
  const merged = mergeImportErrors(base, [
    { rowNumber: 2, messages: ["partnerName: no active partner called \"Bilion\""] },
    { rowNumber: 3, messages: ["supervisorEmails: no user"] },
  ]);
  assert.equal(merged.invalidRows, 2);
  assert.equal(merged.validRows, 0);
  assert.equal(merged.errors.find((e) => e.rowNumber === 3)?.messages.length, 2);
});
