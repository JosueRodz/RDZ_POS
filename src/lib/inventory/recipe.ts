import type { Recipe } from "@/lib/types";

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
