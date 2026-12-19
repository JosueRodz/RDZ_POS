import { describe, expect, it } from "vitest";
import type { CartLine } from "@/lib/types";
import {
  DEFAULT_IVU_RATES,
  calcTaxes,
  centsToDecimal,
  lineTotalCents,
  saleTotals,
  subtotalCents,
  sumCents,
} from "./index";

function line(partial: Partial<CartLine> & { unitPriceCents: number }): CartLine {
  return {
    id: "l1",
    catalogItemId: "c1",
    name: "Test item",
    quantity: 1,
    taxable: true,
    modifiers: [],
    ...partial,
  };
}

describe("money", () => {
  it("sums cents without float drift", () => {
    expect(sumCents([1099, 1, 2])).toBe(1102);
  });

  it("computes line totals with modifiers and quantity", () => {
    const l = line({
      unitPriceCents: 1000,
      quantity: 2,
      modifiers: [{ id: "m1", name: "Extra cheese", priceCents: 150 }],
    });
    expect(lineTotalCents(l)).toBe(2300);
  });

  it("computes subtotal across lines", () => {
    expect(
      subtotalCents([
        line({ unitPriceCents: 500, quantity: 2 }),
        line({ id: "l2", unitPriceCents: 325, quantity: 1 }),
      ]),
    ).toBe(1325);
  });

  it("applies IVU only to taxable lines, rounded per rate", () => {
    const taxes = calcTaxes(
      [
        line({ unitPriceCents: 1000, taxable: true }),
        line({ id: "l2", unitPriceCents: 500, taxable: false }),
      ],
      DEFAULT_IVU_RATES,
    );
    expect(taxes).toEqual([
      { name: "IVU Estatal", percentage: 10.5, amountCents: 105 },
      { name: "IVU Municipal", percentage: 1, amountCents: 10 },
    ]);
  });

  it("drops zero-amount tax lines", () => {
    expect(calcTaxes([], DEFAULT_IVU_RATES)).toEqual([]);
  });

  it("computes sale totals: subtotal + tax + tip", () => {
    const t = saleTotals(
      [line({ unitPriceCents: 2000, quantity: 1 })],
      DEFAULT_IVU_RATES,
      300,
    );
    expect(t.subtotalCents).toBe(2000);
    expect(t.taxCents).toBe(230);
    expect(t.totalCents).toBe(2530);
  });

  it("rounds half-up per tax rate", () => {
    const taxes = calcTaxes(
      [line({ unitPriceCents: 1050 })],
      [{ name: "IVU Estatal", percentage: 10.5 }],
    );
    expect(taxes[0].amountCents).toBe(110);
  });

  it("converts cents to decimal", () => {
    expect(centsToDecimal(2530)).toBe(25.3);
  });

  it("line percent discount is pre-tax and capped at 50%", () => {
    const lines = [
      line({
        unitPriceCents: 1000,
        discount: { kind: "percent", percent: 80, amountCents: 0, reasonText: "remake", appliedBy: "mgr1" },
      }),
    ];
    const t = saleTotals(lines, DEFAULT_IVU_RATES, 0);
    expect(t.grossSubtotalCents).toBe(1000);
    expect(t.lineDiscountCents).toBe(500);
    expect(t.subtotalCents).toBe(500);
    expect(t.taxCents).toBe(58); // 500 * 11.5% = 57.5 -> 53 + 5
  });

  it("line fixed discount is capped at 50% of the line", () => {
    const lines = [
      line({
        unitPriceCents: 1000,
        discount: { kind: "fixed", fixedCents: 900, amountCents: 0, reasonText: "coupon", appliedBy: "mgr1" },
      }),
    ];
    expect(saleTotals(lines, DEFAULT_IVU_RATES, 0).lineDiscountCents).toBe(500);
  });

  it("order percent discount allocates tax proportionally across taxable share", () => {
    const lines = [
      line({ unitPriceCents: 1000, taxable: true }),
      line({ id: "l2", unitPriceCents: 1000, taxable: false }),
    ];
    const t = saleTotals(lines, DEFAULT_IVU_RATES, 0, {
      kind: "percent",
      percent: 10,
      amountCents: 0,
      source: "promo",
      code: "VERANO10",
      appliedBy: "cash1",
    });
    expect(t.grossSubtotalCents).toBe(2000);
    expect(t.orderDiscountCents).toBe(200);
    expect(t.subtotalCents).toBe(1800);
    // taxable base = 1000 * 1800/2000 = 900 -> tax 95 + 9 = 104
    expect(t.taxCents).toBe(104);
    expect(t.totalCents).toBe(1904);
  });

  it("order and line discounts are mutually exclusive (line wins)", () => {
    const lines = [
      line({
        unitPriceCents: 1000,
        discount: { kind: "percent", percent: 10, amountCents: 0, reasonText: "x", appliedBy: "mgr1" },
      }),
    ];
    const t = saleTotals(lines, DEFAULT_IVU_RATES, 0, {
      kind: "percent",
      percent: 50,
      amountCents: 0,
      source: "manual",
      code: "comp",
      appliedBy: "mgr1",
    });
    expect(t.orderDiscountCents).toBe(0);
    expect(t.discountCents).toBe(100);
  });
});
