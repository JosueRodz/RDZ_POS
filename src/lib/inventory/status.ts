import type { InventoryItem } from "@/lib/types";

export type StockStatus = "critical" | "low" | "stable";

/** Negative stock is Critical; at or below the minimum threshold is Low. */
export function stockStatus(item: InventoryItem): StockStatus {
  if (item.quantity < 0) return "critical";
  if (item.quantity <= item.minThreshold) return "low";
  return "stable";
}

export const STOCK_STATUS_LABEL: Record<StockStatus, string> = {
  critical: "Critical",
  low: "Low Stock",
  stable: "Stable",
};

export function stockStatusClasses(status: StockStatus): string {
  switch (status) {
    case "critical":
      return "inline-flex items-center px-2.5 py-1 rounded-full bg-red-50 text-red-700 text-xs font-bold border border-red-100 shadow-sm";
    case "low":
      return "inline-flex items-center px-2.5 py-1 rounded-full bg-orange-100 text-orange-700 text-xs font-bold border border-orange-200 shadow-sm";
    case "stable":
      return "inline-flex items-center px-2.5 py-1 rounded-full bg-green-50 text-green-700 text-xs font-bold border border-green-100 shadow-sm";
  }
}

export function formatQuantity(value: number, locale: "en" | "es"): string {
  return new Intl.NumberFormat(locale === "es" ? "es-PR" : "en-US", {
    maximumFractionDigits: 3,
  }).format(value);
}
