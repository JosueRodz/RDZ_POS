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

export type DiscountKind = "percent" | "fixed";

export interface LineDiscount {
  kind: DiscountKind;
  /** Percentage points (e.g. 10 = 10%) when kind is "percent". */
  percent?: number | null;
  /** Cents when kind is "fixed". */
  fixedCents?: number | null;
  /** Computed snapshot in cents; saleTotals recomputes live from kind/value with the 50% cap. */
  amountCents: number;
  /** Required free-text reason (manager-entered). */
  reasonText: string;
  /** Manager staff id who approved (PIN verified). */
  appliedBy: string;
}

export type OrderDiscountSource = "promo" | "staff_meal" | "manual";
export type ManualOrderCode = "comp" | "loyalty" | "error" | "other";

export interface OrderDiscount {
  kind: DiscountKind;
  percent?: number | null;
  fixedCents?: number | null;
  amountCents: number;
  source: OrderDiscountSource;
  /** Promo code word, "staff_meal", or a ManualOrderCode. */
  code: string;
  promoId?: string | null;
  /** Cashier (promo/staff meal) or manager (manual) staff id. */
  appliedBy: string;
  note?: string | null;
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
  /** Kitchen ticket already fired for this line (tab lifecycle only). */
  fired?: boolean;
  discount?: LineDiscount | null;
}

export interface SaleRecord {
  id: string;
  companyId: string;
  userId: string;
  staffId: string;
  terminalId: string;
  locationId: string;
  items: CartLine[];
  /** Net subtotal after all discounts, before tax/tip. */
  subtotalCents: number;
  taxes: TaxLine[];
  tipCents: number;
  totalCents: number;
  paymentType: PaymentType;
  tabId?: string;
  createdAt: string;
  orderDiscount?: OrderDiscount | null;
}

export type ReversalType = "void" | "refund" | "payout";

export type RefundReasonCode = "wrong_order" | "quality" | "duplicate_charge" | "complaint" | "other";

export interface ReversalRecord {
  id: string;
  saleId?: string;
  type: ReversalType;
  /** For refunds: a RefundReasonCode. For voids: free-text void reason. */
  reason?: string;
  amountCents: number;
  companyId: string;
  userId: string;
  staffId: string;
  terminalId: string;
  locationId: string;
  createdAt: string;
  /** Refund breakdown (server-computed pro-rata; null for voids/payouts). */
  subtotalCents?: number | null;
  taxCents?: number | null;
  tipCents?: number | null;
  note?: string | null;
}

export type TabStatus = "open" | "paid" | "voided" | "cancelled" | "merged";
export type TabType = "dine_in" | "takeout";

export interface TabRecord {
  id: string;
  label: string;
  customerName?: string;
  tableNumber?: number | null;
  tabType?: TabType;
  guestName?: string;
  guestCount?: number | null;
  status: TabStatus;
  lines: CartLine[];
  orderDiscount?: OrderDiscount | null;
  saleId?: string;
  companyId: string;
  userId: string;
  staffId: string;
  terminalId: string;
  locationId: string;
  openedAt: string;
  closedAt?: string;
  mergedIntoTabId?: string | null;
}

/** Result of move-tab-line / merge-tabs commands: both tabs after the operation. */
export interface TabMoveResult {
  source: TabRecord;
  destination: TabRecord;
}

/** Customer receipt logo state (original stored locally; preview is a data URL). */
export interface ReceiptLogoInfo {
  hasLogo: boolean;
  previewDataUrl: string | null;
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
  priceCents: number;
  sort?: number;
}

export interface CatalogItem {
  id: string;
  name: string;
  priceCents: number;
  taxable: boolean;
  categoryId?: string;
  station?: "kitchen" | "bar";
  status: "active" | "inactive";
  manual86?: boolean;
  modifiers: CatalogModifier[];
  /** Alias for serde camelCase mapping of Rust manual_86 */
  manual_86?: boolean;
}

export interface RecipeLine {
  stockItemId: string;
  quantity: number;
  usageUnit?: string | null;
}

export interface Recipe {
  catalogItemId: string;
  lines: RecipeLine[];
  updatedAt: number;
}

export interface Category {
  id: string;
  name: string;
  sort: number;
  createdAt: number;
  updatedAt: number;
}

export const INVENTORY_UNITS = ["pcs", "kg", "g", "L", "mL", "box"] as const;
export type InventoryUnit = (typeof INVENTORY_UNITS)[number];

export const STOCK_MOVEMENT_KINDS = ["add", "remove", "waste", "sale", "count-adjustment"] as const;
export type StockMovementKind = (typeof STOCK_MOVEMENT_KINDS)[number];

export interface SupplierAlias {
  productName: string;
  sku?: string | null;
  normalized: string;
}

export interface InventoryItem {
  id: string;
  sku?: string | null;
  name: string;
  categoryId?: string | null;
  unit: InventoryUnit;
  quantity: number;
  minThreshold: number;
  active: boolean;
  unitCostCents: number;
  parLevel: number;
  purchaseUnit?: string | null;
  purchaseToStock?: number | null;
  usageUnit?: string | null;
  supplier?: string | null;
  supplierAliases?: SupplierAlias[];
  createdAt: number;
  updatedAt: number;
}

export interface CatalogStockLink {
  catalogItemId: string;
  stockItemId: string;
  qty: number;
  updatedAt: number;
}

export interface StockMovement {
  id: string;
  itemId: string;
  kind: StockMovementKind;
  quantity: number;
  unit: InventoryUnit;
  reason: string;
  note?: string | null;
  staffId?: string | null;
  unitCostCents: number;
  vendor?: string | null;
  expenseCategory?: string | null;
  expenseId?: string | null;
  pendingReceivingId?: string | null;
  createdAt: string;
}

export type PendingReceivingStatus = "pending" | "confirmed" | "rejected";

export interface PendingReceivingLine {
  receiptDescription: string;
  sku?: string | null;
  stockItemId?: string | null;
  matchFlag: "matched" | "unmatched" | "ambiguous";
  receiptQty: number;
  receiptUnit: string;
  convertedQty: number;
  unitCostCents: number;
  lineTotalCents: number;
  lineTaxCents: number;
}

export interface PendingReceiving {
  id: string;
  companyId: string;
  locationId: string;
  supplierName: string;
  customVendorId?: string | null;
  invoiceNumber?: string | null;
  invoiceDate?: string | null;
  status: PendingReceivingStatus;
  lines: PendingReceivingLine[];
  subtotalCents: number;
  taxCents: number;
  grandTotalCents: number;
  fingerprint: string;
  submittedByKeyId?: string | null;
  submittedByKeyName?: string | null;
  submittedAt: number;
  confirmedBy?: string | null;
  confirmedAt?: number | null;
  expenseId?: string | null;
  movementIds: string[];
  createdAt: number;
  updatedAt: number;
}

export const RESERVATION_STATUSES = [
  "booked",
  "seated",
  "cancelled",
  "no-show",
] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

export interface ReservationRecord {
  id: string;
  tableNumber: number;
  guestName: string;
  partySize: number;
  reservedAt: string;
  notes?: string | null;
  status: ReservationStatus;
  createdBy?: string | null;
  updatedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type StaffRole = "manager" | "cashier";

export interface StaffRecord {
  id: string;
  name: string;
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

export const PRINT_JOB_KINDS = ["kitchen", "zreport", "receipt", "test"] as const;
export type PrintJobKind = (typeof PRINT_JOB_KINDS)[number];

export type PrintJobStatus = "pending" | "sending" | "sent" | "failed" | "canceled";

export interface PrintJob {
  id: string;
  kind: PrintJobKind;
  text: string;
  status: PrintJobStatus;
  attempts: number;
  nextRetryAt?: number | null;
  lastError?: string | null;
  refId?: string | null;
  createdAt: number;
}

export interface PrinterConfig {
  host: string;
  port: number;
  width: number;
  /** Print the receipt logo bitmap. Default true; missing raster support skips silently. */
  logoBitmap?: boolean;
  /** Latin-1 code page (accents as-written). Default false = safe ASCII sanitize. */
  latin1?: boolean;
  /** Inverse print for kitchen notes. Default true; `!!` prefix always kept. */
  inverse?: boolean;
}

export interface InventoryValuation {
  inventoryValueCents: number;
  purchasesValueCents: number;
  wasteValueCents: number;
}

export interface CountLine {
  itemId: string;
  quantity: number;
  unitCostCents: number;
  lineValueCents: number;
}

export interface InventoryCount {
  id: string;
  periodStart: string;
  periodEnd: string;
  openingValueCents: number;
  purchasesValueCents: number;
  wasteValueCents: number;
  closingValueCents: number;
  cogsCents: number;
  counted: CountLine[];
  staffId?: string | null;
  expenseId?: string | null;
  createdAt: number;
}
