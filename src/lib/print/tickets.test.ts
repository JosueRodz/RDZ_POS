import { describe, expect, it } from "vitest";
import type { CartLine } from "@/lib/types";
import { DEFAULT_TEMPLATES } from "@/lib/print/templates";
import {
  kitchenTicketText,
  mark,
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
    expect(out[0]).toBe("@@CW == Table 4 ==");
    expect(out[1]).toBe("Marta · 6:32 PM");
    expect(out[2]).toBe("#tab-abcdef12");
    // cashier off by default, prices off by default
    expect(text).not.toContain("by Ana");
    expect(out[3]).toBe("@@T 2x Burger");
    expect(out[4]).toBe("  + Cheese");
    expect(out[5]).toBe("@@I !! NO ONIONS");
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
    expect(text.split("\n")[0]).toBe("@@CD == RDZ Diner ==");
    expect(text).toContain("Cashier: Ana");
    expect(text).toContain("Subtotal");
    expect(text).toContain("5.00");
    expect(text).toContain("Tip");
    expect(text).toContain("TOTAL");
    expect(text).toContain("Payment");
    expect(text).toContain("Cash");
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

  it("structures totals with double rules, two-column rows and invoice last", () => {    const text = receiptText(
      {
        storeName: "RDZ Diner",
        dateLabel: "11/6/2026",
        timeLabel: "7:00 PM",
        cashierName: "Ana",
        paymentLabel: "Cash",
        lines: [line({ name: "Coffee", unitPriceCents: 250, quantity: 2 })],
        subtotalCents: 500,
        taxes: [{ name: "IVU", percentage: 10, amountCents: 50 }],
        tipCents: 0,
        totalCents: 550,
        invoiceId: "INV20261106-0001",
      },
      DEFAULT_TEMPLATES.receipt,
    );
    const rows = text.split("\n");
    expect(rows).toContain("========");
    expect(text).toContain("Subtotal\t5.00");
    expect(text).toContain("TOTAL\t5.50");
    expect(text).toContain("Payment\tCash");
    expect(rows[rows.length - 1]).toBe("Invoice INV20261106-0001");
  });
});

describe("discounts on tickets", () => {
  it("receipt shows line discount reason and gross/net subtotal", () => {
    const text = receiptText(
      {
        storeName: "RDZ Diner",
        dateLabel: "11/6/2026",
        timeLabel: "7:00 PM",
        cashierName: "Ana",
        paymentLabel: "Cash",
        lines: [
          line({
            name: "Coffee",
            unitPriceCents: 1000,
            discount: { kind: "percent", percent: 10, amountCents: 100, reasonText: "remake", appliedBy: "mgr1" },
          }),
        ],
        subtotalCents: 900,
        taxes: [],
        tipCents: 0,
        totalCents: 900,
      },
      DEFAULT_TEMPLATES.receipt,
    );
    expect(text).toContain("-1.00 remake");
    expect(text).toContain("Gross subtotal\t10.00");
    expect(text).toContain("Line discounts\t-1.00");
    expect(text).toContain("Subtotal\t9.00");
  });

  it("receipt shows order discount code before tax", () => {
    const text = receiptText(
      {
        storeName: "RDZ Diner",
        dateLabel: "11/6/2026",
        timeLabel: "7:00 PM",
        cashierName: "Ana",
        paymentLabel: "Cash",
        lines: [line({ name: "Coffee", unitPriceCents: 1000 })],
        subtotalCents: 900,
        taxes: [],
        tipCents: 0,
        totalCents: 900,
        orderDiscount: { code: "VERANO10", amountCents: 100 },
      },
      DEFAULT_TEMPLATES.receipt,
    );
    expect(text).toContain("Discount (VERANO10)\t-1.00");
  });

  it("Z shows gross sales, discounts and net sales", () => {
    const text = zReportText(
      {
        storeName: "RDZ Diner",
        businessDate: "2026-11-05",
        terminalId: "term-1",
        cashierName: "Ana",
        salesCount: 1,
        reversalCount: 0,
        totalsByPayment: { cash: 9000, card: 0, ath_movil: 0 },
        paymentCounts: { cash: 1 },
        taxes: [],
        tipCents: 0,
        deductionsByPayment: { cash: 0, card: 0, ath_movil: 0 },
        expectedCashCents: 9000,
        countedCashCents: 9000,
        varianceCents: 0,
        discountCents: 1000,
        grossSalesCents: 10000,
      },
      DEFAULT_TEMPLATES.report,
    );
    expect(text).toContain("Gross sales\t100.00");
    expect(text).toContain("Discounts\t-10.00");
    expect(text).toContain("Net sales\t90.00");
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
    expect(text.split("\n")[0]).toBe("@@CD == RDZ Diner ==");
    expect(text).toContain("Z-REPORT 2026-11-05 · term-1");
    expect(text).toContain("Cash (15)");
    expect(text).toContain("Variance");
    expect(text).toContain("-5.00");
    expect(text).toContain("Closed by Ana");
    expect(text).toContain("Invoice INV20261105-0001");
    expect(text).not.toContain("staff-9");
  });
});

describe("markers", () => {
  it("emits explicit markers so template knobs stay authoritative", () => {
    expect(mark("Hi")).toBe("@@ Hi");
    expect(mark("Hi", { align: "right", size: "double", bold: true })).toBe("@@RDB Hi");
    expect(mark("Hi", { inverse: true })).toBe("@@I Hi");
  });

  it("kitchen items follow the kitchen item-size knob", () => {
    const tall = kitchenTicketText(
      {
        tableLabel: "T1",
        guestName: null,
        timeLabel: "",
        tabId: "tab-1",
        cashierName: "",
        lines: [{ id: "l1", catalogItemId: "c", name: "Soup", unitPriceCents: 500, quantity: 1, taxable: false, modifiers: [] }],
      },
      DEFAULT_TEMPLATES.kitchen,
    );
    expect(tall).toContain("@@T 1x Soup");
    const plain = kitchenTicketText(
      {
        tableLabel: "T1",
        guestName: null,
        timeLabel: "",
        tabId: "tab-1",
        cashierName: "",
        lines: [{ id: "l1", catalogItemId: "c", name: "Soup", unitPriceCents: 500, quantity: 1, taxable: false, modifiers: [] }],
      },
      { ...DEFAULT_TEMPLATES.kitchen, kitchenItemSize: "normal" },
    );
    // Explicit plain marker defeats the Nx tall inference on the printer.
    expect(plain).toContain("@@ 1x Soup");
  });
});
