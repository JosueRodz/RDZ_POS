import type { CartLine, PaymentType } from "@/lib/types";
import type { Align, Size, TicketTemplate } from "@/lib/print/templates";
import { centsToDecimal, lineDiscountCents } from "@/lib/money";

const money = (cents: number): string => centsToDecimal(cents).toFixed(2);

/**
 * Explicit style marker (Phase 3): `@@FLAGS text`, mirroring the Rust
 * `parse_marker` (`C`enter/`R`ight/`W`ide/`T`all/`D`ouble/`B`old/`I`nverse).
 * `mark(text)` with no opts emits `@@ text` = explicit plain, defeating the
 * legacy inference so template knobs stay authoritative on the printer.
 */
export function mark(
  text: string,
  opts: { align?: Align; size?: Size; bold?: boolean; inverse?: boolean } = {},
): string {
  let flags = "";
  if (opts.align === "center") flags += "C";
  else if (opts.align === "right") flags += "R";
  if (opts.size === "double") flags += "D";
  else if (opts.size === "wide") flags += "W";
  else if (opts.size === "tall") flags += "T";
  if (opts.bold) flags += "B";
  if (opts.inverse) flags += "I";
  return `@@${flags} ${text}`;
}

export function unfiredLines(lines: CartLine[]): CartLine[] {
  return lines.filter((line) => !line.fired);
}

function headerLines(template: TicketTemplate): string[] {
  return template.header ? template.header.split("\n") : [];
}
function footerLines(template: TicketTemplate): string[] {
  return template.footer ? template.footer.split("\n") : [];
}

export interface KitchenTicketInput {
  tableLabel: string;
  guestName?: string | null;
  timeLabel: string;
  tabId: string;
  cashierName: string;
  lines: CartLine[];
  isRefire?: boolean;
}

export function kitchenTicketText(
  input: KitchenTicketInput,
  template: TicketTemplate,
): string {
  const out: string[] = [];
  out.push(...headerLines(template));
  out.push(mark(`== ${input.tableLabel} ==`, { align: template.headerAlign, size: "wide" }));
  const f = template.fields;
  const meta = [
    f.guest ? input.guestName : null,
    f.time ? input.timeLabel : null,
  ]
    .filter(Boolean)
    .join(" · ");
  if (meta) out.push(meta);
  if (f.cashier && input.cashierName) out.push(`by ${input.cashierName}`);
  if (f.tabId) out.push(`#${input.tabId.slice(0, 12)}`);
  if (f.courseMarker && input.isRefire) out.push(mark("** ADDED ITEMS **", { bold: true, size: "tall" }));
  for (const line of input.lines) {
    const price = f.prices ? ` (${money(lineTotalCents(line))})` : "";
    const itemText = `${line.quantity}x ${line.name}${price}`;
    out.push(template.kitchenItemSize === "tall" ? mark(itemText, { size: "tall" }) : mark(itemText));
    if (f.modifiers) {
      for (const modifier of line.modifiers) {
        out.push(
          f.prices && modifier.priceCents > 0
            ? `  + ${modifier.name} (${money(modifier.priceCents)})`
            : `  + ${modifier.name}`,
        );
      }
    }
    if (f.notes && line.note && line.note.trim()) {
      const note = `!! ${line.note.trim().toUpperCase()}`;
      out.push(template.kitchenNotesInverse ? mark(note, { inverse: true }) : mark(note));
    }
  }
  out.push(...footerLines(template));
  return out.join("\n");
}

function totalsMark(template: TicketTemplate, text: string): string {
  if (template.totalsSize === "double") return mark(text, { size: "double", bold: template.totalsBold });
  if (template.totalsBold) return mark(text, { bold: true });
  return mark(text);
}
function lineTotalCents(line: CartLine): number {
  const mods = line.modifiers.reduce((sum, m) => sum + m.priceCents, 0);
  return (line.unitPriceCents + mods) * line.quantity;
}

export interface ReceiptInput {
  storeName: string;
  dateLabel: string;
  timeLabel: string;
  cashierName: string;
  paymentLabel: string;
  lines: CartLine[];
  subtotalCents: number;
  taxes: { name: string; percentage: number; amountCents: number }[];
  tipCents: number;
  totalCents: number;
  /** false renders a pre-payment BILL (balance due), not a paid receipt. */
  paid?: boolean;
  /** Daily Summary Invoice id; printed small last when known (e.g. reprints). */
  invoiceId?: string | null;
  /** Whole-order discount snapshot (promo/manual/staff meal), if any. */
  orderDiscount?: { code: string; amountCents: number } | null;
}

export function receiptText(input: ReceiptInput, template: TicketTemplate): string {
  const out: string[] = [];
  const f = template.fields;
  if (f.storeName && input.storeName)
    out.push(mark(`== ${input.storeName} ==`, { align: template.headerAlign, size: "double" }));
  out.push(...headerLines(template));
  const meta = [f.date ? input.dateLabel : null, f.time ? input.timeLabel : null]
    .filter(Boolean)
    .join("  ");
  if (meta) out.push(meta);
  if (f.cashier && input.cashierName) out.push(`Cashier: ${input.cashierName}`);
  const paid = input.paid ?? true;
  if (!paid) out.push(mark("** BILL - NOT PAID **", { bold: true }));
  const showDiscounts = f.discounts !== false;
  const lineDiscountTotal = input.lines.reduce((s, l) => s + lineDiscountCents(l), 0);
  const orderAmt = lineDiscountTotal > 0 ? 0 : (input.orderDiscount?.amountCents ?? 0);
  const grossSubtotal = input.lines.reduce((s, l) => s + lineTotalCents(l), 0);
  out.push("========");
  for (const line of input.lines) {
    out.push(`${line.quantity}x ${line.name}`);
    if (f.modifiers) {
      for (const m of line.modifiers) out.push(`  + ${m.name}`);
    }
    if (f.notes && line.note && line.note.trim()) {
      out.push(`  ${line.note.trim()}`);
    }
    if (f.unitPrices) out.push(`  ${money(lineTotalCents(line))}`);
    if (showDiscounts && line.discount) {
      out.push(`  -${money(lineDiscountCents(line))} ${line.discount.reasonText}`);
    }
  }
  out.push("========");
  if (showDiscounts && (lineDiscountTotal > 0 || orderAmt > 0)) {
    out.push(`Gross subtotal\t${money(grossSubtotal)}`);
    if (lineDiscountTotal > 0) out.push(`Line discounts\t-${money(lineDiscountTotal)}`);
    if (orderAmt > 0) out.push(`Discount (${input.orderDiscount?.code ?? ""})\t-${money(orderAmt)}`);
  }
  if (f.subtotal) out.push(`Subtotal\t${money(input.subtotalCents)}`);
  if (f.taxes) {
    for (const tax of input.taxes) {
      out.push(`${tax.name} ${tax.percentage}%\t${money(tax.amountCents)}`);
    }
  }
  if (f.tip && input.tipCents > 0) out.push(`Tip\t${money(input.tipCents)}`);
  if (f.total) out.push(totalsMark(template, `TOTAL\t${money(input.totalCents)}`));
  out.push("--------");
  if (f.payment) {
    if (paid) {
      if (input.paymentLabel) out.push(`Payment\t${input.paymentLabel}`);
    } else {
      out.push(`Balance due\t${money(input.totalCents)}`);
    }
  }
  out.push(...footerLines(template));
  if (input.invoiceId) out.push(`Invoice ${input.invoiceId}`);
  return out.join("\n");
}

export interface ZReportData {
  storeName: string;
  businessDate: string;
  terminalId: string;
  cashierName: string;
  invoiceId?: string | null;
  salesCount: number;
  reversalCount: number;
  totalsByPayment: Record<PaymentType, number>;
  paymentCounts: Partial<Record<PaymentType, number>>;
  taxes: { name: string; percentage: number; amountCents: number }[];
  tipCents: number;
  deductionsByPayment: Record<PaymentType, number>;
  expectedCashCents: number;
  countedCashCents: number;
  varianceCents: number;
  discountCents?: number;
  grossSalesCents?: number;
}

const PAYMENT_LABEL: Record<PaymentType, string> = {
  cash: "Cash",
  card: "Card",
  ath_movil: "ATH",
};

export function zReportText(data: ZReportData, template: TicketTemplate): string {
  const out: string[] = [];
  const f = template.fields;
  if (f.storeName && data.storeName)
    out.push(mark(`== ${data.storeName} ==`, { align: template.headerAlign, size: "double" }));
  out.push(...headerLines(template));
  out.push(`Z-REPORT ${data.businessDate}${f.terminal ? ` · ${data.terminalId}` : ""}`);
  if (f.counts) out.push(`Sales ${data.salesCount} · Reversals ${data.reversalCount}`);
  out.push("========");
  let gross = 0;
  if (f.perPayment) {
    for (const method of Object.keys(data.totalsByPayment) as PaymentType[]) {
      const amount = data.totalsByPayment[method];
      gross += amount;
      const count = data.paymentCounts[method] ?? 0;
      out.push(`${PAYMENT_LABEL[method] ?? method} (${count})\t${money(amount)}`);
    }
    out.push("--------");
    const showDiscounts = f.discounts !== false && (data.discountCents ?? 0) > 0;
    if (showDiscounts) {
      out.push(`Gross sales\t${money(data.grossSalesCents ?? gross + (data.discountCents ?? 0))}`);
      out.push(`Discounts\t-${money(data.discountCents ?? 0)}`);
      out.push(totalsMark(template, `Net sales\t${money(gross)}`));
    } else {
      out.push(totalsMark(template, `Gross\t${money(gross)}`));
    }
  } else {
    for (const method of Object.keys(data.totalsByPayment) as PaymentType[]) {
      gross += data.totalsByPayment[method];
    }
  }
  if (f.taxes) {
    for (const tax of data.taxes) {
      out.push(`Tax ${tax.name} ${tax.percentage}%\t${money(tax.amountCents)}`);
    }
  }
  if (f.tips && data.tipCents > 0) out.push(`Tips\t${money(data.tipCents)}`);
  if (f.refunds) {
    const refunds =
      data.deductionsByPayment.cash +
      data.deductionsByPayment.card +
      data.deductionsByPayment.ath_movil;
    if (refunds > 0) out.push(`Refunds/Payouts\t${money(refunds)}`);
  }
  out.push("--------");
  if (f.variance) {
    out.push(`Expected cash\t${money(data.expectedCashCents)}`);
    out.push(`Counted cash\t${money(data.countedCashCents)}`);
    out.push(
      totalsMark(template, `Variance\t${data.varianceCents >= 0 ? "+" : "-"}${money(Math.abs(data.varianceCents))}`),
    );
  }
  if (f.cashier) out.push(`Closed by ${data.cashierName}`);
  if (f.invoiceId && data.invoiceId) out.push(`Invoice ${data.invoiceId}`);
  out.push(...footerLines(template));
  return out.join("\n");
}

export interface RefundSlipInput {
  storeName: string;
  dateLabel: string;
  timeLabel: string;
  cashierName: string;
  saleId: string;
  amountCents: number;
  subtotalCents: number;
  taxCents: number;
  tipCents: number;
  reasonLabel: string;
  note?: string | null;
}

export function refundSlipText(input: RefundSlipInput, template?: TicketTemplate): string {
  const out: string[] = [];
  if (input.storeName) {
    out.push(
      template
        ? mark(`== ${input.storeName} ==`, { align: template.headerAlign, size: "double" })
        : `== ${input.storeName} ==`,
    );
  }
  if (template) out.push(...headerLines(template));
  out.push(mark("** REFUND **", { bold: true, size: "double" }));
  const meta = [input.dateLabel, input.timeLabel].filter(Boolean).join("  ");
  if (meta) out.push(meta);
  if (input.cashierName) out.push(`Cashier: ${input.cashierName}`);
  out.push(`Sale\t${input.saleId.slice(0, 8)}`);
  out.push("========");
  out.push(`Subtotal\t${money(input.subtotalCents)}`);
  out.push(`Tax\t${money(input.taxCents)}`);
  if (input.tipCents > 0) out.push(`Tip\t${money(input.tipCents)}`);
  out.push("--------");
  out.push(
    template
      ? totalsMark(template, `REFUND TOTAL\t${money(input.amountCents)}`)
      : `REFUND TOTAL\t${money(input.amountCents)}`,
  );
  out.push(`Reason\t${input.reasonLabel}`);
  if (input.note?.trim()) out.push(input.note.trim());
  if (template) out.push(...footerLines(template));
  return out.join("\n");
}
