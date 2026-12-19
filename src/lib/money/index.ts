import type { CartLine, LineDiscount, OrderDiscount, TaxLine } from "@/lib/types";

export const MAX_DISCOUNT_PERCENT = 50;

/** Discount amount for a base, capped at 50% of it. Percent is clamped to [0,50]. */
export function discountAmountCents(
  baseCents: number,
  discount: Pick<LineDiscount, "kind" | "percent" | "fixedCents"> | null | undefined,
): number {
  if (!discount || baseCents <= 0) return 0;
  const cap = Math.floor(baseCents * (MAX_DISCOUNT_PERCENT / 100));
  let amount = 0;
  if (discount.kind === "percent") {
    const pct = Math.min(Math.max(discount.percent ?? 0, 0), MAX_DISCOUNT_PERCENT);
    amount = Math.round((baseCents * pct) / 100);
  } else {
    amount = Math.max(0, Math.round(discount.fixedCents ?? 0));
  }
  return Math.min(amount, cap);
}

export function lineDiscountCents(line: CartLine): number {
  return discountAmountCents(lineTotalCents(line), line.discount);
}

export function lineNetCents(line: CartLine): number {
  return lineTotalCents(line) - lineDiscountCents(line);
}

export function orderDiscountCentsFor(subtotalGrossCents: number, discount: OrderDiscount | null | undefined): number {
  return discountAmountCents(subtotalGrossCents, discount);
}

/** Total discount cents on a recorded sale (line discounts win over order). */
export function saleDiscountCents(sale: { items: CartLine[]; orderDiscount?: OrderDiscount | null }): number {
  const lineTotal = sumCents(sale.items.map((l) => lineDiscountCents(l)));
  if (lineTotal > 0) return lineTotal;
  return orderDiscountCentsFor(subtotalCents(sale.items), sale.orderDiscount ?? null);
}

/** What the sale total would have been without discounts (incl. tax saved). */
export function saleGrossTotalCents(sale: {
  items: CartLine[];
  orderDiscount?: OrderDiscount | null;
  taxes: TaxLine[];
  totalCents: number;
}): number {
  const discount = saleDiscountCents(sale);
  if (discount <= 0) return sale.totalCents;
  const taxableGross = sumCents(sale.items.filter((l) => l.taxable).map(lineTotalCents));
  const undiscountedTax = sumCents(
    sale.taxes.map((t) => Math.round((taxableGross * t.percentage) / 100)),
  );
  const actualTax = sumCents(sale.taxes.map((t) => t.amountCents));
  return sale.totalCents + discount + Math.max(0, undiscountedTax - actualTax);
}

export interface TaxRate {
  name: string;
  percentage: number;
}

export const DEFAULT_IVU_RATES: TaxRate[] = [
  { name: "IVU Estatal", percentage: 10.5 },
  { name: "IVU Municipal", percentage: 1 },
];

export function sumCents(values: number[]): number {
  return values.reduce((acc, v) => acc + v, 0);
}

export function lineTotalCents(line: CartLine): number {
  const modifiersCents = sumCents(line.modifiers.map((m) => m.priceCents));
  return (line.unitPriceCents + modifiersCents) * line.quantity;
}

export function subtotalCents(lines: CartLine[]): number {
  return sumCents(lines.map(lineTotalCents));
}

export function calcTaxes(lines: CartLine[], rates: TaxRate[]): TaxLine[] {
  const taxableCents = sumCents(
    lines.filter((l) => l.taxable).map(lineNetCents),
  );
  return taxesOnBase(taxableCents, rates);
}

export function taxesOnBase(taxableCents: number, rates: TaxRate[]): TaxLine[] {
  return rates
    .map((rate) => ({
      name: rate.name,
      percentage: rate.percentage,
      amountCents: Math.round((taxableCents * rate.percentage) / 100),
    }))
    .filter((t) => t.amountCents > 0);
}

export interface SaleTotals {
  /** Net subtotal paid before tax/tip (after line + order discounts). */
  subtotalCents: number;
  grossSubtotalCents: number;
  lineDiscountCents: number;
  orderDiscountCents: number;
  discountCents: number;
  taxes: TaxLine[];
  taxCents: number;
  totalCents: number;
}

export function saleTotals(
  lines: CartLine[],
  rates: TaxRate[],
  tipCents: number,
  orderDiscount?: OrderDiscount | null,
): SaleTotals {
  const gross = subtotalCents(lines);
  const lineDiscount = sumCents(lines.map(lineDiscountCents));
  const afterLines = gross - lineDiscount;
  // Order and line discounts are mutually exclusive (enforced in UI);
  // if both somehow present, order discount is ignored when line discounts exist.
  const orderAmt = lineDiscount > 0 ? 0 : orderDiscountCentsFor(gross, orderDiscount);
  const net = afterLines - orderAmt;

  let taxableBase: number;
  if (orderAmt > 0 && gross > 0) {
    const taxableGross = sumCents(lines.filter((l) => l.taxable).map(lineTotalCents));
    taxableBase = Math.round(taxableGross * ((gross - orderAmt) / gross));
  } else {
    taxableBase = sumCents(lines.filter((l) => l.taxable).map(lineNetCents));
  }
  const taxes = taxesOnBase(taxableBase, rates);
  const taxCents = sumCents(taxes.map((t) => t.amountCents));
  return {
    subtotalCents: net,
    grossSubtotalCents: gross,
    lineDiscountCents: lineDiscount,
    orderDiscountCents: orderAmt,
    discountCents: lineDiscount + orderAmt,
    taxes,
    taxCents,
    totalCents: net + taxCents + tipCents,
  };
}

export function centsToDecimal(cents: number): number {
  return Math.round(cents) / 100;
}

export function formatMoney(cents: number, locale: "en" | "es"): string {
  return new Intl.NumberFormat(locale === "es" ? "es-PR" : "en-US", {
    style: "currency",
    currency: "USD",
  }).format(centsToDecimal(cents));
}
