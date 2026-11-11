use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;
use tauri::State;

use crate::db::DbState;
use crate::models::{CloseoutRecord, InvoiceLink};

use super::invoice_links::{
    insert_invoice_link_conn, invoice_date_key, next_invoice_seq_conn,
};
use super::outbox::enqueue_conn;
use super::sales::cents_to_decimal;

pub fn closeout_payload(c: &CloseoutRecord) -> serde_json::Value {
    let totals: serde_json::Map<String, serde_json::Value> = c
        .totals_by_payment
        .iter()
        .map(|(k, v)| (k.clone(), json!(cents_to_decimal(*v))))
        .collect();
    json!({
        "id": c.id,
        "businessDate": c.business_date,
        "cashCount": cents_to_decimal(c.cash_count_cents),
        "totalsByPayment": totals,
        "salesCount": c.sales_count,
        "reversalsCount": c.reversals_count,
        "companyId": c.company_id,
        "userId": c.user_id,
        "staffId": c.staff_id,
        "terminalId": c.terminal_id,
        "locationId": c.location_id,
        "createdAt": c.created_at,
    })
}

pub fn create_closeout_conn(conn: &Connection, record: &CloseoutRecord) -> Result<(), String> {
    let exists: bool = conn
        .query_row("SELECT 1 FROM closeouts WHERE id = ?1", params![record.id], |_| Ok(true))
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or(false);
    if exists {
        return Ok(());
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let totals_json = serde_json::to_string(&record.totals_by_payment).map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO closeouts
           (id, business_date, cash_count_cents, totals_json, sales_count, reversals_count,
            company_id, user_id, staff_id, terminal_id, location_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            record.id,
            record.business_date,
            record.cash_count_cents,
            totals_json,
            record.sales_count,
            record.reversals_count,
            record.company_id,
            record.user_id,
            record.staff_id,
            record.terminal_id,
            record.location_id,
            record.created_at,
        ],
    )
    .map_err(|e| e.to_string())?;
    enqueue_conn(&tx, "posCloseouts", &record.id, &record.id, &closeout_payload(record))?;
    tx.commit().map_err(|e| e.to_string())
}

pub fn list_closeouts_conn(conn: &Connection, limit: i64) -> Result<Vec<CloseoutRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, business_date, cash_count_cents, totals_json, sales_count,
                    reversals_count, company_id, user_id, staff_id, terminal_id,
                    location_id, created_at
             FROM closeouts ORDER BY business_date DESC LIMIT ?1",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![limit], |row| {
            let totals_json: String = row.get(3)?;
            Ok(CloseoutRecord {
                id: row.get(0)?,
                business_date: row.get(1)?,
                cash_count_cents: row.get(2)?,
                totals_by_payment: serde_json::from_str(&totals_json).unwrap_or_default(),
                sales_count: row.get(4)?,
                reversals_count: row.get(5)?,
                company_id: row.get(6)?,
                user_id: row.get(7)?,
                staff_id: row.get(8)?,
                terminal_id: row.get(9)?,
                location_id: row.get(10)?,
                created_at: row.get(11)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

#[tauri::command]
pub fn create_closeout(
    state: State<'_, DbState>,
    record: CloseoutRecord,
) -> Result<CloseoutRecord, String> {
    let conn = super::lock_conn(&state)?;
    create_closeout_conn(&conn, &record)?;
    Ok(record)
}

#[tauri::command]
pub fn list_closeouts(
    state: State<'_, DbState>,
    limit: Option<i64>,
) -> Result<Vec<CloseoutRecord>, String> {
    let conn = super::lock_conn(&state)?;
    list_closeouts_conn(&conn, limit.unwrap_or(60).clamp(1, 366))
}

#[tauri::command]
pub fn server_now_ms() -> i64 {
    crate::db::now_ms()
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloseDayInput {
    pub closeout: CloseoutRecord,
    #[serde(default)]
    pub invoice: Option<serde_json::Value>,
    #[serde(default)]
    pub sale_ids: Vec<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloseDayResult {
    pub closeout_id: String,
    pub invoice_id: Option<String>,
}

/// Transactional day close: blocks on open tabs, appends the closeout, and on
/// the first close of a terminal/day posts one Daily Summary Invoice plus a
/// posInvoiceLinks row per sale. Re-closes append audit records only; a retried
/// close with the same ids is a no-op (integration doc §4).
pub fn close_day_conn(conn: &Connection, input: &CloseDayInput) -> Result<CloseDayResult, String> {
    let record = &input.closeout;
    let open_tabs: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM tabs
             WHERE status = 'open' AND company_id = ?1 AND terminal_id = ?2 AND location_id = ?3",
            params![record.company_id, record.terminal_id, record.location_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if open_tabs > 0 {
        return Err(format!(
            "{open_tabs} open tab(s) must be paid, voided, or discarded before closing the day"
        ));
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;

    let exists: bool = tx
        .query_row(
            "SELECT 1 FROM closeouts WHERE id = ?1",
            params![record.id],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or(false);
    if !exists {
        let totals_json =
            serde_json::to_string(&record.totals_by_payment).map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO closeouts
               (id, business_date, cash_count_cents, totals_json, sales_count, reversals_count,
                company_id, user_id, staff_id, terminal_id, location_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                record.id,
                record.business_date,
                record.cash_count_cents,
                totals_json,
                record.sales_count,
                record.reversals_count,
                record.company_id,
                record.user_id,
                record.staff_id,
                record.terminal_id,
                record.location_id,
                record.created_at,
            ],
        )
        .map_err(|e| e.to_string())?;
        enqueue_conn(
            &tx,
            "posCloseouts",
            &record.id,
            &record.id,
            &closeout_payload(record),
        )?;
    }

    // Supplemental-invoice model: each close posts a NEW invoice covering only
    // the day's sales that are not yet linked (first close = whole day; a later
    // close after new sales = the delta). No unlinked sales -> no invoice.
    let mut invoice_id: Option<String> = None;
    if let Some(mut draft) = input.invoice.clone() {
        let mut linked: std::collections::HashSet<String> = std::collections::HashSet::new();
        if !input.sale_ids.is_empty() {
            let placeholders = vec!["?"; input.sale_ids.len()].join(",");
            let mut stmt = tx
                .prepare(&format!(
                    "SELECT sale_id FROM invoice_links WHERE sale_id IN ({placeholders})"
                ))
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(rusqlite::params_from_iter(input.sale_ids.iter()), |r| {
                    r.get::<_, String>(0)
                })
                .map_err(|e| e.to_string())?;
            for row in rows {
                linked.insert(row.map_err(|e| e.to_string())?);
            }
        }
        let unlinked: Vec<String> = input
            .sale_ids
            .iter()
            .filter(|id| !linked.contains(*id))
            .cloned()
            .collect();
        if !unlinked.is_empty() {
            let date_key = invoice_date_key(&record.business_date);
            let seq = next_invoice_seq_conn(&tx, &date_key)?;
            let id = format!("INV{}-{:04}", date_key, seq);
            draft["id"] = json!(id);
            draft["invoiceNumber"] = json!(id);
            draft["closeoutId"] = json!(record.id);
            draft["saleIds"] = json!(unlinked);
            enqueue_conn(&tx, "invoices", &id, &id, &draft)?;
            for sale_id in &unlinked {
                let link = InvoiceLink {
                    sale_id: sale_id.clone(),
                    invoice_id: id.clone(),
                    company_id: record.company_id.clone(),
                    user_id: record.user_id.clone(),
                    terminal_id: record.terminal_id.clone(),
                    location_id: record.location_id.clone(),
                    created_at: record.created_at.clone(),
                };
                insert_invoice_link_conn(&tx, &link)?;
            }
            invoice_id = Some(id);
        }
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(CloseDayResult {
        closeout_id: record.id.clone(),
        invoice_id,
    })
}

#[tauri::command]
pub fn close_day(
    state: State<'_, DbState>,
    input: CloseDayInput,
) -> Result<CloseDayResult, String> {
    let conn = super::lock_conn(&state)?;
    close_day_conn(&conn, &input)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_conn;
    use std::collections::HashMap;

    fn test_closeout(id: &str) -> CloseoutRecord {
        CloseoutRecord {
            id: id.into(),
            business_date: "2026-10-30".into(),
            cash_count_cents: 45_000,
            totals_by_payment: HashMap::from([
                ("cash".to_string(), 20_000_i64),
                ("card".to_string(), 15_000_i64),
                ("ath_movil".to_string(), 10_000_i64),
            ]),
            sales_count: 12,
            reversals_count: 1,
            company_id: "comp-1".into(),
            user_id: "user-1".into(),
            staff_id: "mgr-1".into(),
            terminal_id: "term-1".into(),
            location_id: "loc-1".into(),
            created_at: "2026-10-30T23:30:00.000Z".into(),
        }
    }

    #[test]
    fn closeout_persists_and_enqueues() {
        let conn = test_conn();
        create_closeout_conn(&conn, &test_closeout("close-1")).unwrap();
        create_closeout_conn(&conn, &test_closeout("close-1")).unwrap();

        let list = list_closeouts_conn(&conn, 10).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].sales_count, 12);
        assert_eq!(list[0].totals_by_payment.get("cash"), Some(&20_000));

        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM outbox WHERE entity_type = 'posCloseouts'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn payload_converts_totals_to_decimals() {
        let payload = closeout_payload(&test_closeout("close-1"));
        assert_eq!(payload["cashCount"].as_f64().unwrap(), 450.0);
        assert_eq!(payload["totalsByPayment"]["cash"].as_f64().unwrap(), 200.0);
        assert_eq!(payload["businessDate"], "2026-10-30");
    }

    fn insert_open_tab(conn: &Connection, id: &str) {
        conn.execute(
            "INSERT INTO tabs
               (id, label, status, company_id, user_id, staff_id, terminal_id, location_id, opened_at)
             VALUES (?1, 'Table 2', 'open', 'comp-1', 'user-1', 'mgr-1', 'term-1', 'loc-1', '2026-10-30T10:00:00.000Z')",
            params![id],
        )
        .unwrap();
    }

    fn close_input(id: &str, sale_ids: Vec<String>) -> CloseDayInput {
        CloseDayInput {
            closeout: test_closeout(id),
            invoice: Some(json!({ "type": "daily-summary", "lines": [] })),
            sale_ids,
        }
    }

    #[test]
    fn close_day_blocks_while_tabs_are_open() {
        let conn = test_conn();
        insert_open_tab(&conn, "tab-open");
        let blocked = close_day_conn(
            &conn,
            &close_input("close-1", vec!["sale-1".into()]),
        );
        assert!(blocked.is_err());
        assert!(blocked.unwrap_err().contains("open tab"));

        conn.execute("UPDATE tabs SET status = 'paid' WHERE id = 'tab-open'", [])
            .unwrap();
        let result = close_day_conn(&conn, &close_input("close-1", vec!["sale-1".into()]))
            .unwrap();
        assert_eq!(result.invoice_id.as_deref(), Some("INV20261030-0001"));
    }

    #[test]
    fn close_day_posts_invoice_once_and_links_every_sale() {
        let conn = test_conn();
        let first =
            close_day_conn(&conn, &close_input("close-1", vec!["s1".into(), "s2".into()])).unwrap();
        assert_eq!(first.invoice_id.as_deref(), Some("INV20261030-0001"));

        let links: i64 = conn
            .query_row("SELECT COUNT(*) FROM invoice_links", [], |r| r.get(0))
            .unwrap();
        assert_eq!(links, 2);
        let invoice_out: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM outbox WHERE entity_type = 'invoices'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(invoice_out, 1);
        let link_out: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM outbox WHERE entity_type = 'posInvoiceLinks'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(link_out, 2);

        // re-close the same day: new closeout, no second invoice
        let second =
            close_day_conn(&conn, &close_input("close-2", vec!["s1".into(), "s2".into()])).unwrap();
        assert!(second.invoice_id.is_none());
        let closeouts: i64 = conn
            .query_row("SELECT COUNT(*) FROM closeouts", [], |r| r.get(0))
            .unwrap();
        assert_eq!(closeouts, 2);
    }

    #[test]
    fn close_day_retry_is_idempotent_and_empty_days_skip_invoice() {
        let conn = test_conn();
        let input = close_input("close-1", vec!["s1".into()]);
        close_day_conn(&conn, &input).unwrap();
        let retry = close_day_conn(&conn, &input).unwrap();
        assert!(retry.invoice_id.is_none());
        let closeouts: i64 = conn
            .query_row("SELECT COUNT(*) FROM closeouts", [], |r| r.get(0))
            .unwrap();
        assert_eq!(closeouts, 1);

        let empty = close_day_conn(&conn, &close_input("close-2", vec![])).unwrap();
        assert!(empty.invoice_id.is_none());
    }

    #[test]
    fn close_day_reposts_supplemental_invoice_for_new_sales() {
        let conn = test_conn();
        let first =
            close_day_conn(&conn, &close_input("close-1", vec!["s1".into(), "s2".into()]))
                .unwrap();
        assert_eq!(first.invoice_id.as_deref(), Some("INV20261030-0001"));

        // A new sale s3 arrives after the first close; re-closing with all
        // three invoices only the unlinked s3 as a supplemental invoice.
        let second = close_day_conn(
            &conn,
            &close_input("close-2", vec!["s1".into(), "s2".into(), "s3".into()]),
        )
        .unwrap();
        assert_eq!(second.invoice_id.as_deref(), Some("INV20261030-0002"));

        let payload: String = conn
            .query_row(
                "SELECT payload FROM outbox WHERE entity_type = 'invoices' AND entity_id = 'INV20261030-0002'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(payload.contains("s3"));
        assert!(!payload.contains("s1"));

        let link: String = conn
            .query_row(
                "SELECT invoice_id FROM invoice_links WHERE sale_id = 's3'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(link, "INV20261030-0002");
    }
}
