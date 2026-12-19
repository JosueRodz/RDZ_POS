use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;
use tauri::State;

use crate::db::DbState;
use crate::models::ReversalRecord;

use super::outbox::enqueue_conn;
use super::sales::cents_to_decimal;

pub fn reversal_payload(r: &ReversalRecord) -> serde_json::Value {
    json!({
        "id": r.id,
        "saleId": r.sale_id,
        "type": r.kind,
        "reason": r.reason,
        "amount": cents_to_decimal(r.amount_cents),
        "companyId": r.company_id,
        "userId": r.user_id,
        "staffId": r.staff_id,
        "terminalId": r.terminal_id,
        "locationId": r.location_id,
        "createdAt": r.created_at,
    })
}

/// Append-only: reversals are separate records; the original sale is never
/// modified (integration doc §3/§7).
pub fn create_reversal_conn(conn: &Connection, record: &ReversalRecord) -> Result<(), String> {
    let exists: bool = conn
        .query_row("SELECT 1 FROM reversals WHERE id = ?1", params![record.id], |_| Ok(true))
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or(false);
    if exists {
        return Ok(());
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    insert_reversal_conn(&tx, record)?;
    tx.commit().map_err(|e| e.to_string())
}

/// Insert + enqueue one reversal inside the caller's transaction so tab voids
/// stay atomic with the status change.
pub fn insert_reversal_conn(conn: &Connection, record: &ReversalRecord) -> Result<(), String> {
    conn.execute(
        "INSERT INTO reversals
           (id, sale_id, type, reason, amount_cents,
            company_id, user_id, staff_id, terminal_id, location_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            record.id,
            record.sale_id,
            record.kind,
            record.reason,
            record.amount_cents,
            record.company_id,
            record.user_id,
            record.staff_id,
            record.terminal_id,
            record.location_id,
            record.created_at,
        ],
    )
    .map_err(|e| e.to_string())?;
    enqueue_conn(conn, "posReversals", &record.id, &record.id, &reversal_payload(record))
}

fn reversal_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ReversalRecord> {
    Ok(ReversalRecord {
        id: row.get(0)?,
        sale_id: row.get(1)?,
        kind: row.get(2)?,
        reason: row.get(3)?,
        amount_cents: row.get(4)?,
        company_id: row.get(5)?,
        user_id: row.get(6)?,
        staff_id: row.get(7)?,
        terminal_id: row.get(8)?,
        location_id: row.get(9)?,
        created_at: row.get(10)?,
    })
}

const REVERSAL_COLUMNS: &str = "id, sale_id, type, reason, amount_cents,
     company_id, user_id, staff_id, terminal_id, location_id, created_at";

pub fn list_reversals_conn(conn: &Connection, limit: i64) -> Result<Vec<ReversalRecord>, String> {
    let sql = format!("SELECT {REVERSAL_COLUMNS} FROM reversals ORDER BY created_at DESC LIMIT ?1");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![limit], reversal_from_row)
        .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

#[tauri::command]
pub fn create_reversal(
    state: State<'_, DbState>,
    record: ReversalRecord,
) -> Result<ReversalRecord, String> {
    let conn = super::lock_conn(&state)?;
    create_reversal_conn(&conn, &record)?;
    Ok(record)
}

#[tauri::command]
pub fn list_reversals(
    state: State<'_, DbState>,
    limit: Option<i64>,
) -> Result<Vec<ReversalRecord>, String> {
    let conn = super::lock_conn(&state)?;
    list_reversals_conn(&conn, limit.unwrap_or(100).clamp(1, 1000))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_conn;

    fn test_reversal(id: &str) -> ReversalRecord {
        ReversalRecord {
            id: id.into(),
            sale_id: Some("sale-1".into()),
            kind: "void".into(),
            reason: Some("customer changed mind".into()),
            amount_cents: 2865,
            company_id: "comp-1".into(),
            user_id: "user-1".into(),
            staff_id: "mgr-1".into(),
            terminal_id: "term-1".into(),
            location_id: "loc-1".into(),
            created_at: "2026-10-30T20:30:00.000Z".into(),
        }
    }

    #[test]
    fn reversal_persists_enqueues_and_dedupes() {
        let conn = test_conn();
        create_reversal_conn(&conn, &test_reversal("rev-1")).unwrap();
        create_reversal_conn(&conn, &test_reversal("rev-1")).unwrap();

        let list = list_reversals_conn(&conn, 10).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].kind, "void");
        assert_eq!(list[0].sale_id.as_deref(), Some("sale-1"));

        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM outbox", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn reversal_does_not_touch_the_sale() {
        use crate::commands::sales::{create_sale_conn, get_sale_conn};
        use crate::models::{CartLine, SaleRecord, TaxLine};

        let conn = test_conn();
        let sale = SaleRecord {
            id: "sale-1".into(),
            company_id: "comp-1".into(),
            user_id: "user-1".into(),
            staff_id: "staff-1".into(),
            terminal_id: "term-1".into(),
            location_id: "loc-1".into(),
            items: vec![CartLine {
                id: "l1".into(),
                catalog_item_id: "c1".into(),
                name: "Burger".into(),
                unit_price_cents: 1000,
                quantity: 1,
                taxable: true,
                modifiers: vec![],
                note: None, fired: false, discount: None,
            }],
            subtotal_cents: 1000,
            taxes: vec![TaxLine { name: "IVU Estatal".into(), percentage: 10.5, amount_cents: 105 }],
            tip_cents: 0,
            total_cents: 1105,
            payment_type: "cash".into(),
            tab_id: None,
            created_at: "2026-10-30T12:00:00.000Z".into(),
            order_discount: None,
        };
        create_sale_conn(&conn, &sale).unwrap();
        create_reversal_conn(&conn, &test_reversal("rev-1")).unwrap();

        let loaded = get_sale_conn(&conn, "sale-1").unwrap().unwrap();
        assert_eq!(loaded.total_cents, 1105);
        assert_eq!(loaded.items.len(), 1);
    }
}
