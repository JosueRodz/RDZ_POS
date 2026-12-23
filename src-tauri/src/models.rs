use std::collections::HashMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CartLineModifier {
    pub id: String,
    pub name: String,
    pub price_cents: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineDiscount {
    pub kind: String,
    #[serde(default)]
    pub percent: Option<f64>,
    #[serde(default)]
    pub fixed_cents: Option<i64>,
    pub amount_cents: i64,
    pub reason_text: String,
    pub applied_by: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrderDiscount {
    pub kind: String,
    #[serde(default)]
    pub percent: Option<f64>,
    #[serde(default)]
    pub fixed_cents: Option<i64>,
    pub amount_cents: i64,
    pub source: String,
    pub code: String,
    #[serde(default)]
    pub promo_id: Option<String>,
    pub applied_by: String,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CartLine {
    pub id: String,
    pub catalog_item_id: String,
    pub name: String,
    pub unit_price_cents: i64,
    pub quantity: i64,
    pub taxable: bool,
    #[serde(default)]
    pub modifiers: Vec<CartLineModifier>,
    #[serde(default)]
    pub note: Option<String>,
    /// Kitchen ticket already fired for this line (tab lifecycle only; never
    /// synced to Firestore).
    #[serde(default)]
    pub fired: bool,
    #[serde(default)]
    pub discount: Option<LineDiscount>,
}

impl CartLine {
    pub fn total_cents(&self) -> i64 {
        let modifiers: i64 = self.modifiers.iter().map(|m| m.price_cents).sum();
        (self.unit_price_cents + modifiers) * self.quantity
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxLine {
    pub name: String,
    pub percentage: f64,
    pub amount_cents: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleRecord {
    pub id: String,
    pub company_id: String,
    pub user_id: String,
    pub staff_id: String,
    pub terminal_id: String,
    pub location_id: String,
    pub items: Vec<CartLine>,
    pub subtotal_cents: i64,
    pub taxes: Vec<TaxLine>,
    pub tip_cents: i64,
    pub total_cents: i64,
    pub payment_type: String,
    #[serde(default)]
    pub tab_id: Option<String>,
    pub created_at: String,
    #[serde(default)]
    pub order_discount: Option<OrderDiscount>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReversalRecord {
    pub id: String,
    #[serde(default)]
    pub sale_id: Option<String>,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub reason: Option<String>,
    pub amount_cents: i64,
    pub company_id: String,
    pub user_id: String,
    pub staff_id: String,
    pub terminal_id: String,
    pub location_id: String,
    pub created_at: String,
    #[serde(default)]
    pub subtotal_cents: Option<i64>,
    #[serde(default)]
    pub tax_cents: Option<i64>,
    #[serde(default)]
    pub tip_cents: Option<i64>,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabRecord {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub customer_name: Option<String>,
    #[serde(default)]
    pub table_number: Option<i64>,
    #[serde(default = "default_tab_type")]
    pub tab_type: String,
    #[serde(default)]
    pub guest_name: Option<String>,
    #[serde(default)]
    pub guest_count: Option<i64>,
    pub status: String,
    #[serde(default)]
    pub lines: Vec<CartLine>,
    #[serde(default)]
    pub order_discount: Option<OrderDiscount>,
    #[serde(default)]
    pub sale_id: Option<String>,
    pub company_id: String,
    pub user_id: String,
    pub staff_id: String,
    pub terminal_id: String,
    pub location_id: String,
    pub opened_at: String,
    #[serde(default)]
    pub closed_at: Option<String>,
    /// Set when this tab was folded into another via tab merge (status "merged").
    #[serde(default)]
    pub merged_into_tab_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloseoutRecord {
    pub id: String,
    pub business_date: String,
    pub cash_count_cents: i64,
    pub totals_by_payment: HashMap<String, i64>,
    pub sales_count: i64,
    pub reversals_count: i64,
    pub company_id: String,
    pub user_id: String,
    pub staff_id: String,
    pub terminal_id: String,
    pub location_id: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogModifier {
    pub id: String,
    pub name: String,
    pub price_cents: i64,
    #[serde(default)]
    pub sort: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogItem {
    pub id: String,
    pub name: String,
    pub price_cents: i64,
    pub taxable: bool,
    #[serde(default)]
    pub category_id: Option<String>,
    #[serde(default)]
    pub station: Option<String>,
    pub status: String,
    #[serde(default)]
    pub manual_86: bool,
    #[serde(default)]
    pub modifiers: Vec<CatalogModifier>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecipeLine {
    pub stock_item_id: String,
    pub quantity: f64,
    #[serde(default)]
    pub usage_unit: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recipe {
    pub catalog_item_id: String,
    #[serde(default)]
    pub lines: Vec<RecipeLine>,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StaffRecord {
    pub id: String,
    pub name: String,
    pub role: String,
    pub active: bool,
    pub pin_set: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StaffUpsert {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub pin: Option<String>,
    #[serde(default = "default_role")]
    pub role: String,
    #[serde(default = "default_true")]
    pub active: bool,
}

fn default_role() -> String {
    "cashier".to_string()
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceLink {
    pub sale_id: String,
    pub invoice_id: String,
    pub company_id: String,
    pub user_id: String,
    pub terminal_id: String,
    pub location_id: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub sort: i64,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SupplierAlias {
    pub product_name: String,
    #[serde(default)]
    pub sku: Option<String>,
    #[serde(default)]
    pub normalized: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryItem {
    pub id: String,
    #[serde(default)]
    pub sku: Option<String>,
    pub name: String,
    #[serde(default)]
    pub category_id: Option<String>,
    pub unit: String,
    #[serde(default)]
    pub quantity: f64,
    #[serde(default)]
    pub min_threshold: f64,
    #[serde(default = "default_true")]
    pub active: bool,
    #[serde(default)]
    pub unit_cost_cents: i64,
    #[serde(default)]
    pub par_level: f64,
    #[serde(default)]
    pub purchase_unit: Option<String>,
    #[serde(default)]
    pub purchase_to_stock: Option<f64>,
    #[serde(default)]
    pub usage_unit: Option<String>,
    #[serde(default)]
    pub supplier: Option<String>,
    #[serde(default)]
    pub supplier_aliases: Vec<SupplierAlias>,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogStockLink {
    pub catalog_item_id: String,
    pub stock_item_id: String,
    #[serde(default = "default_link_qty")]
    pub qty: f64,
    pub updated_at: i64,
}

fn default_link_qty() -> f64 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StockMovement {
    pub id: String,
    pub item_id: String,
    pub kind: String,
    pub quantity: f64,
    pub unit: String,
    pub reason: String,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub staff_id: Option<String>,
    #[serde(default)]
    pub unit_cost_cents: i64,
    #[serde(default)]
    pub vendor: Option<String>,
    #[serde(default)]
    pub expense_category: Option<String>,
    #[serde(default)]
    pub expense_id: Option<String>,
    #[serde(default)]
    pub pending_receiving_id: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CountLine {
    pub item_id: String,
    pub quantity: f64,
    pub unit_cost_cents: i64,
    pub line_value_cents: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryCount {
    pub id: String,
    pub period_start: String,
    pub period_end: String,
    pub opening_value_cents: i64,
    pub purchases_value_cents: i64,
    pub waste_value_cents: i64,
    pub closing_value_cents: i64,
    pub cogs_cents: i64,
    #[serde(default)]
    pub counted: Vec<CountLine>,
    #[serde(default)]
    pub staff_id: Option<String>,
    #[serde(default)]
    pub expense_id: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReservationRecord {
    pub id: String,
    pub table_number: i64,
    pub guest_name: String,
    pub party_size: i64,
    pub reserved_at: String,
    #[serde(default)]
    pub notes: Option<String>,
    pub status: String,
    #[serde(default)]
    pub created_by: Option<String>,
    #[serde(default)]
    pub updated_by: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingReceivingLine {
    pub receipt_description: String,
    #[serde(default)]
    pub sku: Option<String>,
    #[serde(default)]
    pub stock_item_id: Option<String>,
    #[serde(default)]
    pub match_flag: String, // matched | unmatched | ambiguous
    pub receipt_qty: f64,
    pub receipt_unit: String,
    pub converted_qty: f64,
    pub unit_cost_cents: i64,
    pub line_total_cents: i64,
    #[serde(default)]
    pub line_tax_cents: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingReceiving {
    pub id: String,
    pub company_id: String,
    pub location_id: String,
    pub supplier_name: String,
    #[serde(default)]
    pub custom_vendor_id: Option<String>,
    #[serde(default)]
    pub invoice_number: Option<String>,
    #[serde(default)]
    pub invoice_date: Option<String>,
    pub status: String, // pending | confirmed | rejected
    pub lines: Vec<PendingReceivingLine>,
    pub subtotal_cents: i64,
    pub tax_cents: i64,
    pub grand_total_cents: i64,
    pub fingerprint: String,
    #[serde(default)]
    pub submitted_by_key_id: Option<String>,
    #[serde(default)]
    pub submitted_by_key_name: Option<String>,
    pub submitted_at: i64,
    #[serde(default)]
    pub confirmed_by: Option<String>,
    #[serde(default)]
    pub confirmed_at: Option<i64>,
    #[serde(default)]
    pub expense_id: Option<String>,
    #[serde(default)]
    pub movement_ids: Vec<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

fn default_tab_type() -> String {
    "dine_in".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutboxEntry {
    pub id: i64,
    pub entity_type: String,
    pub entity_id: String,
    pub idempotency_key: String,
    pub payload: String,
    pub status: String,
    pub attempts: i64,
    #[serde(default)]
    pub next_retry_at: Option<i64>,
    #[serde(default)]
    pub last_error: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutboxSummary {
    pub pending: i64,
    pub failed: i64,
    pub synced: i64,
}
