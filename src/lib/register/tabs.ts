import { commitSale } from "@/lib/register/commitSale";
import { assertLeaseActive } from "@/lib/pos/lease";
import { pos } from "@/lib/tauri";
import type {
  CartLine,
  OrderDiscount,
  PaymentType,
  SaleRecord,
  TabRecord,
  TabType,
} from "@/lib/types";
import { lineDiscountCents, orderDiscountCentsFor, saleTotals, sumCents, type TaxRate } from "@/lib/money";
import {
  MAX_TABLE_COUNT,
  MIN_TABLE_COUNT,
  clampTableCount,
  type Session,
} from "@/store/session";

const TABLE_LABEL_PREFIX = "Table ";
export const TAKEOUT_LABEL = "Takeout";

export const normalizeTableNumber = clampTableCount;

export function tableLabelForNumber(number: unknown): string {
  return `${TABLE_LABEL_PREFIX}${normalizeTableNumber(number)}`;
}

export function tableNumberFromLabel(label: string): number | null {
  const normalized = label.replace(/\s+/g, " ").trim();
  if (!normalized.startsWith(TABLE_LABEL_PREFIX)) return null;
  const suffix = normalized.slice(TABLE_LABEL_PREFIX.length).trim();
  const parsed = Number(suffix);
  if (!Number.isInteger(parsed)) return null;
  if (parsed < MIN_TABLE_COUNT || parsed > MAX_TABLE_COUNT) return null;
  return parsed;
}

/** Canonical table number: the column first, label fallback for legacy tabs. */
export function tabTableNumber(tab: TabRecord): number | null {
  if (tab.tabType === "takeout") return null;
  return tab.tableNumber ?? tableNumberFromLabel(tab.label);
}

export function isOpenTab(tab: TabRecord): boolean {
  return tab.status === "open";
}

export function sameTabScope(tab: TabRecord, session: Session): boolean {
  return (
    tab.companyId === session.companyId &&
    tab.userId === session.userId &&
    tab.terminalId === session.terminalId &&
    tab.locationId === session.locationId
  );
}

export function tabTotalCents(tab: TabRecord): number {
  const gross = tab.lines.reduce(
    (total, line) =>
      total + (line.unitPriceCents + sumModifierCents(line)) * line.quantity,
    0,
  );
  const lineDiscounts = sumCents(tab.lines.map((l) => lineDiscountCents(l)));
  const orderAmt = lineDiscounts > 0 ? 0 : orderDiscountCentsFor(gross, tab.orderDiscount ?? null);
  return gross - lineDiscounts - orderAmt;
}

function sumModifierCents(line: CartLine): number {
  return line.modifiers.reduce((sum, modifier) => sum + modifier.priceCents, 0);
}

export async function loadOpenTabsForSession(
  session: Session | null,
): Promise<TabRecord[]> {
  if (!session) return [];
  const tabs = await pos.listTabs("open");
  return tabs.filter((tab) => isOpenTab(tab) && sameTabScope(tab, session));
}

export interface OpenTabInput {
  session: Session;
  tabType: TabType;
  tableNumber?: number | null;
  guestName: string;
  guestCount?: number | null;
}

/** Create a new independent tab (customer check) for a table or takeout.
 * Tab ids are always `tab-{uuid}`; a table can hold many tabs at once. */
export async function openTab(input: OpenTabInput): Promise<TabRecord> {
  await assertLeaseActive();
  const guestName = input.guestName.trim();
  if (!guestName) throw new Error("Guest name is required");
  if (!input.session.staffId) throw new Error("no staff on session - PIN required");

  const tableNumber =
    input.tabType === "takeout"
      ? null
      : normalizeTableNumber(input.tableNumber);
  if (tableNumber !== null && tableNumber > input.session.tableCount) {
    throw new Error(
      `table ${tableNumber} is outside the configured ${input.session.tableCount} tables`,
    );
  }

  const draft: TabRecord = {
    id: `tab-${crypto.randomUUID()}`,
    label: tableNumber === null ? TAKEOUT_LABEL : tableLabelForNumber(tableNumber),
    status: "open",
    tabType: input.tabType,
    tableNumber,
    guestName,
    customerName: guestName,
    guestCount: input.guestCount ?? null,
    lines: [],
    companyId: input.session.companyId,
    userId: input.session.userId,
    staffId: input.session.staffId,
    terminalId: input.session.terminalId,
    locationId: input.session.locationId,
    openedAt: new Date().toISOString(),
  };
  return pos.upsertTab(draft);
}

export interface TabGroups {
  byTable: Map<number, TabRecord[]>;
  takeout: TabRecord[];
}

export function groupTabsByTable(openTabs: TabRecord[]): TabGroups {
  const byTable = new Map<number, TabRecord[]>();
  const takeout: TabRecord[] = [];
  for (const tab of openTabs) {
    const number = tabTableNumber(tab);
    if (number === null) {
      takeout.push(tab);
      continue;
    }
    const list = byTable.get(number) ?? [];
    list.push(tab);
    byTable.set(number, list);
  }
  for (const list of byTable.values()) {
    list.sort((a, b) => a.openedAt.localeCompare(b.openedAt));
  }
  takeout.sort((a, b) => a.openedAt.localeCompare(b.openedAt));
  return { byTable, takeout };
}

export interface SyncOpenTabInput {
  tab: TabRecord;
  session: Session;
  lines: CartLine[];
  orderDiscount?: OrderDiscount | null;
}

export interface SyncOpenTabResult {
  tab: TabRecord;
  synced: boolean;
  changed: boolean;
}

export async function syncOpenTab(input: SyncOpenTabInput): Promise<SyncOpenTabResult> {
  const { tab, session, lines, orderDiscount } = input;
  if (!isOpenTab(tab) || !sameTabScope(tab, session)) {
    return { tab, synced: false, changed: false };
  }
  const nextOrderDiscount = orderDiscount !== undefined ? orderDiscount : (tab.orderDiscount ?? null);
  const changed =
    JSON.stringify(tab.lines) !== JSON.stringify(lines) ||
    JSON.stringify(tab.orderDiscount ?? null) !== JSON.stringify(nextOrderDiscount);
  if (!changed) return { tab, synced: true, changed: false };
  const saved = await pos.upsertTab({ ...tab, lines, orderDiscount: nextOrderDiscount, status: "open" });
  return { tab: saved, synced: true, changed: true };
}

export interface PayTabInput {
  tab: TabRecord;
  session: Session;
  lines: CartLine[];
  tipCents: number;
  paymentType: PaymentType;
  rates: TaxRate[];
  orderDiscount?: OrderDiscount | null;
}

export interface PayTabResult {
  sale: SaleRecord;
  tab: TabRecord;
}

/** Paying one tab freezes only that tab; other tabs on the same table stay
 * open and the table remains occupied until the last one is paid. */
export async function payTab(input: PayTabInput): Promise<PayTabResult> {
  await assertLeaseActive();
  const { tab, session, lines, tipCents, paymentType, rates, orderDiscount } = input;
  const staffId = session.staffId;
  if (!staffId) throw new Error("no staff on session - PIN required");
  if (!isOpenTab(tab) || !sameTabScope(tab, session)) {
    throw new Error(`cannot pay tab ${tab.label} from another scope`);
  }
  const effectiveOrderDiscount = orderDiscount !== undefined ? orderDiscount : (tab.orderDiscount ?? null);
  const sale = await commitSale({
    lines,
    tipCents,
    paymentType,
    session,
    rates,
    tabId: tab.id,
    orderDiscount: effectiveOrderDiscount,
  });
  const updatedTab: TabRecord = {
    ...tab,
    lines,
    orderDiscount: effectiveOrderDiscount,
    status: "paid",
    saleId: sale.id,
    closedAt: sale.createdAt,
  };
  const savedTab = await pos.upsertTab(updatedTab);
  return { sale, tab: savedTab };
}

/** Other open tabs on the same table+type as `active` (move/merge destinations). */
export function siblingOpenTabs(openTabs: TabRecord[], active: TabRecord): TabRecord[] {
  return openTabs.filter(
    (tab) =>
      tab.id !== active.id &&
      tab.status === "open" &&
      tab.tabType === active.tabType &&
      (tab.tableNumber ?? null) === (active.tableNumber ?? null),
  );
}

export interface MoveTabLineInput {
  sourceTabId: string;
  destinationTabId: string;
  lineId: string;
  quantity: number;
  staffId: string;
}

/** Move part/all of a line to another open tab on the same table (one Rust tx). */
export async function moveTabLine(input: MoveTabLineInput) {
  await assertLeaseActive();
  return pos.moveTabLine(input);
}

export interface MergeTabsInput {
  sourceTabId: string;
  destinationTabId: string;
  staffId: string;
}

/** Fold the source tab into the destination tab (one Rust tx; source → merged). */
export async function mergeTabs(input: MergeTabsInput) {
  await assertLeaseActive();
  return pos.mergeTabs(input);
}

/**
 * Client-side preview of a merge (destination discount setup wins): merged total
 * after dropping the source order discount and stripping source line discounts
 * that conflict with the destination order discount. Display-only — Rust is truth.
 */
export function mergePreview(
  source: TabRecord,
  destination: TabRecord,
  rates: TaxRate[],
): { totalCents: number; droppedCents: number } {
  let droppedCents = 0;
  const sourceGross = saleTotals(source.lines, rates, 0, null).grossSubtotalCents;
  if (source.orderDiscount && !source.lines.some((l) => l.discount)) {
    droppedCents += orderDiscountCentsFor(sourceGross, source.orderDiscount);
  }
  const destinationOrder = destination.orderDiscount ?? null;
  const mergedLines = [...destination.lines, ...source.lines].map((line) => {
    if (line.discount && destinationOrder) {
      droppedCents += lineDiscountCents(line);
      return { ...line, discount: undefined };
    }
    return line;
  });
  const totalCents = saleTotals(mergedLines, rates, 0, destinationOrder).totalCents;
  return { totalCents, droppedCents };
}

/** Manager void of a non-empty tab: voided status + one void reversal
 * (subtotal + estimated tax) in a single Rust transaction. */
export async function voidTab(
  tab: TabRecord,
  amountCents: number,
  reason: string,
  staffId: string,
): Promise<TabRecord> {
  await assertLeaseActive();
  return pos.voidTab(tab.id, reason, amountCents, staffId);
}

/** Empty tabs may be discarded by any staff; no reversal is created. */
export async function cancelTab(tab: TabRecord): Promise<TabRecord> {
  await assertLeaseActive();
  return pos.cancelTab(tab.id);
}
