import type { CartLine, PaymentType } from "@/lib/types";
import type { TicketTemplate } from "@/lib/print/templates";

const money = (cents: number): string => (cents / 100).toFixed(2);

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
  out.push(`== ${input.tableLabel} ==`);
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
  if (f.courseMarker && input.isRefire) out.push("** ADDED ITEMS **");
  for (const line of input.lines) {
    const price = f.prices ? ` (${money(lineTotalCents(line))})` : "";
    out.push(`${line.quantity}x ${line.name}${price}`);
    if (f.modifiers) {
      for (const modifier of line.modifiers) {
        out.push(
          f.prices && modifier.priceCents > 0
            ? `   + ${modifier.name} (${money(modifier.priceCents)})`
            : `   + ${modifier.name}`,
        );
      }
    }
    if (f.notes && line.note && line.note.trim()) {
      out.push(`   !! ${line.note.trim().toUpperCase()}`);
    }
  }
  out.push(...footerLines(template));
  return out.join("\n");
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
}

export function receiptText(input: ReceiptInput, template: TicketTemplate): string {
  const out: string[] = [];
  const f = template.fields;
  if (f.storeName && input.storeName) out.push(`== ${input.storeName} ==`);
  out.push(...headerLines(template));
  const meta = [f.date ? input.dateLabel : null, f.time ? input.timeLabel : null]
    .filter(Boolean)
    .join("  ");
  if (meta) out.push(meta);
  if (f.cashier && input.cashierName) out.push(`Cashier: ${input.cashierName}`);
  const paid = input.paid ?? true;
  if (!paid) out.push("** BILL - NOT PAID **");
  out.push("----");
  for (const line of input.lines) {
    out.push(`${line.quantity}x ${line.name}`);
    if (f.modifiers) {
      for (const m of line.modifiers) out.push(`   + ${m.name}`);
    }
    if (f.notes && line.note && line.note.trim()) {
      out.push(`   ${line.note.trim()}`);
    }
    if (f.unitPrices) out.push(`   ${money(lineTotalCents(line))}`);
  }
  out.push("----");
  if (f.subtotal) out.push(`Subtotal${".".repeat(9)} ${money(input.subtotalCents)}`);
  if (f.taxes) {
    for (const tax of input.taxes) {
      out.push(`${tax.name} ${tax.percentage}%${".".repeat(4)} ${money(tax.amountCents)}`);
    }
  }
  if (f.tip && input.tipCents > 0) out.push(`Tip${".".repeat(14)} ${money(input.tipCents)}`);
  if (f.total) out.push(`TOTAL${".".repeat(12)} ${money(input.totalCents)}`);
  if (f.payment) {
    if (paid) {
      if (input.paymentLabel) out.push(`Paid: ${input.paymentLabel}`);
    } else {
      out.push(`Balance due${".".repeat(6)} ${money(input.totalCents)}`);
    }
  }
  out.push(...footerLines(template));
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
}

const PAYMENT_LABEL: Record<PaymentType, string> = {
  cash: "Cash",
  card: "Card",
  ath_movil: "ATH",
};

export function zReportText(data: ZReportData, template: TicketTemplate): string {
  const out: string[] = [];
  const f = template.fields;
  if (f.storeName && data.storeName) out.push(`== ${data.storeName} ==`);
  out.push(...headerLines(template));
  out.push(`Z-REPORT ${data.businessDate}${f.terminal ? ` · ${data.terminalId}` : ""}`);
  if (f.counts) out.push(`Sales ${data.salesCount} · Reversals ${data.reversalCount}`);
  out.push("----");
  let gross = 0;
  if (f.perPayment) {
    for (const method of Object.keys(data.totalsByPayment) as PaymentType[]) {
      const amount = data.totalsByPayment[method];
      gross += amount;
      const count = data.paymentCounts[method] ?? 0;
      out.push(`${PAYMENT_LABEL[method] ?? method} (${count})${".".repeat(6)} ${money(amount)}`);
    }
    out.push("----");
    out.push(`Gross${".".repeat(10)} ${money(gross)}`);
  } else {
    for (const method of Object.keys(data.totalsByPayment) as PaymentType[]) {
      gross += data.totalsByPayment[method];
    }
  }
  if (f.taxes) {
    for (const tax of data.taxes) {
      out.push(`Tax ${tax.name} ${tax.percentage}%${".".repeat(3)} ${money(tax.amountCents)}`);
    }
  }
  if (f.tips && data.tipCents > 0) out.push(`Tips${".".repeat(11)} ${money(data.tipCents)}`);
  if (f.refunds) {
    const refunds =
      data.deductionsByPayment.cash +
      data.deductionsByPayment.card +
      data.deductionsByPayment.ath_movil;
    if (refunds > 0) out.push(`Refunds/Payouts${".".repeat(4)} ${money(refunds)}`);
  }
  out.push("----");
  if (f.variance) {
    out.push(`Expected cash${".".repeat(4)} ${money(data.expectedCashCents)}`);
    out.push(`Counted cash .. ${money(data.countedCashCents)}`);
    out.push(
      `Variance ...... ${data.varianceCents >= 0 ? "+" : "-"}${money(Math.abs(data.varianceCents))}`,
    );
  }
  if (f.cashier) out.push(`Closed by ${data.cashierName}`);
  if (f.invoiceId && data.invoiceId) out.push(`Invoice ${data.invoiceId}`);
  out.push(...footerLines(template));
  return out.join("\n");
}
