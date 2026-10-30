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
});
