import type { CartLine, TaxLine } from "@/lib/types";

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
    lines.filter((l) => l.taxable).map(lineTotalCents),
  );
  return rates
    .map((rate) => ({
      name: rate.name,
      percentage: rate.percentage,
      amountCents: Math.round((taxableCents * rate.percentage) / 100),
    }))
    .filter((t) => t.amountCents > 0);
}

export function saleTotals(
  lines: CartLine[],
  rates: TaxRate[],
  tipCents: number,
): { subtotalCents: number; taxes: TaxLine[]; taxCents: number; totalCents: number } {
  const sub = subtotalCents(lines);
  const taxes = calcTaxes(lines, rates);
  const taxCents = sumCents(taxes.map((t) => t.amountCents));
  return {
    subtotalCents: sub,
    taxes,
    taxCents,
    totalCents: sub + taxCents + tipCents,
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
