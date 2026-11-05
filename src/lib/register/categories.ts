import { pos } from "@/lib/tauri";
import type { Category } from "@/lib/types";

export function humanizeCategoryId(id: string): string {
  return id
    .replace(/^(cat|category)-/i, "")
    .replace(/[-_]+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Load the category table, seeding it from distinct catalog categoryIds when
 * the terminal has not created any categories yet. */
export async function loadCategoriesWithSeed(): Promise<Category[]> {
  const existing = await pos.listCategories();
  if (existing.length > 0) return existing;

  const items = await pos.listCatalog(false);
  const ids = [...new Set(items.map((item) => item.categoryId).filter(Boolean))] as string[];
  if (ids.length === 0) return [];

  const created: Category[] = [];
  for (const [index, id] of ids.sort().entries()) {
    created.push(
      await pos.upsertCategory({
        id,
        name: humanizeCategoryId(id),
        sort: index,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
  }
  return created;
}
