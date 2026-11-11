import { describe, expect, it } from "vitest";
import type { CartLine } from "@/lib/types";
import { DEFAULT_TEMPLATES } from "@/lib/print/templates";
import {
  kitchenTicketText,
  receiptText,
  unfiredLines,
  zReportText,
} from "./tickets";

function line(over: Partial<CartLine>): CartLine {
  return {
    id: "l1",
    catalogItemId: "c1",
    name: "Burger",
    unitPriceCents: 1000,
    quantity: 1,
    taxable: true,
    modifiers: [],
    ...over,
  };
}

describe("unfiredLines", () => {
  it("keeps only lines not yet fired", () => {
    const lines = [line({ id: "a" }), line({ id: "b", fired: true })];
    expect(unfiredLines(lines).map((l) => l.id)).toEqual(["a"]);
  });
});

describe("kitchenTicketText", () => {
  it("renders header, meta, modifiers and uppercased notes (default template)", () => {
    const text = kitchenTicketText(
      {
        tableLabel: "Table 4",
        guestName: "Marta",
        timeLabel: "6:32 PM",
        tabId: "tab-abcdef1234567890",
        cashierName: "Ana",
        lines: [
          line({
            quantity: 2,
            modifiers: [{ id: "m1", name: "Cheese", priceCents: 150 }],
            note: "no onions",
          }),
        ],
      },
      DEFAULT_TEMPLATES.kitchen,
    );
    const out = text.split("\n");
    expect(out[0]).toBe("== Table 4 ==");
    expect(out[1]).toBe("Marta · 6:32 PM");
    expect(out[2]).toBe("#tab-abcdef12");
    // cashier off by default, prices off by default
    expect(text).not.toContain("by Ana");
    expect(out[3]).toBe("2x Burger");
    expect(out[4]).toBe("   + Cheese");
    expect(out[5]).toBe("   !! NO ONIONS");
  });

  it("honours template toggles (prices + cashier on, tab id off)", () => {
    const template = {
      ...DEFAULT_TEMPLATES.kitchen,
      fields: {
        ...DEFAULT_TEMPLATES.kitchen.fields,
        prices: true,
        cashier: true,
        tabId: false,
      },
    };
    const text = kitchenTicketText(
      {
        tableLabel: "Table 2",
        guestName: null,
        timeLabel: "",
        tabId: "tab-z",
        cashierName: "Bea",
        lines: [line({ name: "Coffee", unitPriceCents: 250 })],
      },
      template,
    );
    expect(text).toContain("by Bea");
    expect(text).toContain("1x Coffee (2.50)");
    expect(text).not.toContain("#tab-z");
  });
});

describe("receiptText", () => {
  it("renders store, cashier name, totals and tip", () => {
    const text = receiptText(
      {
        storeName: "RDZ Diner",
        dateLabel: "11/6/2026",
        timeLabel: "7:00 PM",
        cashierName: "Ana",
        paymentLabel: "Cash",
        lines: [line({ name: "Coffee", unitPriceCents: 250, quantity: 2 })],
        subtotalCents: 500,
        taxes: [{ name: "IVU", percentage: 10, amountCents: 50 }],
        tipCents: 30,
        totalCents: 580,
      },
      DEFAULT_TEMPLATES.receipt,
    );
    expect(text.split("\n")[0]).toBe("== RDZ Diner ==");
    expect(text).toContain("Cashier: Ana");
    expect(text).toContain("Subtotal");
    expect(text).toContain("5.00");
    expect(text).toContain("Tip");
    expect(text).toContain("TOTAL");
    expect(text).toContain("Paid: Cash");
    expect(text).toContain("Thank you for your visit!");
  });

  it("renders a pre-payment bill with balance due, not 'Paid'", () => {
    const text = receiptText(
      {
        storeName: "RDZ Diner",
        dateLabel: "11/6/2026",
        timeLabel: "7:00 PM",
        cashierName: "Ana",
        paymentLabel: "",
        lines: [line({ name: "Coffee", unitPriceCents: 250 })],
        subtotalCents: 250,
        taxes: [],
        tipCents: 0,
        totalCents: 250,
        paid: false,
      },
      DEFAULT_TEMPLATES.receipt,
    );
    expect(text).toContain("** BILL - NOT PAID **");
    expect(text).toContain("Balance due");
    expect(text).not.toContain("Paid:");
  });
});

describe("zReportText", () => {
  it("renders the full daily summary with cashier name, not id", () => {
    const text = zReportText(
      {
        storeName: "RDZ Diner",
        businessDate: "2026-11-05",
        terminalId: "term-1",
        cashierName: "Ana",
        invoiceId: "INV20261105-0001",
        salesCount: 23,
        reversalCount: 2,
        totalsByPayment: { cash: 12000, card: 30000, ath_movil: 5000 },
        paymentCounts: { cash: 15, card: 8 },
        taxes: [{ name: "IVU", percentage: 10, amountCents: 4700 }],
        tipCents: 1500,
        deductionsByPayment: { cash: 2000, card: 0, ath_movil: 0 },
        expectedCashCents: 10000,
        countedCashCents: 9500,
        varianceCents: -500,
      },
      DEFAULT_TEMPLATES.report,
    );
    expect(text.split("\n")[0]).toBe("== RDZ Diner ==");
    expect(text).toContain("Z-REPORT 2026-11-05 · term-1");
    expect(text).toContain("Cash (15)");
    expect(text).toContain("Variance ...... -5.00");
    expect(text).toContain("Closed by Ana");
    expect(text).toContain("Invoice INV20261105-0001");
    expect(text).not.toContain("staff-9");
  });
});
