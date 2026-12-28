use rusqlite::Connection;
use tauri::State;

use crate::db::DbState;

/// Wipe legacy dev-mode/demo data: dev-company scoped transactional records
/// plus the seeded demo catalog/inventory. Real-company rows are untouched.
/// Reservations/print jobs have no company scope and are left alone.
pub fn wipe_dev_data_conn(conn: &Connection) -> Result<i64, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let mut deleted: i64 = 0;
    let mut run = |sql: &str| -> Result<(), String> {
        deleted += tx.execute(sql, []).map_err(|e| e.to_string())? as i64;
        Ok(())
    };
    run("DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE company_id = 'dev-company')")?;
    run("DELETE FROM sales WHERE company_id = 'dev-company'")?;
    run("DELETE FROM tabs WHERE company_id = 'dev-company'")?;
    run("DELETE FROM reversals WHERE company_id = 'dev-company'")?;
    run("DELETE FROM closeouts WHERE company_id = 'dev-company'")?;
    run("DELETE FROM invoice_links WHERE company_id = 'dev-company'")?;
    run("DELETE FROM catalog_stock_links WHERE catalog_item_id LIKE 'demo-%' OR stock_item_id IN ('inv-beans','inv-milk','inv-flour','inv-cheese','inv-avocado')")?;
    run("DELETE FROM recipes WHERE catalog_item_id LIKE 'demo-%'")?;
    run("DELETE FROM stock_movements WHERE item_id IN ('inv-beans','inv-milk','inv-flour','inv-cheese','inv-avocado')")?;
    run("DELETE FROM catalog_modifiers WHERE item_id LIKE 'demo-%'")?;
    run("DELETE FROM catalog_items WHERE id LIKE 'demo-%'")?;
    run("DELETE FROM inventory_items WHERE id IN ('inv-beans','inv-milk','inv-flour','inv-cheese','inv-avocado')")?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(deleted)
}

pub fn has_dev_data_conn(conn: &Connection) -> Result<bool, String> {
    let count: i64 = conn
        .query_row(
            "SELECT
               (SELECT COUNT(*) FROM sales WHERE company_id = 'dev-company') +
               (SELECT COUNT(*) FROM tabs WHERE company_id = 'dev-company') +
               (SELECT COUNT(*) FROM catalog_items WHERE id LIKE 'demo-%') +
               (SELECT COUNT(*) FROM inventory_items WHERE id IN ('inv-beans','inv-milk','inv-flour','inv-cheese','inv-avocado'))",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    Ok(count > 0)
}

#[tauri::command]
pub fn wipe_dev_data(state: State<'_, DbState>) -> Result<i64, String> {
    let conn = super::lock_conn(&state)?;
    wipe_dev_data_conn(&conn)
}

/// Full business-data reset for re-pairing to a different location (spec §8
/// step 3): deletes every business record (sales, tabs, catalog, inventory,
/// staff, reservations, print queue, outbox) while preserving kv (pairing
/// token, settings, printer config). The new location starts clean; the
/// roster re-pulls from the new company at paired bootstrap.
pub fn wipe_business_data_conn(conn: &Connection) -> Result<i64, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let mut deleted: i64 = 0;
    let mut run = |sql: &str| -> Result<(), String> {
        deleted += tx.execute(sql, []).map_err(|e| e.to_string())? as i64;
        Ok(())
    };
    run("DELETE FROM sale_items")?;
    run("DELETE FROM catalog_stock_links")?;
    run("DELETE FROM recipes")?;
    run("DELETE FROM stock_movements")?;
    run("DELETE FROM catalog_modifiers")?;
    run("DELETE FROM sales")?;
    run("DELETE FROM tabs")?;
    run("DELETE FROM reversals")?;
    run("DELETE FROM closeouts")?;
    run("DELETE FROM invoice_links")?;
    run("DELETE FROM pending_receivings")?;
    run("DELETE FROM inventory_counts")?;
    run("DELETE FROM catalog_items")?;
    run("DELETE FROM inventory_items")?;
    run("DELETE FROM categories")?;
    run("DELETE FROM staff")?;
    run("DELETE FROM reservations")?;
    run("DELETE FROM print_jobs")?;
    run("DELETE FROM outbox")?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(deleted)
}

#[tauri::command]
pub fn wipe_business_data(state: State<'_, DbState>) -> Result<i64, String> {
    let conn = super::lock_conn(&state)?;
    wipe_business_data_conn(&conn)
}

#[tauri::command]
pub fn has_dev_data(state: State<'_, DbState>) -> Result<bool, String> {
    let conn = super::lock_conn(&state)?;
    has_dev_data_conn(&conn)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_conn;

    #[test]
    fn wipe_removes_only_dev_data() {
        let conn = test_conn();
        conn.execute(
            "INSERT INTO sales (id, idempotency_key, company_id, user_id, staff_id, terminal_id, location_id, subtotal_cents, tax_cents, tip_cents, total_cents, payment_type, created_at) VALUES ('s-dev','s-dev','dev-company','u','s','t','l',100,10,0,110,'cash','2026-01-01T00:00:00Z'), ('s-real','s-real','comp-1','u','s','t','l',100,10,0,110,'cash','2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO inventory_items (id, name, unit, quantity, updated_at, created_at) VALUES ('inv-beans','Coffee beans','kg',5,0,0), ('inv-real','Real item','pcs',3,0,0)",
            [],
        )
        .unwrap();
        assert!(has_dev_data_conn(&conn).unwrap());
        let deleted = wipe_dev_data_conn(&conn).unwrap();
        assert!(deleted >= 2);
        assert!(!has_dev_data_conn(&conn).unwrap());
        let remaining: i64 = conn
            .query_row("SELECT COUNT(*) FROM sales WHERE id = 's-real'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(remaining, 1);
        let real_stock: i64 = conn
            .query_row("SELECT COUNT(*) FROM inventory_items WHERE id = 'inv-real'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(real_stock, 1);
    }

    #[test]
    fn wipe_business_data_clears_everything_except_kv() {
        let conn = test_conn();
        conn.execute(
            "INSERT INTO sales (id, idempotency_key, company_id, user_id, staff_id, terminal_id, location_id, subtotal_cents, tax_cents, tip_cents, total_cents, payment_type, created_at) VALUES ('s1','s1','comp-1','u','s','t','l',100,10,0,110,'cash','2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO catalog_items (id, name, price_cents, updated_at) VALUES ('c1','Pizza',1500,0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO staff (id, name, pin_hash, role, active, updated_at) VALUES ('st1','Ana','hash','manager',1,0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO outbox (entity_type, entity_id, idempotency_key, payload, status, attempts, created_at) VALUES ('posSales','s1','s1','{}','pending',0,0)",
            [],
        )
        .unwrap();
        conn.execute("INSERT INTO kv (key, value) VALUES ('settings:v1','{}')", []).unwrap();

        let deleted = wipe_business_data_conn(&conn).unwrap();
        assert!(deleted >= 4);
        for table in ["sales", "catalog_items", "staff", "outbox"] {
            let count: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                .unwrap();
            assert_eq!(count, 0, "{table} should be empty");
        }
        let kept: i64 = conn
            .query_row("SELECT COUNT(*) FROM kv WHERE key = 'settings:v1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(kept, 1);
    }
}
