use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use tauri::State;

use crate::db::DbState;
use crate::models::{CartLine, SaleRecord, TaxLine};

use super::outbox::enqueue_conn;
use super::inventory::deduct_linked_stock_tx;

pub fn cents_to_decimal(cents: i64) -> f64 {
    cents as f64 / 100.0
}

pub fn line_payload(line: &CartLine) -> Value {
    json!({
        "id": line.id,
        "catalogItemId": line.catalog_item_id,
        "name": line.name,
        "description": line.name,
        "quantity": line.quantity,
        "unitPrice": cents_to_decimal(line.unit_price_cents),
        "total": cents_to_decimal(line.total_cents()),
        "taxable": line.taxable,
        "modifiers": line.modifiers.iter().map(|m| json!({
            "id": m.id,
            "name": m.name,
            "price": cents_to_decimal(m.price_cents),
        })).collect::<Vec<_>>(),
        "note": line.note,
    })
}

/// Firestore-shaped sale document. Decimal dollars to match Easy2Bill numeric
/// conventions so sale total = invoice total reconciles exactly. Stamps every
/// scope field (integration doc §3/§6).
pub fn sale_firestore_payload(sale: &SaleRecord) -> Value {
    let tax_cents: i64 = sale.taxes.iter().map(|t| t.amount_cents).sum();
    json!({
        "id": sale.id,
        "companyId": sale.company_id,
        "userId": sale.user_id,
        "staffId": sale.staff_id,
        "terminalId": sale.terminal_id,
        "locationId": sale.location_id,
        "items": sale.items.iter().map(line_payload).collect::<Vec<_>>(),
        "subtotal": cents_to_decimal(sale.subtotal_cents),
        "taxes": sale.taxes.iter().map(|t| json!({
            "name": t.name,
            "percentage": t.percentage,
            "amount": cents_to_decimal(t.amount_cents),
        })).collect::<Vec<_>>(),
        "taxAmount": cents_to_decimal(tax_cents),
        "tip": cents_to_decimal(sale.tip_cents),
        "total": cents_to_decimal(sale.total_cents),
        "paymentType": sale.payment_type,
        "tabId": sale.tab_id,
        "createdAt": sale.created_at,
    })
}

/// Local-first + append-only: a sale is inserted once inside a single
/// transaction together with its items and its outbox entry. Re-submitting
/// the same client-generated id is a no-op (idempotent retry).
pub fn create_sale_conn(conn: &Connection, sale: &SaleRecord) -> Result<(), String> {
    let exists: bool = conn
        .query_row("SELECT 1 FROM sales WHERE id = ?1", params![sale.id], |_| Ok(true))
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or(false);
    if exists {
        return Ok(());
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let tax_cents: i64 = sale.taxes.iter().map(|t| t.amount_cents).sum();
    let taxes_json = serde_json::to_string(&sale.taxes).map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO sales
           (id, idempotency_key, company_id, user_id, staff_id, terminal_id, location_id,
            subtotal_cents, tax_cents, tip_cents, total_cents, payment_type, tab_id,
            taxes_json, created_at)
         VALUES (?1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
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
        ],
    )
    .map_err(|e| e.to_string())?;

    for line in &sale.items {
        let modifiers_json = serde_json::to_string(&line.modifiers).map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO sale_items
               (id, sale_id, catalog_item_id, name, unit_price_cents, quantity, taxable,
                modifiers_json, note)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                line.id,
                sale.id,
                line.catalog_item_id,
                line.name,
                line.unit_price_cents,
                line.quantity,
                line.taxable as i64,
                modifiers_json,
                line.note,
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    // Sellable 1:1 links: deduct bottled/canned stock atomically with the sale.
    // Runs only on first insert (retry early-returns above), so it is idempotent.
    let deduct: Vec<(String, f64)> = sale
        .items
        .iter()
        .map(|l| (l.catalog_item_id.clone(), l.quantity as f64))
        .collect();
    deduct_linked_stock_tx(&tx, &sale.id, &sale.staff_id, &deduct)?;

    enqueue_conn(&tx, "posSales", &sale.id, &sale.id, &sale_firestore_payload(sale))?;
    tx.commit().map_err(|e| e.to_string())
}

pub fn sale_items_conn(conn: &Connection, sale_id: &str) -> Result<Vec<CartLine>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, catalog_item_id, name, unit_price_cents, quantity, taxable,
                    modifiers_json, note
             FROM sale_items WHERE sale_id = ?1",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![sale_id], |row| {
            let modifiers_json: String = row.get(6)?;
            Ok(CartLine {
                id: row.get(0)?,
                catalog_item_id: row.get(1)?,
                name: row.get(2)?,
                unit_price_cents: row.get(3)?,
                quantity: row.get(4)?,
                taxable: row.get::<_, i64>(5)? != 0,
                modifiers: serde_json::from_str(&modifiers_json).unwrap_or_default(),
                note: row.get(7)?, fired: false,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

fn sale_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<SaleRecord> {
    let taxes_json: String = row.get(12)?;
    Ok(SaleRecord {
        id: row.get(0)?,
        company_id: row.get(1)?,
        user_id: row.get(2)?,
        staff_id: row.get(3)?,
        terminal_id: row.get(4)?,
        location_id: row.get(5)?,
        items: Vec::new(),
        subtotal_cents: row.get(6)?,
        taxes: serde_json::from_str::<Vec<TaxLine>>(&taxes_json).unwrap_or_default(),
        tip_cents: row.get(7)?,
        total_cents: row.get(8)?,
        payment_type: row.get(9)?,
        tab_id: row.get(10)?,
        created_at: row.get(11)?,
    })
}

const SALE_COLUMNS: &str = "id, company_id, user_id, staff_id, terminal_id, location_id,
     subtotal_cents, tip_cents, total_cents, payment_type, tab_id, created_at, taxes_json";

pub fn get_sale_conn(conn: &Connection, id: &str) -> Result<Option<SaleRecord>, String> {
    let sql = format!("SELECT {SALE_COLUMNS} FROM sales WHERE id = ?1");
    let mut sale = conn
        .query_row(&sql, params![id], sale_from_row)
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(sale) = &mut sale {
        sale.items = sale_items_conn(conn, &sale.id)?;
    }
    Ok(sale)
}

pub fn list_sales_conn(conn: &Connection, limit: i64) -> Result<Vec<SaleRecord>, String> {
    let sql = format!("SELECT {SALE_COLUMNS} FROM sales ORDER BY created_at DESC LIMIT ?1");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![limit], sale_from_row)
        .map_err(|e| e.to_string())?;
    let mut sales = rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;
    for sale in &mut sales {
        sale.items = sale_items_conn(conn, &sale.id)?;
    }
    Ok(sales)
}

#[allow(dead_code)] // consumed by closeout daily summaries in M4/M6
pub fn sales_in_range_conn(
    conn: &Connection,
    from: &str,
    to: &str,
) -> Result<Vec<SaleRecord>, String> {
    let sql = format!(
        "SELECT {SALE_COLUMNS} FROM sales WHERE created_at >= ?1 AND created_at < ?2
         ORDER BY created_at"
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![from, to], sale_from_row)
        .map_err(|e| e.to_string())?;
    let mut sales = rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;
    for sale in &mut sales {
        sale.items = sale_items_conn(conn, &sale.id)?;
    }
    Ok(sales)
}

#[tauri::command]
pub fn create_sale(state: State<'_, DbState>, sale: SaleRecord) -> Result<SaleRecord, String> {
    let conn = super::lock_conn(&state)?;
    create_sale_conn(&conn, &sale)?;
    Ok(sale)
}

#[tauri::command]
pub fn get_sale(state: State<'_, DbState>, id: String) -> Result<Option<SaleRecord>, String> {
    let conn = super::lock_conn(&state)?;
    get_sale_conn(&conn, &id)
}

#[tauri::command]
pub fn list_sales(state: State<'_, DbState>, limit: Option<i64>) -> Result<Vec<SaleRecord>, String> {
    let conn = super::lock_conn(&state)?;
    list_sales_conn(&conn, limit.unwrap_or(100).clamp(1, 1000))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::outbox::pending_conn;
    use crate::db::test_conn;
    use crate::models::{CartLineModifier, TaxLine};

    fn test_sale(id: &str) -> SaleRecord {
        SaleRecord {
            id: id.to_string(),
            company_id: "comp-1".into(),
            user_id: "user-1".into(),
            staff_id: "staff-1".into(),
            terminal_id: "term-1".into(),
            location_id: "loc-1".into(),
            items: vec![CartLine {
                id: "line-1".into(),
                catalog_item_id: "item-1".into(),
                name: "Burger".into(),
                unit_price_cents: 1000,
                quantity: 2,
                taxable: true,
                modifiers: vec![CartLineModifier {
                    id: "mod-1".into(),
                    name: "Extra cheese".into(),
                    price_cents: 150,
                }],
                note: Some("no onion".into()), fired: false,
            }],
            subtotal_cents: 2300,
            taxes: vec![
                TaxLine { name: "IVU Estatal".into(), percentage: 10.5, amount_cents: 242 },
                TaxLine { name: "IVU Municipal".into(), percentage: 1.0, amount_cents: 23 },
            ],
            tip_cents: 300,
            total_cents: 2865,
            payment_type: "cash".into(),
            tab_id: None,
            created_at: "2026-10-30T12:00:00.000Z".into(),
        }
    }

    #[test]
    fn create_sale_persists_items_and_enqueues_outbox() {
        let conn = test_conn();
        let sale = test_sale("sale-1");
        create_sale_conn(&conn, &sale).unwrap();

        let loaded = get_sale_conn(&conn, "sale-1").unwrap().expect("sale exists");
        assert_eq!(loaded.total_cents, 2865);
        assert_eq!(loaded.items.len(), 1);
        assert_eq!(loaded.items[0].modifiers[0].name, "Extra cheese");
        assert_eq!(loaded.items[0].note.as_deref(), Some("no onion"));
        assert_eq!(loaded.taxes.len(), 2);

        let entries = pending_conn(&conn, 10).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].entity_type, "posSales");
        assert_eq!(entries[0].idempotency_key, "sale-1");
    }

    #[test]
    fn sellable_link_deducts_stock_atomically() {
        use crate::commands::inventory::{
            list_stock_movements_conn, set_catalog_stock_link_conn, upsert_inventory_item_conn,
        };
        use crate::models::InventoryItem;
        let conn = test_conn();
        upsert_inventory_item_conn(
            &conn,
            &InventoryItem {
                id: "inv-1".into(),
                sku: None,
                name: "Cola".into(),
                category_id: None,
                unit: "pcs".into(),
                quantity: 10.0,
                min_threshold: 2.0,
                active: true,
                unit_cost_cents: 100,
                par_level: 12.0,
                purchase_unit: None,
                purchase_to_stock: None,
                usage_unit: None,
                supplier: None,
                supplier_aliases: vec![],
                created_at: 0,
                updated_at: 0,
            },
        )
        .unwrap();
        set_catalog_stock_link_conn(&conn, "item-1", Some("inv-1"), 1.0).unwrap();

        let sale = test_sale("sale-1");
        create_sale_conn(&conn, &sale).unwrap();

        // 2 units sold x qty 1 => 8 left.
        let movements = list_stock_movements_conn(&conn, Some("inv-1"), 10).unwrap();
        assert_eq!(movements.len(), 1);
        assert_eq!(movements[0].kind, "sale");
        assert_eq!(movements[0].quantity, 2.0);
        let qty: f64 = conn
            .query_row("SELECT quantity FROM inventory_items WHERE id = 'inv-1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(qty, 8.0);
        // Stock + movement outbox rows ride the same commit.
        let entries = pending_conn(&conn, 20).unwrap();
        assert!(entries.iter().any(|e| e.entity_type == "posStockMovements"));
        assert!(entries.iter().any(|e| e.entity_type == "posInventory"));

        // Retry is idempotent: no double deduct.
        create_sale_conn(&conn, &sale).unwrap();
        let qty2: f64 = conn
            .query_row("SELECT quantity FROM inventory_items WHERE id = 'inv-1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(qty2, 8.0);
        assert_eq!(list_stock_movements_conn(&conn, Some("inv-1"), 10).unwrap().len(), 1);
    }

    #[test]
    fn unlinked_sale_deducts_nothing() {
        
        let conn = test_conn();
        create_sale_conn(&conn, &test_sale("sale-9")).unwrap();
        let entries = pending_conn(&conn, 10).unwrap();
        // Only the sale itself was enqueued.
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].entity_type, "posSales");
    }

    #[test]
    fn create_sale_is_idempotent_on_retry() {
        let conn = test_conn();
        let sale = test_sale("sale-1");
        create_sale_conn(&conn, &sale).unwrap();
        create_sale_conn(&conn, &sale).unwrap();

        let sales: i64 = conn
            .query_row("SELECT COUNT(*) FROM sales", [], |r| r.get(0))
            .unwrap();
        let items: i64 = conn
            .query_row("SELECT COUNT(*) FROM sale_items", [], |r| r.get(0))
            .unwrap();
        let outbox: i64 = conn
            .query_row("SELECT COUNT(*) FROM outbox", [], |r| r.get(0))
            .unwrap();
        assert_eq!((sales, items, outbox), (1, 1, 1));
    }

    #[test]
    fn payload_uses_decimal_dollars_and_full_stamps() {
        let sale = test_sale("sale-1");
        let payload = sale_firestore_payload(&sale);
        assert_eq!(payload["companyId"], "comp-1");
        assert_eq!(payload["userId"], "user-1");
        assert_eq!(payload["staffId"], "staff-1");
        assert_eq!(payload["terminalId"], "term-1");
        assert_eq!(payload["locationId"], "loc-1");
        assert!((payload["subtotal"].as_f64().unwrap() * 100.0).round() as i64 == 2300);
        assert!((payload["total"].as_f64().unwrap() * 100.0).round() as i64 == 2865);
        assert!((payload["taxAmount"].as_f64().unwrap() * 100.0).round() as i64 == 265);
        assert_eq!(payload["items"][0]["unitPrice"].as_f64().unwrap(), 10.0);
        assert_eq!(payload["items"][0]["total"].as_f64().unwrap(), 23.0);
        assert_eq!(payload["items"][0]["taxable"], true);
        assert_eq!(payload["taxes"][0]["name"], "IVU Estatal");
        assert_eq!(payload["paymentType"], "cash");
    }

    #[test]
    fn sale_payload_omits_fired_flag() {
        // The kitchen `fired` flag is tab lifecycle only; it must never reach
        // the Firestore sale document.
        let mut sale = test_sale("sale-1");
        sale.items[0].fired = true;
        let json = sale_firestore_payload(&sale).to_string();
        assert!(!json.contains("fired"));
    }

    #[test]
    fn list_sales_orders_newest_first() {
        let conn = test_conn();
        let mut a = test_sale("sale-a");
        a.created_at = "2026-10-30T10:00:00.000Z".into();
        let mut b = test_sale("sale-b");
        b.id = "sale-b".into();
        b.items[0].id = "line-b".into();
        b.created_at = "2026-10-30T11:00:00.000Z".into();
        create_sale_conn(&conn, &a).unwrap();
        create_sale_conn(&conn, &b).unwrap();
        let sales = list_sales_conn(&conn, 10).unwrap();
        assert_eq!(sales.len(), 2);
        assert_eq!(sales[0].id, "sale-b");
    }
}
