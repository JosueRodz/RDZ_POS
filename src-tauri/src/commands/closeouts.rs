use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;
use tauri::State;

use crate::db::DbState;
use crate::models::CloseoutRecord;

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
}
