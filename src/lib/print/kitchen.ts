import {
  TAKEOUT_LABEL,
  isOpenTab,
  syncOpenTab,
  tabTableNumber,
} from "@/lib/register/tabs";
import { pos } from "@/lib/tauri";
import type {
  CartLine,
  CloseoutRecord,
  ReversalRecord,
  SaleRecord,
  TabRecord,
} from "@/lib/types";
import type { Session } from "@/store/session";
import { nudgePrintWorker } from "@/lib/print/worker";
import { loadTemplates } from "@/lib/print/templates-store";
import { resolveStaffName } from "@/lib/print/staff";
import { aggregateDay, computePreview } from "@/lib/closeout/preview";
import {
  kitchenTicketText,
  receiptText,
  refundSlipText,
  unfiredLines,
  zReportText,
  type ReceiptInput,
  type ZReportData,
} from "@/lib/print/tickets";
import { orderDiscountCentsFor, subtotalCents } from "@/lib/money";
import { assertLeaseActive } from "@/lib/pos/lease";
import type { OrderDiscount } from "@/lib/types";

function ticketLabel(tab: TabRecord): string {
  const number = tabTableNumber(tab);
  return number === null ? TAKEOUT_LABEL : `Table ${number}`;
}

function timeLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export async function enqueueKitchenTicket(
  tab: TabRecord,
  lines: CartLine[],
  isRefire: boolean,
): Promise<string | null> {
  if (lines.length === 0) return null;
  const [templates, cashierName] = await Promise.all([
    loadTemplates(),
    resolveStaffName(tab.staffId),
  ]);
  const text = kitchenTicketText(
    {
      tableLabel: ticketLabel(tab),
      guestName: tab.guestName ?? tab.customerName,
      timeLabel: timeLabel(tab.openedAt),
      tabId: tab.id,
      cashierName,
      lines,
      isRefire,
    },
    templates.kitchen,
  );
  const job = await pos.enqueuePrintJob("kitchen", text, tab.id);
  nudgePrintWorker();
  return job.id;
}

export interface SendToKitchenResult {
  tab: TabRecord;
  firedCount: number;
}

export async function sendToKitchen(
  tab: TabRecord,
  session: Session,
  lines: CartLine[],
): Promise<SendToKitchenResult> {
  await assertLeaseActive();
  const unfired = unfiredLines(lines);
  if (unfired.length === 0) return { tab, firedCount: 0 };
  const isRefire = lines.some((line) => line.fired);
  await enqueueKitchenTicket(tab, unfired, isRefire);
  const firedIds = new Set(unfired.map((line) => line.id));
  const marked = lines.map((line) =>
    firedIds.has(line.id) ? { ...line, fired: true } : line,
  );
  const { tab: savedTab } = await syncOpenTab({ tab, session, lines: marked });
  return { tab: savedTab, firedCount: unfired.length };
}

const PAYMENT_LABEL: Record<string, string> = {
  cash: "Cash",
  card: "Card",
  ath_movil: "ATH Movil",
};

/** Render + enqueue a receipt from a fully-built ReceiptInput. */
async function printReceipt(data: ReceiptInput, refId: string | null): Promise<string> {
  const templates = await loadTemplates();
  const body = receiptText(data, templates.receipt);
  // Sentinel first line: the Rust renderer strips it and prints the logo
  // bitmap instead (skipped silently when unsupported or asset-less).
  // Kitchen and Z tickets never carry it (no logo, per design).
  const text = templates.receipt.logo ? `\u0001POS-LOGO\u0001\n${body}` : body;
  const job = await pos.enqueuePrintJob("receipt", text, refId);
  nudgePrintWorker();
  return job.id;
}

export interface ReceiptInputData {
  sale: SaleRecord;
  storeName: string;
}

export async function enqueueReceipt(input: ReceiptInputData): Promise<string> {
  const { sale, storeName } = input;
  const [cashierName, link] = await Promise.all([
    resolveStaffName(sale.staffId),
    pos.getInvoiceLink(sale.id).catch(() => null),
  ]);
  const date = new Date(sale.createdAt);
  const data: ReceiptInput = {
    storeName,
    dateLabel: Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(),
    timeLabel: timeLabel(sale.createdAt),
    cashierName,
    paymentLabel: PAYMENT_LABEL[sale.paymentType] ?? sale.paymentType,
    lines: sale.items,
    subtotalCents: sale.subtotalCents,
    taxes: sale.taxes,
    tipCents: sale.tipCents,
    totalCents: sale.totalCents,
    // Present only on reprints of already-closed sales; at pay time the
    // Daily Summary Invoice does not exist yet (§5.4).
    invoiceId: link?.invoiceId ?? null,
    orderDiscount: sale.orderDiscount
      ? {
          code: sale.orderDiscount.code,
          amountCents: orderDiscountCentsFor(subtotalCents(sale.items), sale.orderDiscount),
        }
      : null,
  };
  return printReceipt(data, sale.id);
}

export interface CartReceiptInput {
  storeName: string;
  staffId: string | null;
  lines: CartLine[];
  subtotalCents: number;
  taxes: { name: string; percentage: number; amountCents: number }[];
  tipCents: number;
  totalCents: number;
  refId?: string | null;
  orderDiscount?: OrderDiscount | null;
}

/** Pre-payment bill / check so the customer can review the open order. */
export async function enqueueCartReceipt(input: CartReceiptInput): Promise<string> {
  await assertLeaseActive();
  const cashierName = await resolveStaffName(input.staffId);
  const now = new Date();
  const data: ReceiptInput = {
    storeName: input.storeName,
    dateLabel: now.toLocaleDateString(),
    timeLabel: timeLabel(now.toISOString()),
    cashierName,
    paymentLabel: "",
    lines: input.lines,
    subtotalCents: input.subtotalCents,
    taxes: input.taxes,
    tipCents: input.tipCents,
    totalCents: input.totalCents,
    paid: false,
    orderDiscount: input.orderDiscount
      ? {
          code: input.orderDiscount.code,
          amountCents: orderDiscountCentsFor(subtotalCents(input.lines), input.orderDiscount),
        }
      : null,
  };
  return printReceipt(data, input.refId ?? null);
}

export interface ZReportInput {
  record: CloseoutRecord;
  sales: SaleRecord[];
  reversals: ReversalRecord[];
  floatCents: number;
  storeName: string;
  invoiceId?: string | null;
}

export async function enqueueZReport(input: ZReportInput): Promise<string> {
  const { record, sales, reversals, floatCents, storeName, invoiceId } = input;
  const [templates, cashierName] = await Promise.all([
    loadTemplates(),
    resolveStaffName(record.staffId),
  ]);
  const aggregate = aggregateDay(sales, reversals, record.businessDate);
  const preview = computePreview({
    businessDate: record.businessDate,
    sales,
    reversals,
    floatCents,
    countedCents: record.cashCountCents,
    thresholdCents: 0,
  });
  const data: ZReportData = {
    storeName,
    businessDate: record.businessDate,
    terminalId: record.terminalId,
    cashierName,
    invoiceId: invoiceId ?? null,
    salesCount: preview.salesCount,
    reversalCount: preview.reversalCount,
    totalsByPayment: preview.totalsByPayment,
    paymentCounts: aggregate.paymentCounts,
    taxes: aggregate.taxes,
    tipCents: aggregate.tipCents,
    deductionsByPayment: preview.deductionsByPayment,
    expectedCashCents: preview.expectedCashCents,
    countedCashCents: record.cashCountCents,
    varianceCents: record.cashCountCents - preview.expectedCashCents,
    discountCents: preview.discountCents,
    grossSalesCents: preview.grossSalesCents,
  };
  const job = await pos.enqueuePrintJob("zreport", zReportText(data, templates.report), record.id);
  nudgePrintWorker();
  return job.id;
}

export async function enqueueRefundSlip(
  record: ReversalRecord,
  storeName: string,
  reasonLabel: string,
): Promise<string> {
  const [templates, cashierName] = await Promise.all([
    loadTemplates(),
    resolveStaffName(record.staffId),
  ]);
  const body = refundSlipText(
    {
      storeName,
      dateLabel: new Date(record.createdAt).toLocaleDateString(),
      timeLabel: timeLabel(record.createdAt),
      cashierName,
      saleId: record.saleId ?? "",
      amountCents: record.amountCents,
      subtotalCents: record.subtotalCents ?? record.amountCents,
      taxCents: record.taxCents ?? 0,
      tipCents: record.tipCents ?? 0,
      reasonLabel,
      note: record.note,
    },
    templates.receipt,
  );
  const text = templates.receipt.logo ? `\u0001POS-LOGO\u0001\n${body}` : body;
  const job = await pos.enqueuePrintJob("receipt", text, record.id);
  nudgePrintWorker();
  return job.id;
}

export function hasUnfiredLines(tab: TabRecord | null, lines: CartLine[]): boolean {
  return tab !== null && isOpenTab(tab) && unfiredLines(lines).length > 0;
}


