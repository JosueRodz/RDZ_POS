import { lineDiscountCents, saleTotals, type TaxRate } from "@/lib/money";
import { pos } from "@/lib/tauri";
import type { CartLine, OrderDiscount, PaymentType, SaleRecord } from "@/lib/types";
import { nudgeSync } from "@/lib/sync/worker";
import type { Session } from "@/store/session";
import { assertLeaseActive } from "@/lib/pos/lease";
import { useSync } from "@/store/sync";

export async function refreshSyncStatus(): Promise<void> {
  try {
    const summary = await pos.outboxSummary();
    useSync.getState().setPendingCount(summary.pending + summary.failed);
  } catch {
    useSync.getState().setStatus("offline");
  }
}

export interface CommitSaleInput {
  lines: CartLine[];
  tipCents: number;
  paymentType: PaymentType;
  session: Session;
  rates: TaxRate[];
  tabId?: string;
  orderDiscount?: OrderDiscount | null;
}

/**
 * The local-first sale commit (integration doc §3): one Rust call writes the
 * sale + items + outbox entry in a single SQLite transaction and returns
 * instantly. The client-generated UUID is the idempotency key AND the
 * Firestore doc id, so retries can never double-book.
 */
export async function commitSale(input: CommitSaleInput): Promise<SaleRecord> {
  await assertLeaseActive();
  const { lines, tipCents, paymentType, session, rates, tabId, orderDiscount } = input;
  if (lines.length === 0) throw new Error("cannot commit an empty sale");
  if (!session.staffId) throw new Error("no staff on session — PIN required");

  const totals = saleTotals(lines, rates, tipCents, orderDiscount ?? null);
  // Stamp computed snapshot amounts (50%-capped) onto the stored discounts.
  const stampedLines: CartLine[] = lines.map((l) =>
    l.discount ? { ...l, discount: { ...l.discount, amountCents: lineDiscountCents(l) } } : l,
  );
  const stampedOrderDiscount: OrderDiscount | null = orderDiscount
    ? { ...orderDiscount, amountCents: totals.orderDiscountCents }
    : null;
  const sale: SaleRecord = {
    id: crypto.randomUUID(),
    companyId: session.companyId,
    userId: session.userId,
    staffId: session.staffId,
    terminalId: session.terminalId,
    locationId: session.locationId,
    items: stampedLines,
    subtotalCents: totals.subtotalCents,
    taxes: totals.taxes,
    tipCents,
    totalCents: totals.totalCents,
    paymentType,
    tabId,
    createdAt: new Date().toISOString(),
    orderDiscount: stampedOrderDiscount,
  };

  const saved = await pos.createSale(sale);
  await refreshSyncStatus();
  nudgeSync();
  return saved;
}
