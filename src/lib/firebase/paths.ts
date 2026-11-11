export const COMPANIES_COLLECTION = "companies";

export const POS_COLLECTIONS = {
  sales: "posSales",
  reversals: "posReversals",
  tabs: "posTabs",
  closeouts: "posCloseouts",
  catalog: "posCatalog",
  terminals: "posTerminals",
  locations: "posLocations",
  staff: "posStaff",
  dailySummaries: "posDailySummaries",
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

export function companyDoc(
  companyId: string,
  name: string,
  docId: string,
): string {
  return `${COMPANIES_COLLECTION}/${companyId}/${name}/${docId}`;
}
