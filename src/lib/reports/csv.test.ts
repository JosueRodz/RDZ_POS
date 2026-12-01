import { describe, expect, it } from "vitest";
import {
  saleItemsText,
  saleTaxesText,
  saleToRow,
  toCsvContent,
  type CsvResolve,
} from "@/lib/reports/csv";
import type { SaleRecord } from "@/lib/types";

const sale = (overrides: Partial<SaleRecord> = {}): SaleRecord => ({
  id: "sale-1",
  companyId: "c1",
  userId: "u1",
  staffId: "s1",
  terminalId: "t1",
  locationId: "l1",
  items: [
    {
      id: "l1",
      catalogItemId: "c1",
      name: "Mofongo",
      unitPriceCents: 1450,
      quantity: 2,
      taxable: true,
      modifiers: [{ id: "m1", name: "Queso extra", priceCents: 150 }],
      note: "sin cebolla",
    },
    {
      id: "l2",
      catalogItemId: "c2",
      name: "Cafe",
      unitPriceCents: 250,
      quantity: 1,
      taxable: false,
      modifiers: [],
    },
  ],
  subtotalCents: 3000,
  taxes: [{ name: "IVU", percentage: 10, amountCents: 300 }],
  tipCents: 200,
  totalCents: 3500,
  paymentType: "cash",
  tabId: "tab-1",
  createdAt: "2026-11-27T12:00:00.000Z",
  ...overrides,
});

const resolve: CsvResolve = {
  cashierName: () => "Ana",
  paymentLabel: () => "Cash",
  invoiceLink: () => undefined,
  invoiceStatus: () => "Pending close",
};

describe("reports csv", () => {
  it("formats items with modifiers and notes in one cell", () => {
    expect(saleItemsText(sale().items)).toBe(
      "2x Mofongo (+Queso extra) [sin cebolla]; 1x Cafe",
    );
  });

  it("formats tax breakdown in one cell", () => {
    expect(saleTaxesText(sale().taxes)).toBe("IVU 10% (3.00)");
    expect(saleTaxesText([])).toBe("");
  });

  it("builds a stable 14-column row", () => {
    const row = saleToRow(sale(), resolve);
    expect(row).toHaveLength(14);
    expect(row[0]).toBe("sale-1");
    expect(row[5]).toContain("Mofongo");
    expect(row[7]).toBe("IVU 10% (3.00)");
    expect(row[11]).toBe("Pending close");
    expect(row[13]).toBe("tab-1");
  });

  it("quotes cells with commas and quotes", () => {
    const csv = toCsvContent([['a"b', "c,d"]]);
    expect(csv).toBe('"a""b","c,d"');
  });
});
