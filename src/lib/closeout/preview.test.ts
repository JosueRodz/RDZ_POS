import { describe, expect, it } from "vitest";
import type { PaymentType, ReversalRecord, SaleRecord } from "@/lib/types";
import {
  buildDailyInvoiceDraft,
  computePreview,
  dayBounds,
  isWithinDay,
  todayBusinessDate,
} from "./preview";

const DAY = "2026-11-05";
// Build timestamps in local time so the tests are timezone-agnostic:
// the day is defined by the terminal's local calendar.
const LOCAL_NOON = new Date(2026, 10, 5, 12, 0, 0).toISOString();
const LOCAL_EVENING = new Date(2026, 10, 5, 18, 0, 0).toISOString();

function sale(
  id: string,
  paymentType: PaymentType,
  subtotalCents: number,
  taxCents: number,
  tipCents: number,
  createdAt = LOCAL_NOON,
): SaleRecord {
  return {
    id,
    companyId: "comp",
    userId: "user",
    staffId: "staff",
    terminalId: "term",
    locationId: "loc",
    items: [],
    subtotalCents,
    taxes: taxCents
      ? [{ name: "IVU Estatal", percentage: 10, amountCents: taxCents }]
      : [],
    tipCents,
    totalCents: subtotalCents + taxCents + tipCents,
    paymentType,
    createdAt,
  };
}

function reversal(
  id: string,
  type: "void" | "refund" | "payout",
  amountCents: number,
  saleId?: string,
  createdAt = LOCAL_EVENING,
): ReversalRecord {
  return {
    id,
    saleId,
    type,
    reason: "test",
    amountCents,
    companyId: "comp",
    userId: "user",
    staffId: "staff",
    terminalId: "term",
    locationId: "loc",
    createdAt,
  };
}

describe("dayBounds", () => {
  it("rejects malformed dates", () => {
    expect(() => dayBounds("2026-11-5")).toThrow();
  });

  it("covers the full local day", () => {
    const bounds = dayBounds(DAY);
    expect(isWithinDay(bounds.start.toISOString(), bounds)).toBe(true);
    expect(isWithinDay(new Date(bounds.end.getTime() - 1).toISOString(), bounds)).toBe(true);
    expect(isWithinDay(bounds.end.toISOString(), bounds)).toBe(false);
    expect(todayBusinessDate(new Date(2026, 10, 5))).toBe(DAY);
  });
});

describe("computePreview", () => {
  it("computes expected cash from float, cash sales, and cash deductions", () => {
    const preview = computePreview({
      businessDate: DAY,
      sales: [
        sale("s1", "cash", 10000, 1000, 500),
        sale("s2", "card", 20000, 2000, 0),
      ],
      reversals: [reversal("r1", "payout", 2000)],
      floatCents: 5000,
      countedCents: 14500,
      thresholdCents: 100,
    });
    // cash sales gross = 10000 + 1000 + 500 = 11500; payout -2000; float 5000
    expect(preview.totalsByPayment.cash).toBe(11500);
    expect(preview.totalsByPayment.card).toBe(22000);
    expect(preview.expectedCashCents).toBe(5000 + 11500 - 2000);
    expect(preview.varianceCents).toBe(0);
    expect(preview.needsReason).toBe(false);
    expect(preview.salesCount).toBe(2);
  });

  it("attributes refunds to the linked sale's payment method", () => {
    const preview = computePreview({
      businessDate: DAY,
      sales: [sale("s1", "card", 10000, 1000, 0)],
      reversals: [reversal("r1", "refund", 11000, "s1")],
      floatCents: 0,
      countedCents: 0,
      thresholdCents: 100,
    });
    expect(preview.deductionsByPayment.card).toBe(11000);
    expect(preview.deductionsByPayment.cash).toBe(0);
    expect(preview.expectedCashCents).toBe(0);
  });

  it("treats refunds of unknown sales as cash (conservative)", () => {
    const preview = computePreview({
      businessDate: DAY,
      sales: [],
      reversals: [reversal("r1", "refund", 5000, "sale-from-yesterday")],
      floatCents: 10000,
      countedCents: null,
      thresholdCents: 100,
    });
    expect(preview.deductionsByPayment.cash).toBe(5000);
    expect(preview.expectedCashCents).toBe(5000);
  });

  it("ignores tab voids for cash math but counts them", () => {
    const preview = computePreview({
      businessDate: DAY,
      sales: [sale("s1", "cash", 1000, 0, 0)],
      reversals: [reversal("r1", "void", 9000)],
      floatCents: 0,
      countedCents: 1000,
      thresholdCents: 100,
    });
    expect(preview.reversalCount).toBe(1);
    expect(preview.deductionsByPayment.cash).toBe(0);
    expect(preview.expectedCashCents).toBe(1000);
    expect(preview.varianceCents).toBe(0);
  });

  it("requires a reason only beyond the threshold", () => {
    const base = {
      businessDate: DAY,
      sales: [sale("s1", "cash", 10000, 0, 0)],
      reversals: [],
      floatCents: 0,
      thresholdCents: 100,
    };
    expect(
      computePreview({ ...base, countedCents: 10100 }).needsReason,
    ).toBe(false);
    expect(computePreview({ ...base, countedCents: 10101 }).needsReason).toBe(true);
    expect(computePreview({ ...base, countedCents: 9899 }).needsReason).toBe(true);
    expect(computePreview({ ...base, countedCents: null }).needsReason).toBe(false);
  });

  it("excludes sales outside the day", () => {
    const preview = computePreview({
      businessDate: DAY,
      sales: [
        sale("s1", "cash", 1000, 0, 0),
        sale("s2", "cash", 9000, 0, 0, new Date(dayBounds(DAY).end.getTime() + 3600_000).toISOString()),
      ],
      reversals: [],
      floatCents: 0,
      countedCents: null,
      thresholdCents: 100,
    });
    expect(preview.salesCount).toBe(1);
    expect(preview.expectedCashCents).toBe(1000);
  });
});

describe("buildDailyInvoiceDraft", () => {
  const stamps = {
    invoiceId: "INV20261105-TERM-0001",
    invoiceNumber: "INV20261105-TERM-0001",
    closeoutId: "clo-1",
    businessDate: DAY,
    companyId: "comp",
    userId: "user",
    terminalId: "term",
    locationId: "loc",
    locationName: "Main St",
    staffId: "staff",
    createdAt: `${DAY}T20:00:00.000Z`,
    paidAt: `${DAY}T20:00:00.000Z`,
  };

  it("aggregates one item per payment method and excludes tips from total", () => {
    const draft = buildDailyInvoiceDraft(
      [
        sale("s1", "cash", 10000, 1000, 500),
        sale("s2", "cash", 5000, 500, 0),
        sale("s3", "card", 20000, 2000, 0),
      ],
      stamps,
    );
    expect(draft.saleIds).toEqual(["s1", "s2", "s3"]);
    expect(draft.items).toHaveLength(2);
    expect(draft.items[0].description).toBe("Cash sales (2 transactions)");
    expect(draft.items[0].unitPrice).toBe(150); // 10000 + 5000 cents, no tax/tip
    expect(draft.clientId).toBeNull();
    expect(draft.clientName).toBeNull();
    expect(draft.locationName).toBe("Main St");
    expect(draft.source).toBe("pos");
    expect(draft.issueDate).toBe(DAY);
    expect(draft.dueDate).toBe(DAY);
    expect(draft.subtotal).toBe(350);
    expect(draft.taxAmount).toBe(35);
    expect(draft.tip).toBe(5);
    expect(draft.totalAmount).toBe(385);
    expect(draft.status).toBe("paid");
    expect(draft.type).toBe("daily-summary");
  });

  it("merges tax components across sales", () => {
    const draft = buildDailyInvoiceDraft(
      [sale("s1", "cash", 1000, 100, 0), sale("s2", "cash", 2000, 200, 0)],
      stamps,
    );
    expect(draft.taxes).toHaveLength(1);
    expect(draft.taxes[0].amount).toBe(3);
  });

  it("produces no items for an empty day", () => {
    const draft = buildDailyInvoiceDraft([], stamps);
    expect(draft.items).toEqual([]);
    expect(draft.totalAmount).toBe(0);
  });
});
