import { lineDiscountCents, orderDiscountCentsFor, subtotalCents } from "@/lib/money";
import type { SaleRecord } from "@/lib/types";

export interface DiscountBucket {
  key: string;
  label: string;
  amountCents: number;
  count: number;
}

export interface DiscountSummary {
  totalCents: number;
  byReason: DiscountBucket[];
  byStaff: DiscountBucket[];
}

export function aggregateDiscounts(sales: SaleRecord[]): DiscountSummary {
  const byReason = new Map<string, DiscountBucket>();
  const byStaff = new Map<string, DiscountBucket>();
  let totalCents = 0;

  const add = (map: Map<string, DiscountBucket>, key: string, label: string, amountCents: number, staffId: string) => {
    const cur = map.get(key);
    if (cur) {
      cur.amountCents += amountCents;
      cur.count += 1;
    } else {
      map.set(key, { key, label, amountCents, count: 1 });
    }
    void staffId;
  };

  for (const sale of sales) {
    const lineEntries = sale.items.filter((l) => l.discount);
    if (lineEntries.length > 0) {
      for (const line of lineEntries) {
        const amt = lineDiscountCents(line);
        if (amt <= 0) continue;
        totalCents += amt;
        const label = line.discount!.reasonText || "line";
        add(byReason, `line:${label}`, label, amt, line.discount!.appliedBy);
        add(byStaff, line.discount!.appliedBy, line.discount!.appliedBy, amt, line.discount!.appliedBy);
      }
      continue;
    }
    if (sale.orderDiscount) {
      const amt = orderDiscountCentsFor(subtotalCents(sale.items), sale.orderDiscount);
      if (amt <= 0) continue;
      totalCents += amt;
      add(byReason, `order:${sale.orderDiscount.code}`, sale.orderDiscount.code, amt, sale.orderDiscount.appliedBy);
      add(byStaff, sale.orderDiscount.appliedBy, sale.orderDiscount.appliedBy, amt, sale.orderDiscount.appliedBy);
    }
  }

  const sortDesc = (a: DiscountBucket, b: DiscountBucket) => b.amountCents - a.amountCents;
  return {
    totalCents,
    byReason: [...byReason.values()].sort(sortDesc),
    byStaff: [...byStaff.values()].sort(sortDesc),
  };
}
