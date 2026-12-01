import type { InventoryItem } from "@/lib/types";

export interface OrderLine {
  itemId: string;
  name: string;
  unit: string;
  supplier: string | null;
  onHand: number;
  par: number;
  /** Suggested order = par - onHand, clamped at zero, rounded to 2dp. */
  suggested: number;
}

export interface SupplierGroup {
  supplier: string | null;
  lines: OrderLine[];
}

/** Active items below par, grouped by supplier (null supplier last). */
export function buildOrderList(items: InventoryItem[]): SupplierGroup[] {
  const lines: OrderLine[] = [];
  for (const item of items) {
    if (!item.active || !(item.parLevel > 0)) continue;
    if (item.quantity >= item.parLevel) continue;
    const suggested = Math.max(0, Math.round((item.parLevel - item.quantity) * 100) / 100);
    lines.push({
      itemId: item.id,
      name: item.name,
      unit: item.unit,
      supplier: item.supplier ?? null,
      onHand: item.quantity,
      par: item.parLevel,
      suggested,
    });
  }
  const groups = new Map<string | null, OrderLine[]>();
  for (const line of lines) {
    const list = groups.get(line.supplier) ?? [];
    list.push(line);
    groups.set(line.supplier, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => {
      if (a === null) return 1;
      if (b === null) return -1;
      return a.localeCompare(b);
    })
    .map(([supplier, groupLines]) => ({
      supplier,
      lines: groupLines.sort((x, y) => x.name.localeCompare(y.name)),
    }));
}

export function belowParCount(items: InventoryItem[]): number {
  return items.filter((i) => i.active && i.parLevel > 0 && i.quantity < i.parLevel).length;
}
