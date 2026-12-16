import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildPartnerSelectionState,
  buildProductShipmentSummary,
} from "./consignment-shipment-form-client";

describe("buildProductShipmentSummary", () => {
  it("aggregates shipment quantity and value by product name", () => {
    const summary = buildProductShipmentSummary([
      {
        variant: { productId: "product-1", productName: "Classic Tote" },
        quantity: 2,
        unitPrice: 49.9,
      },
      {
        variant: { productId: "product-1", productName: "Classic Tote" },
        quantity: 3,
        unitPrice: 55,
      },
      {
        variant: { productId: "product-2", productName: "Silk Scarf" },
        quantity: 1,
        unitPrice: 89,
      },
    ]);

    assert.deepEqual(summary, [
      {
        productId: "product-1",
        productName: "Classic Tote",
        quantity: 5,
        value: 264.8,
      },
      {
        productId: "product-2",
        productName: "Silk Scarf",
        quantity: 1,
        value: 89,
      },
    ]);
  });

  it("does not merge different products that share a display name", () => {
    const summary = buildProductShipmentSummary([
      {
        variant: { productId: "product-1", productName: "Classic Tote" },
        quantity: 2,
        unitPrice: 49.9,
      },
      {
        variant: { productId: "product-2", productName: "Classic Tote" },
        quantity: 3,
        unitPrice: 55,
      },
    ]);

    assert.deepEqual(summary, [
      {
        productId: "product-1",
        productName: "Classic Tote",
        quantity: 2,
        value: 99.8,
      },
      {
        productId: "product-2",
        productName: "Classic Tote",
        quantity: 3,
        value: 165,
      },
    ]);
  });
});

describe("buildPartnerSelectionState", () => {
  it("locks to the partner's only counter", () => {
    assert.deepEqual(
      buildPartnerSelectionState({ id: "partner-1", name: "KLCC Pop-up", locationIds: ["consignee-1"] }, "consignee-2"),
      { partnerId: "partner-1", partnerName: "KLCC Pop-up", toLocationId: "consignee-1", isConsigneeLocked: true },
    );
  });

  it("keeps the chosen counter when it belongs to a chain partner", () => {
    assert.deepEqual(
      buildPartnerSelectionState({ id: "p", name: "Billion", locationIds: ["c1", "c2", "c3"] }, "c2"),
      { partnerId: "p", partnerName: "Billion", toLocationId: "c2", isConsigneeLocked: false },
    );
  });

  it("moves to the chain's first counter when the chosen one isn't theirs", () => {
    assert.equal(buildPartnerSelectionState({ id: "p", name: "Billion", locationIds: ["c1", "c2"] }, "other").toLocationId, "c1");
  });

  it("keeps the current consignee editable when partner has no counters", () => {
    assert.deepEqual(
      buildPartnerSelectionState({ id: "partner-1", name: "KLCC Pop-up", locationIds: [] }, "consignee-2"),
      { partnerId: "partner-1", partnerName: "KLCC Pop-up", toLocationId: "consignee-2", isConsigneeLocked: false },
    );
  });
});
