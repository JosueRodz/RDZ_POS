import { describe, expect, it } from "vitest";
import { isRefundReasonCode, refundBreakdown, remainingRefundableCents } from "./refunds";
import type { ReversalRecord, SaleRecord } from "@/lib/types";

const sale: SaleRecord = {
  id: "s1",
  companyId: "c1",
  userId: "u1",
  staffId: "st1",
  terminalId: "t1",
  locationId: "l1",
  items: [],
  subtotalCents: 2000,
  taxes: [{ name: "IVU", percentage: 11.5, amountCents: 230 }],
  tipCents: 300,
  totalCents: 2530,
  paymentType: "cash",
  createdAt: "2026-10-30T12:00:00.000Z",
};

function refund(id: string, amountCents: number): ReversalRecord {
  return {
    id,
    saleId: "s1",
    type: "refund",
    reason: "quality",
    amountCents,
    companyId: "c1",
    userId: "u1",
    staffId: "st1",
    terminalId: "t1",
    locationId: "l1",
    createdAt: "2026-10-31T10:00:00.000Z",
  };
}

describe("refunds", () => {
  it("breaks down pro-rata across subtotal/tax/tip", () => {
    expect(refundBreakdown(sale, 1265)).toEqual({ subtotalCents: 1000, taxCents: 115, tipCents: 150 });
    expect(refundBreakdown(sale, 2530)).toEqual({ subtotalCents: 2000, taxCents: 230, tipCents: 300 });
  });

  it("tracks remaining refundable cumulatively", () => {
    expect(remainingRefundableCents(sale, [])).toBe(2530);
    expect(remainingRefundableCents(sale, [refund("r1", 1000)])).toBe(1530);
    expect(remainingRefundableCents(sale, [refund("r1", 2530), refund("r2", 500)])).toBe(0);
  });

  it("recognizes reason codes", () => {
    expect(isRefundReasonCode("wrong_order")).toBe(true);
    expect(isRefundReasonCode("other")).toBe(true);
    expect(isRefundReasonCode("bogus")).toBe(false);
    expect(isRefundReasonCode(undefined)).toBe(false);
  });
});
