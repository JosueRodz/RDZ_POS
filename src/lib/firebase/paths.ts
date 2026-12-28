export const COMPANIES_COLLECTION = "companies";

export const POS_COLLECTIONS = {
  sales: "posSales",
  reversals: "posReversals",
  tabs: "posTabs",
  closeouts: "posCloseouts",
  catalog: "posCatalog",
  catalogLinks: "posCatalogLinks",
  recipes: "posRecipes",
  staff: "posStaff",
  invoiceLinks: "posInvoiceLinks",
  invoices: "invoices",
  expenses: "expenses",
  settings: "posSettings",
  categories: "posCategories",
  inventory: "posInventory",
  stockMovements: "posStockMovements",
  reservations: "posReservations",
} as const;

export type PosCollectionName =
  (typeof POS_COLLECTIONS)[keyof typeof POS_COLLECTIONS];

export function companyCollection(companyId: string, name: string): string {
  return `${COMPANIES_COLLECTION}/${companyId}/${name}`;
}

/** Per-location operational collection path (Phase 2 writers' target). */
export function locationCollection(companyId: string, locationId: string, name: string): string {
  return `${COMPANIES_COLLECTION}/${companyId}/locations/${locationId}/${name}`;
}
