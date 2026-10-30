import { invoke } from "@tauri-apps/api/core";
import type {
  CatalogItem,
  CloseoutRecord,
  InvoiceLink,
  OutboxEntry,
  ReversalRecord,
  SaleRecord,
  StaffRecord,
  StaffUpsert,
  TabRecord,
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
  verifyPin: (staffId: string, pin: string) => invoke<boolean>("verify_pin", { staffId, pin }),

  createSale: (sale: SaleRecord) => invoke<SaleRecord>("create_sale", { sale }),
  getSale: (id: string) => invoke<SaleRecord | null>("get_sale", { id }),
  listSales: (limit?: number) => invoke<SaleRecord[]>("list_sales", { limit }),

  createReversal: (record: ReversalRecord) =>
    invoke<ReversalRecord>("create_reversal", { record }),
  listReversals: (limit?: number) => invoke<ReversalRecord[]>("list_reversals", { limit }),

  upsertTab: (tab: TabRecord) => invoke<TabRecord>("upsert_tab", { tab }),
  listTabs: (status?: string | null) => invoke<TabRecord[]>("list_tabs", { status }),

  createCloseout: (record: CloseoutRecord) =>
    invoke<CloseoutRecord>("create_closeout", { record }),
  listCloseouts: (limit?: number) => invoke<CloseoutRecord[]>("list_closeouts", { limit }),

  upsertCatalogItem: (item: CatalogItem) =>
    invoke<CatalogItem>("upsert_catalog_item", { item }),
  setCatalogStatus: (id: string, status: string) =>
    invoke<void>("set_catalog_status", { id, status }),
  listCatalog: (activeOnly?: boolean) =>
    invoke<CatalogItem[]>("list_catalog", { activeOnly }),

  putInvoiceLink: (link: InvoiceLink) => invoke<InvoiceLink>("put_invoice_link", { link }),
  getInvoiceLink: (saleId: string) =>
    invoke<InvoiceLink | null>("get_invoice_link", { saleId }),

  outboxPending: (limit?: number) => invoke<OutboxEntry[]>("outbox_pending", { limit }),
  outboxMarkSynced: (ids: number[]) => invoke<number>("outbox_mark_synced", { ids }),
  outboxMarkFailed: (id: number, error: string) =>
    invoke<void>("outbox_mark_failed", { id, error }),
  outboxSummary: () => invoke<OutboxSummary>("outbox_summary"),
};
