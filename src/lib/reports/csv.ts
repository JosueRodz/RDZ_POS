import type { CartLine, InvoiceLink, SaleRecord, TaxLine } from "@/lib/types";
import { centsToDecimal } from "@/lib/money";

const money = (cents: number): string => centsToDecimal(cents).toFixed(2);

/** "2x Mofongo (+Queso extra) [sin cebolla]; 1x Cafe" — single CSV cell. */
export function saleItemsText(items: CartLine[]): string {
  return items
    .map((line) => {
      const mods =
        line.modifiers.length > 0
          ? ` (+${line.modifiers.map((m) => m.name).join(", +")})`
          : "";
      const note =
        line.note && line.note.trim() ? ` [${line.note.trim()}]` : "";
      return `${line.quantity}x ${line.name}${mods}${note}`;
    })
    .join("; ");
}

/** "IVU 10% (3.00); Municipal 1% (0.30)" — single CSV cell. */
export function saleTaxesText(taxes: TaxLine[]): string {
  if (taxes.length === 0) return "";
  return taxes
    .map((tax) => `${tax.name} ${tax.percentage}% (${money(tax.amountCents)})`)
    .join("; ");
}

export interface CsvResolve {
  cashierName: (sale: SaleRecord) => string;
  paymentLabel: (sale: SaleRecord) => string;
  invoiceLink: (sale: SaleRecord) => InvoiceLink | undefined;
  invoiceStatus: (sale: SaleRecord, link: InvoiceLink | undefined) => string;
}

/**
 * One row per sale (no header). Money as fixed 2-decimal strings so the CSV
 * is locale-stable; the caller prepends translated headers.
 *
 * Columns: order, date ISO, cashier, payment, item count, item details,
 * subtotal, tax breakdown, tax total, tip, total, invoice status, invoice id, tab id.
 */
export function saleToRow(sale: SaleRecord, resolve: CsvResolve): string[] {
  const link = resolve.invoiceLink(sale);
  const taxCents = sale.taxes.reduce((sum, tax) => sum + tax.amountCents, 0);
  const itemCount = sale.items.reduce((sum, line) => sum + line.quantity, 0);
  return [
    sale.id,
    sale.createdAt,
    resolve.cashierName(sale),
    resolve.paymentLabel(sale),
    String(itemCount),
    saleItemsText(sale.items),
    money(sale.subtotalCents),
    saleTaxesText(sale.taxes),
    money(taxCents),
    money(sale.tipCents),
    money(sale.totalCents),
    resolve.invoiceStatus(sale, link),
    link?.invoiceId ?? "",
    sale.tabId ?? "",
  ];
}

export function salesToRows(
  sales: SaleRecord[],
  resolve: CsvResolve,
): string[][] {
  return sales.map((sale) => saleToRow(sale, resolve));
}

function quoteCell(cell: string): string {
  return `"${cell.replace(/"/g, '""')}"`;
}

/** RFC-4180 quoting, LF line endings. Caller adds BOM + headers. */
export function toCsvContent(rows: string[][]): string {
  return rows.map((row) => row.map(quoteCell).join(",")).join("\n");
}
