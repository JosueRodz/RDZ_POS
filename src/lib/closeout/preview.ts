import type { PaymentType, ReversalRecord, SaleRecord } from "@/lib/types";
import { centsToDecimal, saleDiscountCents, saleGrossTotalCents } from "@/lib/money";
import { addDaysToDateKey, dateKeyInTimezone, zonedMidnightForKey } from "@/lib/time/locationTz";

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

/** Midnight bounds for a business date. Sales store UTC ISO; the day is
 * defined by the location timezone (device-local when none configured). */
export function dayBounds(businessDate: string, timeZone?: string | null): DayBounds {
  if (!DATE_ONLY.test(businessDate)) {
    throw new Error(`Invalid business date: ${businessDate}`);
  }
  return {
    businessDate,
    start: zonedMidnightForKey(businessDate, timeZone),
    end: zonedMidnightForKey(addDaysToDateKey(businessDate, 1), timeZone),
  };
}

export function isWithinDay(value: string, bounds: DayBounds): boolean {
  const time = new Date(value).getTime();
  return !Number.isNaN(time) && time >= bounds.start.getTime() && time < bounds.end.getTime();
}

export function todayBusinessDate(now: Date = new Date(), timeZone?: string | null): string {
  return dateKeyInTimezone(now, timeZone);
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
  discountCents: number;
  grossSalesCents: number;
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
    discountCents: daySales.reduce((s, sale) => s + saleDiscountCents(sale), 0),
    grossSalesCents: daySales.reduce((s, sale) => s + saleGrossTotalCents(sale), 0),
    expectedCashCents,
    countedCents: input.countedCents,
    varianceCents,
    needsReason:
      varianceCents !== null && Math.abs(varianceCents) > input.thresholdCents,
  };
}

export interface DayAggregate {
  sales: SaleRecord[];
  paymentCounts: Partial<Record<PaymentType, number>>;
  taxes: { name: string; percentage: number; amountCents: number }[];
  tipCents: number;
  discountCents: number;
  grossSalesCents: number;
}

/** Aggregate a day's sales into counts, tax components, and tips for the
 * Z-report. Reuses the same local-day bounds as the closeout preview. */
export function aggregateDay(
  sales: SaleRecord[],
  _reversals: ReversalRecord[],
  businessDate: string,
): DayAggregate {
  const bounds = dayBounds(businessDate);
  const daySales = sales.filter((sale) => isWithinDay(sale.createdAt, bounds));
  const paymentCounts: Partial<Record<PaymentType, number>> = {};
  const taxAgg = new Map<string, { name: string; percentage: number; amountCents: number }>();
  let tipCents = 0;
  for (const sale of daySales) {
    paymentCounts[sale.paymentType] = (paymentCounts[sale.paymentType] ?? 0) + 1;
    tipCents += sale.tipCents;
    for (const tax of sale.taxes) {
      const key = `${tax.name}|${tax.percentage}`;
      const current = taxAgg.get(key);
      if (current) current.amountCents += tax.amountCents;
      else taxAgg.set(key, { name: tax.name, percentage: tax.percentage, amountCents: tax.amountCents });
    }
  }
  return {
    sales: daySales,
    paymentCounts,
    taxes: [...taxAgg.values()],
    tipCents,
    discountCents: daySales.reduce((s, sale) => s + saleDiscountCents(sale), 0),
    grossSalesCents: daySales.reduce((s, sale) => s + saleGrossTotalCents(sale), 0),
  };
}



/** Easy2Bill StoredInvoiceItem shape (description/quantity/unitPrice/total). */
export interface InvoiceItem {
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
  taxable: boolean;
}

export interface InvoiceTax {
  name: string;
  percentage: number;
  amount: number;
}

/**
 * A Daily Summary Invoice shaped to match Easy2Bill's `Invoice` document so it
 * appears in the Easy2Bill invoice list (which filters by `userId` and orders
 * by `issueDate`) and links to the chosen client. Extra POS fields
 * (type/businessDate/saleIds/closeoutId/salesCount/tip) are additive.
 */
export interface DailyInvoiceDraft {
  id: string;
  invoiceNumber: string;
  type: "daily-summary";
  companyId: string;
  userId: string;
  terminalId: string;
  locationId: string;
  locationName: string;
  source: "pos";
  staffId: string;
  clientId: string | null;
  clientName: string | null;
  issueDate: string;
  dueDate: string;
  businessDate: string;
  closeoutId: string;
  saleIds: string[];
  salesCount: number;
  items: InvoiceItem[];
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  taxes: InvoiceTax[];
  tip: number;
  discountTotal: number;
  totalAmount: number;
  status: "paid";
  notes: string;
  createdAt: string;
  paidAt: string;
  updatedAt: string;
}

export interface InvoiceDraftStamps {
  invoiceId: string;
  invoiceNumber: string;
  closeoutId: string;
  businessDate: string;
  companyId: string;
  userId: string;
  terminalId: string;
  locationId: string;
  locationName: string;
  staffId: string;
  createdAt: string;
  paidAt: string;
}

/**
 * One item line per payment method (net sales, excluding tips), exact tax
 * components summed from the per-sale tax lines. totalAmount = subtotal + tax;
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

  const items: InvoiceItem[] = [];
  for (const method of PAYMENT_METHODS) {
    if (netByPayment[method] <= 0) continue;
    const count = countByPayment[method];
    items.push({
      description: `${PAYMENT_LABELS[method]} sales (${count} transaction${count === 1 ? "" : "s"})`,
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
      amount: centsToDecimal(tax.amountCents),
    }));

  const subtotalCents = PAYMENT_METHODS.reduce((sum, m) => sum + netByPayment[m], 0);
  const taxAmountCents = [...taxAgg.values()].reduce((sum, tax) => sum + tax.amountCents, 0);
  const taxRate =
    subtotalCents > 0 ? Math.round((taxAmountCents / subtotalCents) * 10000) / 100 : 0;

  return {
    id: stamps.invoiceId,
    invoiceNumber: stamps.invoiceNumber,
    type: "daily-summary",
    companyId: stamps.companyId,
    userId: stamps.userId,
    terminalId: stamps.terminalId,
    locationId: stamps.locationId,
    locationName: stamps.locationName,
    source: "pos",
    staffId: stamps.staffId,
    clientId: null,
    clientName: null,
    issueDate: stamps.businessDate,
    dueDate: stamps.businessDate,
    businessDate: stamps.businessDate,
    closeoutId: stamps.closeoutId,
    saleIds: sales.map((sale) => sale.id),
    salesCount: sales.length,
    items,
    subtotal: centsToDecimal(subtotalCents),
    taxRate,
    taxAmount: centsToDecimal(taxAmountCents),
    taxes,
    tip: centsToDecimal(tipCents),
    discountTotal: centsToDecimal(sales.reduce((s, sale) => s + saleDiscountCents(sale), 0)),
    totalAmount: centsToDecimal(subtotalCents + taxAmountCents),
    status: "paid",
    notes: `Daily summary - ${sales.length} sale(s)`,
    createdAt: stamps.createdAt,
    paidAt: stamps.paidAt,
    updatedAt: stamps.createdAt,
  };
}
