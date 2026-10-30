export type Locale = "en" | "es";

export type PaymentType = "cash" | "card" | "ath_movil";

export interface TaxLine {
  name: string;
  percentage: number;
  amountCents: number;
}

export interface CartLineModifier {
  id: string;
  name: string;
  priceCents: number;
}

export interface CartLine {
  id: string;
  catalogItemId: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
  taxable: boolean;
  modifiers: CartLineModifier[];
  note?: string;
}

export interface SaleRecord {
  id: string;
  companyId: string;
  userId: string;
  staffId: string;
  terminalId: string;
  locationId: string;
  items: CartLine[];
  subtotalCents: number;
  taxes: TaxLine[];
  tipCents: number;
  totalCents: number;
  paymentType: PaymentType;
  tabId?: string;
  createdAt: string;
}

export type ReversalType = "void" | "refund" | "payout";

export interface ReversalRecord {
  id: string;
  saleId?: string;
  type: ReversalType;
  reason?: string;
  amountCents: number;
  companyId: string;
  userId: string;
  staffId: string;
  terminalId: string;
  locationId: string;
  createdAt: string;
}

export interface TabRecord {
  id: string;
  label: string;
  customerName?: string;
  status: "open" | "paid";
  lines: CartLine[];
  saleId?: string;
  companyId: string;
  userId: string;
  staffId: string;
  terminalId: string;
  locationId: string;
  openedAt: string;
  closedAt?: string;
}

export interface CloseoutRecord {
  id: string;
  businessDate: string;
  cashCountCents: number;
  totalsByPayment: Record<PaymentType, number>;
  salesCount: number;
  reversalsCount: number;
  companyId: string;
  userId: string;
  staffId: string;
  terminalId: string;
  locationId: string;
  createdAt: string;
}

export interface CatalogModifier {
  id: string;
  name: string;
  nameEs?: string;
  priceCents: number;
  sort?: number;
}

export interface CatalogItem {
  id: string;
  name: string;
  nameEs?: string;
  priceCents: number;
  taxable: boolean;
  categoryId?: string;
  station?: "kitchen" | "bar";
  status: "active" | "inactive";
  modifiers: CatalogModifier[];
}

export type StaffRole = "manager" | "cashier";

export interface StaffRecord {
  id: string;
  name: string;
  pinHash: string;
  role: StaffRole;
  active: boolean;
  pinSet: boolean;
}

export interface StaffUpsert {
  id?: string | null;
  name: string;
  pin?: string | null;
  role: StaffRole;
  active: boolean;
}

export type OutboxStatus = "pending" | "synced" | "failed";

export interface OutboxEntry {
  id: number;
  entityType: string;
  entityId: string;
  idempotencyKey: string;
  payload: string;
  status: OutboxStatus;
  attempts: number;
  nextRetryAt?: number;
  lastError?: string;
  createdAt: string;
}

export interface InvoiceLink {
  saleId: string;
  invoiceId: string;
  companyId: string;
  userId: string;
  terminalId: string;
  locationId: string;
  createdAt: string;
}
