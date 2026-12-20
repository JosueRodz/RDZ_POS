import type { RefundReasonCode, ReversalRecord, SaleRecord } from "@/lib/types";

export const REFUND_REASON_CODES: RefundReasonCode[] = [
  "wrong_order",
  "quality",
  "duplicate_charge",
  "complaint",
  "other",
];

export function isRefundReasonCode(value: string | undefined | null): value is RefundReasonCode {
  return !!value && (REFUND_REASON_CODES as string[]).includes(value);
}

export function refundedCentsForSale(saleId: string, reversals: ReversalRecord[]): number {
  return reversals
    .filter((r) => r.type === "refund" && r.saleId === saleId)
    .reduce((sum, r) => sum + r.amountCents, 0);
}

export function remainingRefundableCents(sale: SaleRecord, reversals: ReversalRecord[]): number {
  return Math.max(0, sale.totalCents - refundedCentsForSale(sale.id, reversals));
}

export interface RefundBreakdown {
  subtotalCents: number;
  taxCents: number;
  tipCents: number;
}

/** Pro-rata breakdown mirroring the Rust server computation. */
export function refundBreakdown(sale: SaleRecord, amountCents: number): RefundBreakdown {
  const saleTax = sale.taxes.reduce((s, t) => s + t.amountCents, 0);
  if (sale.totalCents <= 0 || amountCents <= 0) return { subtotalCents: Math.max(0, amountCents), taxCents: 0, tipCents: 0 };
  const taxShare = Math.min(
    amountCents,
    Math.max(0, Math.round((amountCents * saleTax) / sale.totalCents)),
  );
  const tipShare = Math.min(
    amountCents - taxShare,
    Math.max(0, Math.round((amountCents * sale.tipCents) / sale.totalCents)),
  );
  return {
    subtotalCents: Math.max(0, amountCents - taxShare - tipShare),
    taxCents: taxShare,
    tipCents: tipShare,
  };
}
