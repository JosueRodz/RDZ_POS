import { invoke } from "@tauri-apps/api/core";
import type {
  CatalogItem,
  CatalogStockLink,
  Category,
  CloseoutRecord,
  InventoryItem,
  InventoryValuation,
  InventoryCount,
  InvoiceLink,
  OutboxEntry,
  PendingReceiving,
  PendingReceivingLine,
  PrintJob,
  PrinterConfig,
  Recipe,
  RecipeLine,
  ReservationRecord,
  ReversalRecord,
  SaleRecord,
  StaffRecord,
  StaffUpsert,
  StockMovement,
  StockMovementKind,
  TabRecord,
  TabMoveResult,
  ReceiptLogoInfo,
} from "@/lib/types";

export interface OutboxSummary {
  pending: number;
  failed: number;
  synced: number;
}

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const pos = {
  kvGet: (key: string) => invoke<string | null>("kv_get", { key }),
  kvSet: (key: string, value: string) => invoke<void>("kv_set", { key, value }),
  kvDelete: (key: string) => invoke<void>("kv_delete", { key }),

  listStaff: () => invoke<StaffRecord[]>("list_staff"),
  upsertStaff: (staff: StaffUpsert) => invoke<StaffRecord>("upsert_staff", { staff }),
  setStaffPin: (staffId: string, pin: string) =>
    invoke<StaffRecord>("set_staff_pin", { staffId, pin }),
  applyStaffRoster: (roster: StaffUpsert[]) =>
    invoke<number>("apply_staff_roster", { roster }),
  verifyPin: (staffId: string, pin: string) => invoke<boolean>("verify_pin", { staffId, pin }),
  deleteStaff: (id: string, currentStaffId: string) =>
    invoke<void>("delete_staff", { id, currentStaffId }),
  purgeDevStaff: () => invoke<number>("purge_dev_staff"),
  wipeDevData: () => invoke<number>("wipe_dev_data"),
  wipeBusinessData: () => invoke<number>("wipe_business_data"),
  hasDevData: () => invoke<boolean>("has_dev_data"),

  createSale: (sale: SaleRecord) => invoke<SaleRecord>("create_sale", { sale }),
  getSale: (id: string) => invoke<SaleRecord | null>("get_sale", { id }),
  listSales: (limit?: number) => invoke<SaleRecord[]>("list_sales", { limit }),

  createReversal: (record: ReversalRecord) =>
    invoke<ReversalRecord>("create_reversal", { record }),
  listReversals: (limit?: number) => invoke<ReversalRecord[]>("list_reversals", { limit }),

  upsertTab: (tab: TabRecord) => invoke<TabRecord>("upsert_tab", { tab }),
  listTabs: (status?: string | null) => invoke<TabRecord[]>("list_tabs", { status }),
  getTab: (id: string) => invoke<TabRecord | null>("get_tab", { id }),
  voidTab: (tabId: string, reason: string, amountCents: number, staffId: string) =>
    invoke<TabRecord>("void_tab", { tabId, reason, amountCents, staffId }),
  cancelTab: (tabId: string) => invoke<TabRecord>("cancel_tab", { tabId }),
  moveTabLine: (input: {
    sourceTabId: string;
    destinationTabId: string;
    lineId: string;
    quantity: number;
    staffId: string;
  }) => invoke<TabMoveResult>("move_tab_line", { input }),
  mergeTabs: (input: { sourceTabId: string; destinationTabId: string; staffId: string }) =>
    invoke<TabMoveResult>("merge_tabs", { input }),

  listCategories: () => invoke<Category[]>("list_categories"),
  upsertCategory: (category: Category) =>
    invoke<Category>("upsert_category", { category }),
  deleteCategory: (id: string) => invoke<void>("delete_category", { id }),

  listInventory: (activeOnly?: boolean) =>
    invoke<InventoryItem[]>("list_inventory", { activeOnly }),
  upsertInventoryItem: (item: InventoryItem) =>
    invoke<InventoryItem>("upsert_inventory_item", { item }),
  listCatalogStockLinks: () =>
    invoke<CatalogStockLink[]>("list_catalog_stock_links"),
  setCatalogStockLink: (input: {
    catalogItemId: string;
    stockItemId?: string | null;
    qty?: number | null;
  }) => invoke<CatalogStockLink | null>("set_catalog_stock_link", input),
  adjustStock: (input: {
    itemId: string;
    kind: StockMovementKind;
    quantity: number;
    reason: string;
    note?: string | null;
    staffId?: string | null;
    unitCostCents?: number | null;
    vendor?: string | null;
    expenseCategory?: string | null;
  }) => invoke<InventoryItem>("adjust_stock", input),
  listStockMovements: (itemId?: string | null, limit?: number) =>
    invoke<StockMovement[]>("list_stock_movements", { itemId, limit }),
  inventoryValuation: (start?: string | null, end?: string | null) =>
    invoke<InventoryValuation>("inventory_valuation", { start, end }),
  createInventoryCount: (input: {
    periodStart: string;
    periodEnd: string;
    staffId?: string | null;
    items: { itemId: string; quantity: number }[];
  }) => invoke<InventoryCount>("create_inventory_count", { input }),
  listInventoryCounts: (limit?: number) =>
    invoke<InventoryCount[]>("list_inventory_counts", { limit }),
  postCountExpenses: (
    countId: string,
    cogs: Record<string, unknown>,
    waste?: Record<string, unknown> | null,
  ) =>
    invoke<{ cogsExpenseId: string; wasteExpenseId: string | null }>(
      "post_count_expenses",
      { countId, cogs, waste },
    ),

  listReservations: (status?: string | null, tableNumber?: number | null) =>
    invoke<ReservationRecord[]>("list_reservations", { status, tableNumber }),
  upsertReservation: (reservation: ReservationRecord) =>
    invoke<ReservationRecord>("upsert_reservation", { reservation }),

  createCloseout: (record: CloseoutRecord) =>
    invoke<CloseoutRecord>("create_closeout", { record }),
  listCloseouts: (limit?: number) => invoke<CloseoutRecord[]>("list_closeouts", { limit }),
  closeDay: (input: {
    closeout: CloseoutRecord;
    invoice: Record<string, unknown> | null;
    saleIds: string[];
  }) =>
    invoke<{ closeoutId: string; invoiceId: string | null }>("close_day", {
      input,
    }),

  upsertCatalogItem: (item: CatalogItem) =>
    invoke<CatalogItem>("upsert_catalog_item", { item }),
  setCatalogStatus: (id: string, status: string) =>
    invoke<void>("set_catalog_status", { id, status }),
  setManual86: (id: string, manual86: boolean) =>
    invoke<void>("set_manual_86", { id, manual86 }),
  listCatalog: (activeOnly?: boolean) =>
    invoke<CatalogItem[]>("list_catalog", { activeOnly }),
  getRecipe: (catalogItemId: string) =>
    invoke<Recipe | null>("get_recipe", { catalogItemId }),
  listRecipes: () => invoke<Recipe[]>("list_recipes"),
  setRecipe: (catalogItemId: string, lines: RecipeLine[]) =>
    invoke<Recipe | null>("set_recipe", { catalogItemId, lines }),

  putInvoiceLink: (link: InvoiceLink) => invoke<InvoiceLink>("put_invoice_link", { link }),
  invoiceSale: (saleId: string, createdAt: string) =>
    invoke<InvoiceLink>("invoice_sale", { saleId, createdAt }),
  getInvoiceLink: (saleId: string) =>
    invoke<InvoiceLink | null>("get_invoice_link", { saleId }),
  listInvoicedSaleIds: () => invoke<string[]>("list_invoiced_sale_ids"),

  outboxPending: (limit?: number) => invoke<OutboxEntry[]>("outbox_pending", { limit }),
  outboxMarkSynced: (ids: number[]) => invoke<number>("outbox_mark_synced", { ids }),
  outboxMarkFailed: (id: number, error: string) =>
    invoke<void>("outbox_mark_failed", { id, error }),
  outboxSummary: () => invoke<OutboxSummary>("outbox_summary"),
  outboxRequeueFailed: () => invoke<number>("outbox_requeue_failed"),

  saveSettings: (settings: Record<string, unknown>) =>
    invoke<void>("save_settings", { settings }),
  saveCompanyProfile: (profile: Record<string, unknown>) =>
    invoke<void>("save_company_profile", { profile }),
  cacheCompanyProfile: (profile: Record<string, unknown>) =>
    invoke<void>("cache_company_profile", { profile }),

  exportSnapshot: () => invoke<string>("export_snapshot"),
  importSnapshot: (snapshot: string) =>
    invoke<Record<string, number>>("import_snapshot", { snapshot }),

  saveTextFile: (path: string, contents: string) =>
    invoke<number>("save_text_file", { path, contents }),
  readTextFile: (path: string) => invoke<string>("read_text_file", { path }),

  enqueuePrintJob: (kind: string, text: string, refId?: string | null) =>
    invoke<PrintJob>("enqueue_print_job", { kind, text, refId }),
  listPrintJobs: (status?: string | null, limit?: number) =>
    invoke<PrintJob[]>("list_print_jobs", { status, limit }),
  printClaimNext: () => invoke<PrintJob | null>("print_claim_next"),
  reprintPrintJob: (id: string) => invoke<void>("reprint_print_job", { id }),
  cancelPrintJob: (id: string) => invoke<void>("cancel_print_job", { id }),
  getPrinterConfig: () => invoke<PrinterConfig | null>("get_printer_config"),
  savePrinterConfig: (config: Record<string, unknown>) =>
    invoke<void>("save_printer_config", { config }),
  saveReceiptLogo: (sourcePath: string) =>
    invoke<ReceiptLogoInfo>("save_receipt_logo", { sourcePath }),
  removeReceiptLogo: () => invoke<void>("remove_receipt_logo"),
  getReceiptLogo: () => invoke<ReceiptLogoInfo>("get_receipt_logo"),

  listPendingReceivings: (status?: string | null, limit?: number) =>
    invoke<PendingReceiving[]>("list_pending_receivings", { status, limit }),
  getPendingReceiving: (id: string) =>
    invoke<PendingReceiving | null>("get_pending_receiving", { id }),
  upsertPendingReceiving: (pending: PendingReceiving) =>
    invoke<PendingReceiving>("upsert_pending_receiving", { pending }),
  confirmPendingReceiving: (input: {
    id: string;
    confirmedBy: string;
    lines: PendingReceivingLine[];
    conversionCorrections?: [string, number][];
    expenseCategory?: string | null;
  }) => invoke<PendingReceiving>("confirm_pending_receiving", input),
  rejectPendingReceiving: (id: string, rejectedBy: string) =>
    invoke<PendingReceiving>("reject_pending_receiving", { id, rejectedBy }),
  reversePendingReceiving: (id: string, reversedBy: string) =>
    invoke<PendingReceiving>("reverse_pending_receiving", { id, reversedBy }),
  checkDuplicateReceiving: (fingerprint: string, excludeId?: string | null) =>
    invoke<PendingReceiving | null>("check_duplicate_receiving", { fingerprint, excludeId }),
};
