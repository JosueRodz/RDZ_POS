import { describe, expect, it } from "vitest";
import { receiveLineToStock } from "./receiving";
import type { InventoryItem } from "@/lib/types";

function item(over: Partial<InventoryItem>): Pick<InventoryItem, "unit" | "purchaseUnit" | "purchaseToStock"> {
  return { unit: "kg", purchaseUnit: null, purchaseToStock: null, ...over };
}

describe("receiveLineToStock", () => {
  it("converts purchase units with the item factor", () => {
    const out = receiveLineToStock(
      item({ purchaseUnit: "case", purchaseToStock: 24 }),
      { purchaseQty: 2, invoiceCostCents: 4800 },
    );
    expect(out).toEqual({ stockQty: 48, displayUnit: "case", unitCostCents: 200 });
  });

  it("passes stock units straight through without a purchase unit", () => {
    const out = receiveLineToStock(item({}), { purchaseQty: 4.5, invoiceCostCents: 1250 });
    expect(out).toEqual({ stockQty: 4.5, displayUnit: "kg", unitCostCents: 1250 });
  });

  it("rejects bad input and missing conversions", () => {
    expect(() => receiveLineToStock(item({}), { purchaseQty: 0, invoiceCostCents: 1 })).toThrow();
    expect(() => receiveLineToStock(item({}), { purchaseQty: 1, invoiceCostCents: -5 })).toThrow();
    expect(() =>
      receiveLineToStock(item({ purchaseUnit: "box", purchaseToStock: null }), {
        purchaseQty: 1,
        invoiceCostCents: 100,
      }),
    ).toThrow();
  });
});
