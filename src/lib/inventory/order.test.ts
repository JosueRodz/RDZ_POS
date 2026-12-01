import { describe, expect, it } from "vitest";
import { belowParCount, buildOrderList } from "./order";
import type { InventoryItem } from "@/lib/types";

function item(over: Partial<InventoryItem>): InventoryItem {
  return {
    id: "x",
    name: "X",
    unit: "kg",
    quantity: 0,
    minThreshold: 0,
    active: true,
    unitCostCents: 0,
    parLevel: 0,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  };
}

describe("buildOrderList", () => {
  it("lists active below-par items grouped by supplier, nulls last", () => {
    const groups = buildOrderList([
      item({ id: "a", name: "Beans", quantity: 2, parLevel: 10, supplier: "Sysco" }),
      item({ id: "b", name: "Milk", quantity: 1, parLevel: 8, supplier: null }),
      item({ id: "c", name: "Rice", quantity: 30, parLevel: 10, supplier: "Sysco" }),
      item({ id: "d", name: "Old", quantity: 0, parLevel: 5, active: false }),
      item({ id: "e", name: "NoPar", quantity: 0, parLevel: 0, supplier: "Sysco" }),
    ]);
    expect(groups.map((g) => g.supplier)).toEqual(["Sysco", null]);
    expect(groups[0].lines.map((l) => l.itemId)).toEqual(["a"]);
    expect(groups[0].lines[0].suggested).toBe(8);
    expect(groups[1].lines[0].itemId).toBe("b");
  });

  it("clamps fractional suggestions to 2dp", () => {
    const groups = buildOrderList([
      item({ id: "a", name: "Oil", unit: "L", quantity: 1.05, parLevel: 2 }),
    ]);
    expect(groups[0].lines[0].suggested).toBe(0.95);
  });

  it("counts below-par actives", () => {
    expect(
      belowParCount([
        item({ quantity: 1, parLevel: 5 }),
        item({ quantity: 9, parLevel: 5 }),
        item({ quantity: 0, parLevel: 5, active: false }),
      ]),
    ).toBe(1);
  });
});
