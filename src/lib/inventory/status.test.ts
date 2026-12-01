import { describe, expect, it } from "vitest";
import { INVENTORY_UNITS, type InventoryItem } from "@/lib/types";
import { formatQuantity, stockStatus } from "./status";

function item(quantity: number, minThreshold: number): InventoryItem {
  return {
    id: "inv-1",
    name: "Beans",
    unit: "kg",
    quantity,
    minThreshold,
    active: true,
    unitCostCents: 0,
    parLevel: 0,
    createdAt: 0,
    updatedAt: 0,
  };
}

describe("stockStatus", () => {
  it("treats negative stock as critical", () => {
    expect(stockStatus(item(-0.5, 1))).toBe("critical");
  });

  it("classifies at-or-below threshold as low", () => {
    expect(stockStatus(item(2, 3))).toBe("low");
    expect(stockStatus(item(3, 3))).toBe("low");
    expect(stockStatus(item(0, 0))).toBe("low");
  });

  it("classifies above threshold as stable", () => {
    expect(stockStatus(item(5, 3))).toBe("stable");
  });
});

describe("formatQuantity", () => {
  it("keeps fractional quantities and trims noise", () => {
    expect(formatQuantity(2.5, "en")).toBe("2.5");
    expect(formatQuantity(2.5678, "en")).toBe("2.568");
    expect(formatQuantity(-3, "es")).toBe("-3");
  });
});

describe("units", () => {
  it("exposes the fixed unit list", () => {
    expect([...INVENTORY_UNITS]).toEqual(["pcs", "kg", "g", "L", "mL", "box"]);
  });
});
