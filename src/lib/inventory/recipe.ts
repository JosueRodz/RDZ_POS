import type { InventoryItem, Recipe } from "@/lib/types";

export function recipeCostCents(recipe: Recipe, stockById: Record<string, InventoryItem>): number | null {
  if (recipe.lines.length === 0) return null;
  let total = 0;
  for (const line of recipe.lines) {
    const stock = stockById[line.stockItemId];
    if (!stock) return null;
    total += Math.round(line.quantity * stock.unitCostCents);
  }
  return total;
}

export function marginCents(priceCents: number, recipeCost: number | null): number | null {
  if (recipeCost === null) return null;
  return priceCents - recipeCost;
}

/** Theoretical usage per stock item from sales × recipes. */
export function theoreticalUsage(
  sales: { items: { catalogItemId: string; quantity: number }[] }[],
  recipes: Record<string, Recipe>
): Record<string, number> {
  const usage: Record<string, number> = {};
  for (const sale of sales) {
    for (const line of sale.items) {
      const recipe = recipes[line.catalogItemId];
      if (!recipe) continue;
      for (const rl of recipe.lines) {
        usage[rl.stockItemId] = (usage[rl.stockItemId] ?? 0) + rl.quantity * line.quantity;
      }
    }
  }
  return usage;
}
