import type { InventoryItem } from "@/lib/types";

export interface ReceiveLineInput {
  /** Quantity entered in the purchase unit (or stock unit if none set). */
  purchaseQty: number;
  /** Invoice price for ONE purchase unit, in cents. */
  invoiceCostCents: number;
}

export interface ReceiveLineResult {
  /** Quantity to add, in stock units. */
  stockQty: number;
  /** Unit shown to the cashier for this line. */
  displayUnit: string;
  /** New unit cost in cents (per stock unit). */
  unitCostCents: number;
}

/**
 * Convert one receiving line to stock units + unit cost.
 * - Item with a purchase unit: qty is in purchase units, cost is per
 *   purchase unit -> divide by the conversion factor.
 * - Item without: qty/cost are already in stock-unit terms.
 */
export function receiveLineToStock(
  item: Pick<InventoryItem, "unit" | "purchaseUnit" | "purchaseToStock">,
  input: ReceiveLineInput,
): ReceiveLineResult {
  const { purchaseQty, invoiceCostCents } = input;
  if (!Number.isFinite(purchaseQty) || purchaseQty <= 0) {
    throw new Error("Quantity must be greater than zero");
  }
  if (!Number.isFinite(invoiceCostCents) || invoiceCostCents < 0) {
    throw new Error("Cost must be zero or more");
  }
  const factor = item.purchaseUnit ? (item.purchaseToStock ?? 0) : 0;
  if (item.purchaseUnit && !(factor > 0)) {
    throw new Error("Item is missing its purchase conversion");
  }
  if (item.purchaseUnit) {
    const f = item.purchaseToStock as number;
    return {
      stockQty: purchaseQty * f,
      displayUnit: item.purchaseUnit,
      unitCostCents: Math.round(invoiceCostCents / f),
    };
  }
  return { stockQty: purchaseQty, displayUnit: item.unit, unitCostCents: Math.round(invoiceCostCents) };
}
