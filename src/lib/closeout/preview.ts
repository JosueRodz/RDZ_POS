import type { PaymentType, ReversalRecord, SaleRecord, TaxLine } from "@/lib/types";

export const PAYMENT_METHODS: PaymentType[] = ["cash", "card", "ath_movil"];

export const PAYMENT_LABELS: Record<PaymentType, string> = {
  cash: "Cash",
  card: "Card",
  ath_movil: "ATH Movil",
};

export interface DayBounds {
  businessDate: string;
  start: Date;
  end: Date;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Local-midnight bounds for a business date. Sales store UTC ISO; the day is
 * defined by the terminal's local calendar, matching how staff close a day. */
export function dayBounds(businessDate: string): DayBounds {
  if (!DATE_ONLY.test(businessDate)) {
    throw new Error(`Invalid business date: ${businessDate}`);
  }
  const [year, month, day] = businessDate.split("-").map(Number);
  const start = new Date(year, month - 1, day);
  const end = new Date(year, month - 1, day + 1);
  return { businessDate, start, end };
}

export function isWithinDay(value: string, bounds: DayBounds): boolean {
  const time = new Date(value).getTime();
  return !Number.isNaN(time) && time >= bounds.start.getTime() && time < bounds.end.getTime();
}

export function todayBusinessDate(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export interface CloseoutPreviewInput {
  sales: SaleRecord[];
  reversals: ReversalRecord[];
  floatCents: number;
  countedCents: number | null;
  thresholdCents: number;
  businessDate: string;
}

export interface CloseoutPreview {
  businessDate: string;
  salesCount: number;
  reversalCount: number;
  /** Gross sale totals (subtotal + tax + tip) per payment method. */
  totalsByPayment: Record<PaymentType, number>;
  /** Refunds/payouts against the day's sales, per payment method. */
  deductionsByPayment: Record<PaymentType, number>;
  grossTotalCents: number;
  expectedCashCents: number;
  countedCents: number | null;
  varianceCents: number | null;
  needsReason: boolean;
}

function zeroPayments(): Record<PaymentType, number> {
  return { cash: 0, card: 0, ath_movil: 0 };
}

/**
 * Expected cash = float + cash sales - cash refunds/payouts.
 * Reversal attribution: refund/payout subtracts from the linked sale's payment
 * type; when the sale is outside the loaded day (e.g. refund of a previous
 * day's sale) it is treated as cash, the conservative assumption for a drawer.
 * Voids without a saleId (tab voids) never moved money: counted for audit only.
 */
export function computePreview(input: CloseoutPreviewInput): CloseoutPreview {
  const bounds = dayBounds(input.businessDate);
  const daySales = input.sales.filter((sale) => isWithinDay(sale.createdAt, bounds));
  const dayReversals = input.reversals.filter((reversal) =>
    isWithinDay(reversal.createdAt, bounds),
  );

  const totalsByPayment = zeroPayments();
  for (const sale of daySales) {
    totalsByPayment[sale.paymentType] += sale.totalCents;
  }

  const saleById = new Map(daySales.map((sale) => [sale.id, sale]));
  const deductionsByPayment = zeroPayments();
  for (const reversal of dayReversals) {
    if (reversal.type === "void" && !reversal.saleId) continue;
    const payment: PaymentType = reversal.saleId
      ? saleById.get(reversal.saleId)?.paymentType ?? "cash"
      : "cash";
    deductionsByPayment[payment] += reversal.amountCents;
  }

  const expectedCashCents =
    input.floatCents + totalsByPayment.cash - deductionsByPayment.cash;
  const varianceCents =
    input.countedCents === null ? null : input.countedCents - expectedCashCents;

  return {
    businessDate: input.businessDate,
    salesCount: daySales.length,
    reversalCount: dayReversals.length,
    totalsByPayment,
    deductionsByPayment,
    grossTotalCents: PAYMENT_METHODS.reduce(
      (sum, method) => sum + totalsByPayment[method],
      0,
    ),
    expectedCashCents,
    countedCents: input.countedCents,
    varianceCents,
    needsReason:
      varianceCents !== null && Math.abs(varianceCents) > input.thresholdCents,
  };
}

const centsToDecimal = (cents: number): number => Math.round(cents) / 100;

export interface InvoiceLine {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  total: number;
  taxable: boolean;
}

export interface DailyInvoiceDraft {
  id: string;
  type: "daily-summary";
  companyId: string;
  userId: string;
  terminalId: string;
  locationId: string;
  staffId: string;
  businessDate: string;
  closeoutId: string;
  saleIds: string[];
  salesCount: number;
  lines: InvoiceLine[];
  subtotal: number;
  taxes: TaxLine[];
  taxAmount: number;
  tip: number;
  total: number;
  status: "paid";
  createdAt: string;
  paidAt: string;
  updatedAt: string;
}

export interface InvoiceDraftStamps {
  invoiceId: string;
  closeoutId: string;
  businessDate: string;
  companyId: string;
  userId: string;
  terminalId: string;
  locationId: string;
  staffId: string;
  createdAt: string;
  paidAt: string;
}

/**
 * One line per payment method (net sales, excluding tips), exact tax
 * components summed from the per-sale tax lines. total = subtotal + tax;
 * tips are metadata only and excluded from the total.
 */
export function buildDailyInvoiceDraft(
  sales: SaleRecord[],
  stamps: InvoiceDraftStamps,
): DailyInvoiceDraft {
  const netByPayment = zeroPayments();
  const countByPayment = zeroPayments();
  const tipCents = sales.reduce((sum, sale) => sum + sale.tipCents, 0);
  const taxAgg = new Map<string, { name: string; percentage: number; amountCents: number }>();

  for (const sale of sales) {
    netByPayment[sale.paymentType] += sale.subtotalCents;
    countByPayment[sale.paymentType] += 1;
    for (const tax of sale.taxes) {
      const key = `${tax.name}|${tax.percentage}`;
      const current = taxAgg.get(key);
      if (current) {
        current.amountCents += tax.amountCents;
      } else {
        taxAgg.set(key, { name: tax.name, percentage: tax.percentage, amountCents: tax.amountCents });
      }
    }
  }

  const lines: InvoiceLine[] = [];
  for (const method of PAYMENT_METHODS) {
    if (netByPayment[method] <= 0) continue;
    const count = countByPayment[method];
    const description = `${PAYMENT_LABELS[method]} sales (${count} transaction${count === 1 ? "" : "s"})`;
    lines.push({
      id: `line-${method}`,
      name: description,
      quantity: 1,
      unitPrice: centsToDecimal(netByPayment[method]),
      total: centsToDecimal(netByPayment[method]),
      taxable: true,
    });
  }

  const taxes = [...taxAgg.values()]
    .filter((tax) => tax.amountCents > 0)
    .map((tax) => ({
      name: tax.name,
      percentage: tax.percentage,
      amountCents: tax.amountCents,
    }));

  const subtotalCents = PAYMENT_METHODS.reduce((sum, m) => sum + netByPayment[m], 0);
  const taxAmountCents = taxes.reduce((sum, tax) => sum + tax.amountCents, 0);

  return {
    id: stamps.invoiceId,
    type: "daily-summary",
    companyId: stamps.companyId,
    userId: stamps.userId,
    terminalId: stamps.terminalId,
    locationId: stamps.locationId,
    staffId: stamps.staffId,
    businessDate: stamps.businessDate,
    closeoutId: stamps.closeoutId,
    saleIds: sales.map((sale) => sale.id),
    salesCount: sales.length,
    lines,
    subtotal: centsToDecimal(subtotalCents),
    taxes: taxes.map((tax) => ({
      name: tax.name,
      percentage: tax.percentage,
      amountCents: tax.amountCents,
    })),
    taxAmount: centsToDecimal(taxAmountCents),
    tip: centsToDecimal(tipCents),
    total: centsToDecimal(subtotalCents + taxAmountCents),
    status: "paid",
    createdAt: stamps.createdAt,
    paidAt: stamps.paidAt,
    updatedAt: stamps.createdAt,
  };
}
