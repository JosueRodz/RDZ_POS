import { pos } from "@/lib/tauri";
import type { CatalogItem, InventoryItem } from "@/lib/types";

export const DEMO_CATALOG: CatalogItem[] = [
  {
    id: "demo-burger",
    name: "Burger",
    priceCents: 1295,
    taxable: true,
    categoryId: "mains",
    station: "kitchen",
    status: "active",
    modifiers: [
      { id: "demo-burger-cheese", name: "Extra cheese", priceCents: 150, sort: 0 },
      { id: "demo-burger-bacon", name: "Bacon", priceCents: 200, sort: 1 },
    ],
  },
  {
    id: "demo-pizza",
    name: "Pizza (whole)",
    priceCents: 1895,
    taxable: true,
    categoryId: "mains",
    station: "kitchen",
    status: "active",
    modifiers: [
      { id: "demo-pizza-pepperoni", name: "Pepperoni", priceCents: 250, sort: 0 },
      { id: "demo-pizza-veggie", name: "Veggie", priceCents: 200, sort: 1 },
    ],
  },
  {
    id: "demo-arepa",
    name: "Arepas (3)",
    priceCents: 895,
    taxable: true,
    categoryId: "starters",
    station: "kitchen",
    status: "active",
    modifiers: [],
  },
  {
    id: "demo-plantains",
    name: "Fried plantains",
    priceCents: 695,
    taxable: true,
    categoryId: "starters",
    station: "kitchen",
    status: "active",
    modifiers: [{ id: "demo-plantains-cheese", name: "Add cheese", priceCents: 100, sort: 0 }],
  },
  {
    id: "demo-coffee",
    name: "Coffee",
    priceCents: 250,
    taxable: false,
    categoryId: "drinks",
    station: "bar",
    status: "active",
    modifiers: [{ id: "demo-coffee-milk", name: "With milk", priceCents: 50, sort: 0 }],
  },
  {
    id: "demo-soda",
    name: "Soda",
    priceCents: 350,
    taxable: true,
    categoryId: "drinks",
    station: "bar",
    status: "active",
    modifiers: [],
  },
  {
    id: "demo-water",
    name: "Bottled water",
    priceCents: 200,
    taxable: false,
    categoryId: "drinks",
    station: "bar",
    status: "active",
    modifiers: [],
  },
  {
    id: "demo-flan",
    name: "Flan",
    priceCents: 595,
    taxable: true,
    categoryId: "desserts",
    station: "kitchen",
    status: "active",
    modifiers: [],
  },
];

/** Dev-mode convenience: seed a demo menu the first time the register opens
 * with an empty local catalog. Online terminals get the catalog via sync (M5). */
export async function seedDemoCatalogIfEmpty(): Promise<void> {
  const existing = await pos.listCatalog(false);
  if (existing.length > 0) return;
  for (const item of DEMO_CATALOG) {
    await pos.upsertCatalogItem(item);
  }
}

export const DEMO_INVENTORY: Omit<
  InventoryItem,
  "createdAt" | "updatedAt" | "unitCostCents" | "parLevel"
>[] = [
  {
    id: "inv-beans",
    sku: "BEAN-001",
    name: "Coffee beans",
    categoryId: "drinks",
    unit: "kg",
    quantity: 4.2,
    minThreshold: 1,
    active: true,
  },
  {
    id: "inv-milk",
    sku: "MILK-1L",
    name: "Milk",
    categoryId: "drinks",
    unit: "L",
    quantity: 6,
    minThreshold: 8,
    active: true,
  },
  {
    id: "inv-flour",
    sku: "FLR-25",
    name: "Wheat flour",
    categoryId: "mains",
    unit: "kg",
    quantity: 18,
    minThreshold: 5,
    active: true,
  },
  {
    id: "inv-cheese",
    sku: "CHS-BOX",
    name: "Mozzarella blocks",
    categoryId: "mains",
    unit: "box",
    quantity: 2,
    minThreshold: 3,
    active: true,
  },
  {
    id: "inv-avocado",
    sku: "AVOC-001",
    name: "Hass avocados",
    categoryId: "starters",
    unit: "pcs",
    quantity: -3,
    minThreshold: 10,
    active: true,
  },
];

/** Dev-mode convenience: seed a demo stock list the first time the Inventory
 * screen opens with an empty local inventory. */
export async function seedDemoInventoryIfEmpty(): Promise<void> {
  const existing = await pos.listInventory(false);
  if (existing.length > 0) return;
  for (const item of DEMO_INVENTORY) {
    await pos.upsertInventoryItem({ ...item, unitCostCents: 0, parLevel: 0, createdAt: 0, updatedAt: 0 });
  }
}
