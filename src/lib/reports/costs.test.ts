import { describe, expect, it } from "vitest";
import { bucketRangeDays, cogsForRange, closingBefore, costInBucket, purchasesBySupplier, topWasted } from "./costs";

describe("cogsForRange", () => {
  it("opening + purchases - closing - waste, floored at zero", () => {
    expect(cogsForRange({ openingCents: 400, purchasesCents: 600, closingCents: 300, wasteCents: 100 })).toBe(600);
    expect(cogsForRange({ openingCents: 0, purchasesCents: 100, closingCents: 500, wasteCents: 0 })).toBe(0);
  });
});

describe("closingBefore", () => {
  it("picks the latest count at or before the timestamp", () => {
    const counts = [
      { periodEnd: "2026-11-01T00:00:00.000Z", closingValueCents: 100 },
      { periodEnd: "2026-12-01T00:00:00.000Z", closingValueCents: 400 },
    ];
    expect(closingBefore(counts, "2026-11-15T00:00:00.000Z")).toBe(100);
    expect(closingBefore(counts, "2027-01-01T00:00:00.000Z")).toBe(400);
    expect(closingBefore(counts, "2026-01-01T00:00:00.000Z")).toBe(0);
  });
});

describe("topWasted / purchasesBySupplier", () => {
  const movements = [
    { kind: "waste", itemId: "a", quantity: 2, unit: "kg", unitCostCents: 100, vendor: null, createdAt: "2026-11-27T10:00:00.000Z" },
    { kind: "waste", itemId: "a", quantity: 1, unit: "kg", unitCostCents: 100, vendor: null, createdAt: "2026-11-27T11:00:00.000Z" },
    { kind: "waste", itemId: "b", quantity: 1, unit: "L", unitCostCents: 500, vendor: null, createdAt: "2026-11-27T12:00:00.000Z" },
    { kind: "add", itemId: "a", quantity: 10, unit: "kg", unitCostCents: 100, vendor: "Sysco", createdAt: "2026-11-27T09:00:00.000Z" },
    { kind: "add", itemId: "b", quantity: 5, unit: "L", unitCostCents: 500, vendor: null, createdAt: "2026-11-27T09:00:00.000Z" },
  ];
  it("ranks wasted items and totals", () => {
    const w = topWasted(movements);
    expect(w.totalCents).toBe(800);
    expect(w.lines[0].itemId).toBe("b");
  });
  it("groups purchases by vendor", () => {
    const p = purchasesBySupplier(movements);
    expect(p.totalCents).toBe(3500);
    expect(p.suppliers[0].vendor).toBe(null);
  });
  it("buckets cost by day", () => {
    const buckets = bucketRangeDays("7d", new Date("2026-11-27T12:00:00"));
    expect(buckets.length).toBe(7);
    const day = buckets[6];
    expect(costInBucket(movements, day.start, day.end)).toBe(4300);
  });
});
