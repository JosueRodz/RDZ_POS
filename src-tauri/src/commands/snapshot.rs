use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::db::DbState;
use crate::models::{
    CatalogItem, CatalogStockLink, CartLine, Category, CloseoutRecord, InvoiceLink, InventoryItem,
    Recipe, ReversalRecord, ReservationRecord, SaleRecord, StaffRecord, StockMovement, TabRecord,
};

use super::catalog::list_catalog_conn;
use super::categories::list_categories_conn;
use super::closeouts::list_closeouts_conn;
use super::inventory::list_inventory_conn;
use super::kv::{kv_get_conn, kv_set_conn};
use super::reservations::list_reservations_conn;
use super::reversals::list_reversals_conn;
use super::sales::list_sales_conn;
use super::settings::{COMPANY_PROFILE_KEY, SETTINGS_KEY};
use super::staff::{list_staff_conn, UNSET_PIN};
use super::tabs::list_tabs_conn;

pub const SNAPSHOT_VERSION: u32 = 1;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotData {
    staff: Vec<StaffRecord>,
    catalog_items: Vec<CatalogItem>,
    categories: Vec<Category>,
    inventory_items: Vec<InventoryItem>,
    stock_movements: Vec<StockMovement>,
    #[serde(default)]
    catalog_stock_links: Vec<CatalogStockLink>,
    #[serde(default)]
    recipes: Vec<Recipe>,
    sales: Vec<SaleRecord>,
    tabs: Vec<TabRecord>,
    reversals: Vec<ReversalRecord>,
    closeouts: Vec<CloseoutRecord>,
    invoice_links: Vec<InvoiceLink>,
    reservations: Vec<ReservationRecord>,
    #[serde(default)]
    settings: Option<Value>,
    #[serde(default)]
    company_profile: Option<Value>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotEnvelope {
    version: u32,
    #[serde(default)]
    exported_at: Option<String>,
    data: SnapshotData,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportCounts {
    pub staff: usize,
    pub catalog_items: usize,
    pub categories: usize,
    pub inventory_items: usize,
    pub stock_movements: usize,
    pub catalog_stock_links: usize,
    pub recipes: usize,
    pub sales: usize,
    pub tabs: usize,
    pub reversals: usize,
    pub closeouts: usize,
    pub invoice_links: usize,
    pub reservations: usize,
}

fn kv_json_conn(conn: &Connection, key: &str) -> Option<Value> {
    kv_get_conn(conn, key)
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str(&raw).ok())
}

fn list_invoice_links_conn(conn: &Connection) -> Result<Vec<InvoiceLink>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT sale_id, invoice_id, company_id, user_id, terminal_id, location_id, created_at
             FROM invoice_links ORDER BY created_at",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(InvoiceLink {
                sale_id: row.get(0)?,
                invoice_id: row.get(1)?,
                company_id: row.get(2)?,
                user_id: row.get(3)?,
                terminal_id: row.get(4)?,
                location_id: row.get(5)?,
                created_at: row.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

/// Versioned JSON snapshot of local business data. Staff metadata is exported
/// without PIN hashes (list_staff never returns them) and the outbox is never
/// included, so an import can never replay cloud sync.
pub fn export_snapshot_conn(conn: &Connection) -> Result<String, String> {
    let envelope = SnapshotEnvelope {
        version: SNAPSHOT_VERSION,
        exported_at: Some(
            conn
                .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| r.get(0))
                .unwrap_or_default(),
        ),
        data: SnapshotData {
            staff: list_staff_conn(conn)?,
            catalog_items: list_catalog_conn(conn, false)?,
            categories: list_categories_conn(conn)?,
            inventory_items: list_inventory_conn(conn, false)?,
            stock_movements: super::inventory::list_stock_movements_conn(conn, None, 100_000)?,
            catalog_stock_links: super::inventory::list_catalog_stock_links_conn(conn).unwrap_or_default(),
            recipes: super::recipes::list_recipes_conn(conn).unwrap_or_default(),
            sales: list_sales_conn(conn, 100_000)?,
            tabs: list_tabs_conn(conn, None)?,
            reversals: list_reversals_conn(conn, 100_000)?,
            closeouts: list_closeouts_conn(conn, 100_000)?,
            invoice_links: list_invoice_links_conn(conn)?,
            reservations: list_reservations_conn(conn, None, None)?,
            settings: kv_json_conn(conn, SETTINGS_KEY),
            company_profile: kv_json_conn(conn, COMPANY_PROFILE_KEY),
        },
    };
    serde_json::to_string_pretty(&envelope).map_err(|e| e.to_string())
}

fn insert_sale(conn: &Connection, sale: &SaleRecord) -> Result<(), String> {
    let tax_cents: i64 = sale.taxes.iter().map(|t| t.amount_cents).sum();
    let taxes_json = serde_json::to_string(&sale.taxes).map_err(|e| e.to_string())?;
    let order_discount_json: Option<String> = sale
        .order_discount
        .as_ref()
        .map(|d| serde_json::to_string(d))
        .transpose()
        .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO sales
           (id, idempotency_key, company_id, user_id, staff_id, terminal_id, location_id,
            subtotal_cents, tax_cents, tip_cents, total_cents, payment_type, tab_id,
            taxes_json, created_at, synced, order_discount_json)
         VALUES (?1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 0, ?15)",
        params![
            sale.id,
            sale.company_id,
            sale.user_id,
            sale.staff_id,
            sale.terminal_id,
            sale.location_id,
            sale.subtotal_cents,
            tax_cents,
            sale.tip_cents,
            sale.total_cents,
            sale.payment_type,
            sale.tab_id,
            taxes_json,
            sale.created_at,
            order_discount_json,
        ],
    )
    .map_err(|e| e.to_string())?;
    for line in &sale.items {
        insert_sale_item(conn, &sale.id, line)?;
    }
    Ok(())
}

fn insert_sale_item(conn: &Connection, sale_id: &str, line: &CartLine) -> Result<(), String> {
    let modifiers_json = serde_json::to_string(&line.modifiers).map_err(|e| e.to_string())?;
    let discount_json: Option<String> = line
        .discount
        .as_ref()
        .map(|d| serde_json::to_string(d))
        .transpose()
        .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO sale_items
           (id, sale_id, catalog_item_id, name, unit_price_cents, quantity, taxable,
            modifiers_json, note, discount_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            line.id,
            sale_id,
            line.catalog_item_id,
            line.name,
            line.unit_price_cents,
            line.quantity,
            line.taxable as i64,
            modifiers_json,
            line.note,
            discount_json,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Validate-then-replace import: everything is parsed before any mutation and
/// applied in one transaction. Local PIN hashes are preserved by staff id, the
/// outbox is cleared, and nothing is re-enqueued (local restore only).
pub fn import_snapshot_conn(conn: &Connection, raw: &str) -> Result<ImportCounts, String> {
    let envelope: SnapshotEnvelope =
        serde_json::from_str(raw).map_err(|e| format!("Invalid snapshot file: {e}"))?;
    if envelope.version != SNAPSHOT_VERSION {
        return Err(format!(
            "Unsupported snapshot version {} (expected {})",
            envelope.version, SNAPSHOT_VERSION
        ));
    }
    let data = envelope.data;

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;

    let mut pins: Vec<(String, String)> = Vec::new();
    {
        let mut stmt = tx
            .prepare("SELECT id, pin_hash FROM staff")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        for row in rows {
            pins.push(row.map_err(|e| e.to_string())?);
        }
    }

    for table in [
        "outbox",
        "stock_movements",
        "catalog_stock_links",
        "recipes",
        "inventory_items",
        "reservations",
        "reversals",
        "closeouts",
        "invoice_links",
        "tabs",
        "sale_items",
        "sales",
        "catalog_modifiers",
        "catalog_items",
        "categories",
        "staff",
    ] {
        tx.execute(&format!("DELETE FROM {table}"), [])
            .map_err(|e| format!("clearing {table}: {e}"))?;
    }

    for member in &data.staff {
        let pin_hash = pins
            .iter()
            .find(|(id, _)| id == &member.id)
            .map(|(_, hash)| hash.clone())
            .unwrap_or_else(|| UNSET_PIN.to_string());
        tx.execute(
            "INSERT INTO staff (id, name, pin_hash, role, active, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, strftime('%s','now') * 1000)",
            params![
                member.id,
                member.name,
                pin_hash,
                member.role,
                member.active as i64
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    for item in &data.catalog_items {
        tx.execute(
            "INSERT INTO catalog_items
               (id, name, price_cents, taxable, category_id, station, status, manual_86, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, strftime('%s','now') * 1000)",
            params![
                item.id,
                item.name,
                item.price_cents,
                item.taxable as i64,
                item.category_id,
                item.station,
                item.status,
                item.manual_86 as i64,
            ],
        )
        .map_err(|e| e.to_string())?;
        for m in &item.modifiers {
            tx.execute(
                "INSERT INTO catalog_modifiers (id, item_id, name, price_cents, sort)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![m.id, item.id, m.name, m.price_cents, m.sort],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    for category in &data.categories {
        tx.execute(
            "INSERT INTO categories (id, name, sort, updated_at, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                category.id,
                category.name,
                category.sort,
                category.updated_at,
                category.created_at
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    for item in &data.inventory_items {
        tx.execute(
            "INSERT INTO inventory_items
               (id, sku, name, category_id, unit, quantity, min_threshold,
                active, unit_cost_cents, par_level, purchase_unit, purchase_to_stock, usage_unit, supplier, updated_at, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
            params![
                item.id,
                item.sku,
                item.name,
                item.category_id,
                item.unit,
                item.quantity,
                item.min_threshold,
                item.active as i64,
                item.unit_cost_cents,
                item.par_level,
                item.purchase_unit,
                item.purchase_to_stock,
                item.usage_unit,
                item.supplier,
                item.updated_at,
                item.created_at,
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    for movement in &data.stock_movements {
        tx.execute(
            "INSERT INTO stock_movements
               (id, item_id, kind, quantity, unit, reason, note, staff_id,
                unit_cost_cents, vendor, expense_category, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                movement.id,
                movement.item_id,
                movement.kind,
                movement.quantity,
                movement.unit,
                movement.reason,
                movement.note,
                movement.staff_id,
                movement.unit_cost_cents,
                movement.vendor,
                movement.expense_category,
                movement.created_at,
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    for link in &data.catalog_stock_links {
        tx.execute(
            "INSERT INTO catalog_stock_links (catalog_item_id, stock_item_id, qty, updated_at)
              VALUES (?1, ?2, ?3, ?4)",
            params![link.catalog_item_id, link.stock_item_id, link.qty, link.updated_at],
        )
        .map_err(|e| e.to_string())?;
    }

    for recipe in &data.recipes {
        let lines_json = serde_json::to_string(&recipe.lines).map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO recipes (catalog_item_id, lines_json, updated_at) VALUES (?1, ?2, ?3)",
            params![recipe.catalog_item_id, lines_json, recipe.updated_at],
        )
        .map_err(|e| e.to_string())?;
    }

    for sale in &data.sales {
        insert_sale(&tx, sale)?;
    }

    for tab in &data.tabs {
        let lines_json = serde_json::to_string(&tab.lines).map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO tabs
               (id, label, customer_name, table_number, tab_type, guest_name, guest_count,
                status, lines_json, sale_id, company_id, user_id, staff_id, terminal_id,
                location_id, opened_at, closed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
            params![
                tab.id,
                tab.label,
                tab.customer_name,
                tab.table_number,
                tab.tab_type,
                tab.guest_name,
                tab.guest_count,
                tab.status,
                lines_json,
                tab.sale_id,
                tab.company_id,
                tab.user_id,
                tab.staff_id,
                tab.terminal_id,
                tab.location_id,
                tab.opened_at,
                tab.closed_at,
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    for reversal in &data.reversals {
        tx.execute(
            "INSERT INTO reversals
               (id, sale_id, type, reason, amount_cents, company_id, user_id, staff_id,
                terminal_id, location_id, created_at, synced)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0)",
            params![
                reversal.id,
                reversal.sale_id,
                reversal.kind,
                reversal.reason,
                reversal.amount_cents,
                reversal.company_id,
                reversal.user_id,
                reversal.staff_id,
                reversal.terminal_id,
                reversal.location_id,
                reversal.created_at,
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    for closeout in &data.closeouts {
        let totals_json =
            serde_json::to_string(&closeout.totals_by_payment).map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO closeouts
               (id, business_date, cash_count_cents, totals_json, sales_count, reversals_count,
                company_id, user_id, staff_id, terminal_id, location_id, created_at, synced)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0)",
            params![
                closeout.id,
                closeout.business_date,
                closeout.cash_count_cents,
                totals_json,
                closeout.sales_count,
                closeout.reversals_count,
                closeout.company_id,
                closeout.user_id,
                closeout.staff_id,
                closeout.terminal_id,
                closeout.location_id,
                closeout.created_at,
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    for link in &data.invoice_links {
        tx.execute(
            "INSERT INTO invoice_links
               (sale_id, invoice_id, company_id, user_id, terminal_id, location_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                link.sale_id,
                link.invoice_id,
                link.company_id,
                link.user_id,
                link.terminal_id,
                link.location_id,
                link.created_at,
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    for reservation in &data.reservations {
        tx.execute(
            "INSERT INTO reservations
               (id, table_number, guest_name, party_size, reserved_at, notes, status,
                created_by, updated_by, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                reservation.id,
                reservation.table_number,
                reservation.guest_name,
                reservation.party_size,
                reservation.reserved_at,
                reservation.notes,
                reservation.status,
                reservation.created_by,
                reservation.updated_by,
                reservation.created_at,
                reservation.updated_at,
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    if let Some(settings) = &data.settings {
        kv_set_conn(&tx, SETTINGS_KEY, &settings.to_string())?;
    }
    if let Some(profile) = &data.company_profile {
        kv_set_conn(&tx, COMPANY_PROFILE_KEY, &profile.to_string())?;
    }

    let counts = ImportCounts {
        staff: data.staff.len(),
        catalog_items: data.catalog_items.len(),
        categories: data.categories.len(),
        inventory_items: data.inventory_items.len(),
        stock_movements: data.stock_movements.len(),
        catalog_stock_links: data.catalog_stock_links.len(),
        recipes: data.recipes.len(),
        sales: data.sales.len(),
        tabs: data.tabs.len(),
        reversals: data.reversals.len(),
        closeouts: data.closeouts.len(),
        invoice_links: data.invoice_links.len(),
        reservations: data.reservations.len(),
    };
    tx.commit().map_err(|e| e.to_string())?;
    Ok(counts)
}

#[tauri::command]
pub fn export_snapshot(state: State<'_, DbState>) -> Result<String, String> {
    let conn = super::lock_conn(&state)?;
    export_snapshot_conn(&conn)
}

#[tauri::command]
pub fn import_snapshot(state: State<'_, DbState>, snapshot: String) -> Result<Value, String> {
    let conn = super::lock_conn(&state)?;
    let counts = import_snapshot_conn(&conn, &snapshot)?;
    serde_json::to_value(counts).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use crate::commands::outbox::pending_conn;
    use crate::commands::sales::create_sale_conn;
    use crate::commands::staff::upsert_staff_conn;
    use crate::commands::tabs::upsert_tab_conn;
    use crate::db::test_conn;
    use crate::models::StaffUpsert;

    fn seed(conn: &Connection) {
        upsert_staff_conn(
            conn,
            &StaffUpsert {
                id: Some("s-ana".into()),
                name: "Ana".into(),
                pin: Some("1234".into()),
                role: "manager".into(),
                active: true,
            },
        )
        .unwrap();
        upsert_tab_conn(
            conn,
            &TabRecord {
                id: "tab-1".into(),
                label: "Table 4".into(),
                customer_name: Some("Josue".into()),
                table_number: Some(4),
                tab_type: "dine_in".into(),
                guest_name: Some("Josue".into()),
                guest_count: Some(2),
                status: "open".into(),
                lines: vec![CartLine {
                    id: "l0".into(),
                    catalog_item_id: "c1".into(),
                    name: "Pizza".into(),
                    unit_price_cents: 1500,
                    quantity: 1,
                    taxable: true,
                    modifiers: vec![],
                    note: None, fired: false, discount: None,
                }],
                sale_id: None,
                company_id: "comp".into(),
                user_id: "user".into(),
                staff_id: "s-ana".into(),
                terminal_id: "term".into(),
                location_id: "loc".into(),
                opened_at: "2026-01-01T00:00:00.000Z".into(),
                closed_at: None,
                order_discount: None,
                merged_into_tab_id: None,
            },
        )
        .unwrap();
        create_sale_conn(
            conn,
            &SaleRecord {
                id: "sale-1".into(),
                company_id: "comp".into(),
                user_id: "user".into(),
                staff_id: "s-ana".into(),
                terminal_id: "term".into(),
                location_id: "loc".into(),
                items: vec![CartLine {
                    id: "l1".into(),
                    catalog_item_id: "c1".into(),
                    name: "Coffee".into(),
                    unit_price_cents: 250,
                    quantity: 1,
                    taxable: false,
                    modifiers: vec![],
                    note: None, fired: false, discount: None,
                }],
                subtotal_cents: 250,
                taxes: vec![],
                tip_cents: 0,
                total_cents: 250,
                payment_type: "cash".into(),
                tab_id: None,
                created_at: "2026-01-01T00:00:00.000Z".into(),
                order_discount: None,
            },
        )
        .unwrap();
    }

    #[test]
    fn export_omits_pin_hashes_and_outbox() {
        let conn = test_conn();
        seed(&conn);
        let json = export_snapshot_conn(&conn).unwrap();
        assert!(!json.contains("pin_hash"));
        assert!(!json.contains('$'));
        assert!(!json.contains("\"outbox\""));
        assert!(json.contains("\"version\": 1"));
        assert!(json.contains("sale-1"));
    }

    #[test]
    fn roundtrip_restores_data_and_preserves_pins() {
        let source = test_conn();
        seed(&source);
        let json = export_snapshot_conn(&source).unwrap();

        let target = test_conn();
        let counts = import_snapshot_conn(&target, &json).unwrap();
        assert_eq!(counts.sales, 1);
        assert_eq!(counts.tabs, 1);
        assert_eq!(counts.staff, 1);
        assert!(pending_conn(&target, 10).unwrap().is_empty());

        // importing back into the source keeps the local PIN
        import_snapshot_conn(&source, &json).unwrap();
        assert!(crate::commands::staff::verify_pin_conn(&source, "s-ana", "1234").unwrap());
    }

    #[test]
    fn rejects_bad_files_without_mutating() {
        let conn = test_conn();
        seed(&conn);
        let before: i64 = conn
            .query_row("SELECT COUNT(*) FROM sales", [], |r| r.get(0))
            .unwrap();

        assert!(import_snapshot_conn(&conn, "not json").is_err());
        assert!(import_snapshot_conn(&conn, json!({"version": 99, "data": {}}).to_string().as_str())
            .is_err());
        assert!(import_snapshot_conn(&conn, json!({"version": 1}).to_string().as_str()).is_err());

        let after: i64 = conn
            .query_row("SELECT COUNT(*) FROM sales", [], |r| r.get(0))
            .unwrap();
        assert_eq!(before, after);
    }
}
