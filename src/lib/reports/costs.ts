import type { InventoryCount } from "@/lib/types";
import {
  addDaysToDateKey,
  dateKeyInTimezone,
  startOfDayInTimezone,
  zonedMidnightForKey,
} from "@/lib/time/locationTz";

export interface WasteMovementIn {
  kind: string;
  itemId: string;
  quantity: number;
  unit: string;
  unitCostCents: number;
}

export interface PurchaseMovementIn {
  kind: string;
  quantity: number;
  unitCostCents: number;
  vendor: string | null;
}

export interface CostMovementIn {
  kind: string;
  quantity: number;
  unitCostCents: number;
  createdAt: string;
}

export interface CogsInput {
  openingCents: number;
  purchasesCents: number;
  closingCents: number;
  wasteCents: number;
}

/** usage = opening + purchases − closing − waste. Never below zero. */
export function cogsForRange(input: CogsInput): number {
  return Math.max(0, Math.round(input.openingCents + input.purchasesCents - input.closingCents - input.wasteCents));
}

/** Most recent count at or before a timestamp (ISO strings compare). */
export function closingBefore(counts: Pick<InventoryCount, "periodEnd" | "closingValueCents">[], atOrBeforeIso: string): number {
  let best: { end: string; value: number } | null = null;
  for (const c of counts) {
    if (c.periodEnd <= atOrBeforeIso && (best === null || c.periodEnd > best.end)) {
      best = { end: c.periodEnd, value: c.closingValueCents };
    }
  }
  return best?.value ?? 0;
}

export interface WasteLine {
  itemId: string;
  quantity: number;
  unit: string;
  valueCents: number;
}

/** Waste in a period, newest totals first; value = qty × unit cost. */
export function topWasted(movements: WasteMovementIn[], limit = 5): { totalCents: number; lines: (WasteLine & { name: string })[]; byItem: WasteLine[] } {
  const byId = new Map<string, WasteLine>();
  let total = 0;
  for (const m of movements) {
    if (m.kind !== "waste") continue;
    const value = Math.round(m.quantity * m.unitCostCents);
    total += value;
    const cur = byId.get(m.itemId) ?? { itemId: m.itemId, quantity: 0, unit: m.unit, valueCents: 0 };
    cur.quantity += m.quantity;
    cur.valueCents += value;
    byId.set(m.itemId, cur);
  }
  const lines = [...byId.values()]
    .map((l) => ({ ...l, name: l.itemId }))
    .sort((a, b) => b.valueCents - a.valueCents)
    .slice(0, limit);
  return { totalCents: total, lines, byItem: [...byId.values()] };
}

export interface SupplierLine {
  vendor: string | null;
  valueCents: number;
  lines: number;
}

/** Purchases (kind add) grouped by vendor, biggest first. */
export function purchasesBySupplier(movements: PurchaseMovementIn[]): { totalCents: number; suppliers: SupplierLine[] } {
  const byVendor = new Map<string | null, { valueCents: number; lines: number }>();
  let total = 0;
  for (const m of movements) {
    if (m.kind !== "add") continue;
    const value = Math.round(m.quantity * m.unitCostCents);
    total += value;
    const cur = byVendor.get(m.vendor) ?? { valueCents: 0, lines: 0 };
    cur.valueCents += value;
    cur.lines += 1;
    byVendor.set(m.vendor, cur);
  }
  const suppliers: SupplierLine[] = [...byVendor.entries()]
    .map(([vendor, v]) => ({ vendor, valueCents: v.valueCents, lines: v.lines }))
    .sort((a, b) => b.valueCents - a.valueCents);
  return { totalCents: total, suppliers };
}

export type RangeKey = "today" | "7d" | "30d" | "month";

export interface DayBucket {
  label: string;
  fullLabel: string;
  revenue: number;
  cost: number;
}

/** Daily buckets aligned with the sales trend: cost = purchases + waste. */
export function bucketRangeDays(
  range: RangeKey,
  now: Date,
  timeZone?: string | null,
): { start: Date; end: Date; label: string; fullLabel: string }[] {
  const out: { start: Date; end: Date; label: string; fullLabel: string }[] = [];
  const tzOptions = timeZone ? { timeZone } : undefined;
  if (range === "today") {
    const dayStart = startOfDayInTimezone(now, timeZone);
    for (const hour of [0, 4, 8, 12, 16, 20]) {
      const start = new Date(dayStart.getTime() + hour * 3_600_000);
      const end = new Date(start.getTime() + 4 * 3_600_000);
      const label = start.toLocaleTimeString("en", { hour: "numeric", ...tzOptions });
      out.push({ start, end, label, fullLabel: `${label} - ${end.toLocaleTimeString("en", { hour: "numeric", ...tzOptions })}` });
    }
    return out;
  }
  const todayKey = dateKeyInTimezone(now, timeZone);
  let cursorKey =
    range === "month"
      ? `${todayKey.slice(0, 7)}-01`
      : addDaysToDateKey(todayKey, range === "7d" ? -6 : -29);
  while (zonedMidnightForKey(cursorKey, timeZone) <= now) {
    const cursor = zonedMidnightForKey(cursorKey, timeZone);
    const next = zonedMidnightForKey(addDaysToDateKey(cursorKey, 1), timeZone);
    const label = cursor.toLocaleDateString("en", { month: "short", day: "numeric", ...tzOptions });
    out.push({ start: cursor, end: next, label, fullLabel: cursor.toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric", ...tzOptions }) });
    cursorKey = addDaysToDateKey(cursorKey, 1);
  }
  return out;
}

export function costInBucket(
  movements: CostMovementIn[],
  start: Date,
  end: Date,
): number {
  let sum = 0;
  for (const m of movements) {
    if (m.kind !== "add" && m.kind !== "waste") continue;
    const at = new Date(m.createdAt);
    if (Number.isNaN(at.getTime()) || at < start || at >= end) continue;
    sum += Math.round(m.quantity * m.unitCostCents);
  }
  return sum;
}
