use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;
use tauri::State;

use crate::db::DbState;
use crate::models::ReversalRecord;

use super::outbox::enqueue_conn;
use super::sales::cents_to_decimal;

pub const REFUND_REASON_CODES: &[&str] = &["wrong_order", "quality", "duplicate_charge", "complaint", "other"];

fn opt_decimal(v: &Option<i64>) -> serde_json::Value {
    match v {
        Some(c) => json!(cents_to_decimal(*c)),
        None => serde_json::Value::Null,
    }
}

pub fn reversal_payload(r: &ReversalRecord) -> serde_json::Value {
    json!({
        "id": r.id,
        "saleId": r.sale_id,
        "type": r.kind,
        "reason": r.reason,
        "note": r.note,
        "amount": cents_to_decimal(r.amount_cents),
        "subtotal": opt_decimal(&r.subtotal_cents),
        "taxRefund": opt_decimal(&r.tax_cents),
        "tipRefund": opt_decimal(&r.tip_cents),
        "subtotalCents": r.subtotal_cents,
        "taxCents": r.tax_cents,
        "tipCents": r.tip_cents,
        "companyId": r.company_id,
        "userId": r.user_id,
        "staffId": r.staff_id,
        "terminalId": r.terminal_id,
        "locationId": r.location_id,
        "createdAt": r.created_at,
    })
}

/// Pro-rata breakdown of a refund amount across subtotal/tax/tip shares.
pub fn refund_breakdown(amount_cents: i64, sale_subtotal: i64, sale_tax: i64, sale_tip: i64, sale_total: i64) -> (i64, i64, i64) {
    if sale_total <= 0 || amount_cents <= 0 {
        return (amount_cents.max(0), 0, 0);
    }
    let tax_share = ((amount_cents as f64 * sale_tax as f64) / sale_total as f64)
        .round()
        .clamp(0.0, amount_cents as f64) as i64;
    let tip_share = ((amount_cents as f64 * sale_tip as f64) / sale_total as f64)
        .round()
        .clamp(0.0, (amount_cents - tax_share) as f64) as i64;
    let subtotal_share = (amount_cents - tax_share - tip_share).max(0);
    let _ = sale_subtotal;
    (subtotal_share, tax_share, tip_share)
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

    if record.kind == "refund" {
        return create_refund_conn(conn, record);
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    insert_reversal_conn(&tx, record)?;
    tx.commit().map_err(|e| e.to_string())
}

/// Validated refund: sale must exist, amount > 0, cumulative refunds ≤ sale
/// total, reason must be a known code (note required for "other"). The
/// subtotal/tax/tip breakdown is computed server-side from the sale.
fn create_refund_conn(conn: &Connection, record: &ReversalRecord) -> Result<(), String> {
    let sale_id = record
        .sale_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "A refund requires a sale".to_string())?;
    if record.amount_cents <= 0 {
        return Err("Refund amount must be greater than zero".into());
    }
    let reason = record.reason.as_deref().unwrap_or("").trim();
    if !REFUND_REASON_CODES.contains(&reason) {
        return Err(format!("Unknown refund reason code: {reason}"));
    }
    if reason == "other"
        && record
            .note
            .as_deref()
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .is_none()
    {
        return Err("A note is required for the 'other' refund reason".into());
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let sale_row: Option<(i64, i64, i64, i64)> = tx
        .query_row(
            "SELECT subtotal_cents, tax_cents, tip_cents, total_cents FROM sales WHERE id = ?1",
            params![sale_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let (sale_subtotal, sale_tax, sale_tip, sale_total) =
        sale_row.ok_or_else(|| format!("Sale {sale_id} not found"))?;

    let already_refunded: i64 = tx
        .query_row(
            "SELECT COALESCE(SUM(amount_cents), 0) FROM reversals WHERE sale_id = ?1 AND type = 'refund'",
            params![sale_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if already_refunded + record.amount_cents > sale_total {
        return Err(format!(
            "Refund exceeds remaining refundable amount ({} already refunded of {} total)",
            already_refunded, sale_total
        ));
    }

    let (subtotal_share, tax_share, tip_share) =
        refund_breakdown(record.amount_cents, sale_subtotal, sale_tax, sale_tip, sale_total);
    let mut stored = record.clone();
    stored.subtotal_cents = Some(subtotal_share);
    stored.tax_cents = Some(tax_share);
    stored.tip_cents = Some(tip_share);
    insert_reversal_conn(&tx, &stored)?;
    tx.commit().map_err(|e| e.to_string())
}

/// Insert + enqueue one reversal inside the caller's transaction so tab voids
/// stay atomic with the status change.
pub fn insert_reversal_conn(conn: &Connection, record: &ReversalRecord) -> Result<(), String> {
    conn.execute(
        "INSERT INTO reversals
           (id, sale_id, type, reason, amount_cents,
            company_id, user_id, staff_id, terminal_id, location_id, created_at,
            subtotal_cents, tax_cents, tip_cents, note)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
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
            record.subtotal_cents,
            record.tax_cents,
            record.tip_cents,
            record.note,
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
        subtotal_cents: row.get(11)?,
        tax_cents: row.get(12)?,
        tip_cents: row.get(13)?,
        note: row.get(14)?,
    })
}

const REVERSAL_COLUMNS: &str = "id, sale_id, type, reason, amount_cents,
     company_id, user_id, staff_id, terminal_id, location_id, created_at,
     subtotal_cents, tax_cents, tip_cents, note";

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
            subtotal_cents: None,
            tax_cents: None,
            tip_cents: None,
            note: None,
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

    fn insert_test_sale(conn: &Connection) {
        conn.execute(
            "INSERT INTO sales (id, idempotency_key, company_id, user_id, staff_id, terminal_id, location_id, subtotal_cents, tax_cents, tip_cents, total_cents, payment_type, taxes_json, created_at) VALUES ('sale-r', 'sale-r', 'comp-1', 'user-1', 'staff-1', 'term-1', 'loc-1', 2000, 230, 300, 2530, 'cash', '[]', '2026-10-30T12:00:00.000Z')",
            [],
        )
        .unwrap();
    }

    fn refund_record(id: &str, amount: i64, reason: &str, note: Option<&str>) -> ReversalRecord {
        ReversalRecord {
            id: id.into(),
            sale_id: Some("sale-r".into()),
            kind: "refund".into(),
            reason: Some(reason.into()),
            amount_cents: amount,
            company_id: "comp-1".into(),
            user_id: "user-1".into(),
            staff_id: "cashier-1".into(),
            terminal_id: "term-1".into(),
            location_id: "loc-1".into(),
            created_at: "2026-10-31T10:00:00.000Z".into(),
            subtotal_cents: None,
            tax_cents: None,
            tip_cents: None,
            note: note.map(|n| n.to_string()),
        }
    }

    #[test]
    fn refund_breakdown_is_pro_rata() {
        assert_eq!(refund_breakdown(1265, 2000, 230, 300, 2530), (1000, 115, 150));
        assert_eq!(refund_breakdown(2530, 2000, 230, 300, 2530), (2000, 230, 300));
        let (sub, tax, tip) = refund_breakdown(100, 2000, 230, 300, 2530);
        assert_eq!(sub + tax + tip, 100);
    }

    #[test]
    fn refund_validates_and_stores_breakdown() {
        let conn = test_conn();
        insert_test_sale(&conn);
        create_reversal_conn(&conn, &refund_record("ref-1", 1265, "wrong_order", None)).unwrap();
        let list = list_reversals_conn(&conn, 10).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].subtotal_cents, Some(1000));
        assert_eq!(list[0].tax_cents, Some(115));
        assert_eq!(list[0].tip_cents, Some(150));
        // Cumulative cap: another 1266 exceeds remaining 1265.
        assert!(create_reversal_conn(&conn, &refund_record("ref-2", 1266, "quality", None)).is_err());
        // Exactly remaining is allowed.
        create_reversal_conn(&conn, &refund_record("ref-3", 1265, "quality", None)).unwrap();
    }

    #[test]
    fn refund_rejects_bad_inputs() {
        let conn = test_conn();
        insert_test_sale(&conn);
        assert!(create_reversal_conn(&conn, &refund_record("ref-x", 0, "quality", None)).is_err());
        assert!(create_reversal_conn(&conn, &refund_record("ref-x", 100, "bogus", None)).is_err());
        assert!(create_reversal_conn(&conn, &refund_record("ref-x", 100, "other", None)).is_err());
        assert!(create_reversal_conn(&conn, &refund_record("ref-x", 100, "other", Some(""))).is_err());
        let mut unknown = refund_record("ref-x", 100, "quality", None);
        unknown.sale_id = Some("nope".into());
        assert!(create_reversal_conn(&conn, &unknown).is_err());
    }
}
