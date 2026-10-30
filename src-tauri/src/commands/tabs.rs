use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;
use tauri::State;

use crate::db::DbState;
use crate::models::{CartLine, TabRecord};

use super::outbox::requeue_conn;
use super::sales::{cents_to_decimal, line_payload};

pub fn tab_payload(tab: &TabRecord) -> serde_json::Value {
    let lines_total: i64 = tab.lines.iter().map(CartLine::total_cents).sum();
    json!({
        "id": tab.id,
        "companyId": tab.company_id,
        "userId": tab.user_id,
        "staffId": tab.staff_id,
        "terminalId": tab.terminal_id,
        "locationId": tab.location_id,
        "label": tab.label,
        "customerName": tab.customer_name,
        "status": tab.status,
        "lines": tab.lines.iter().map(line_payload).collect::<Vec<_>>(),
        "linesTotal": cents_to_decimal(lines_total),
        "saleId": tab.sale_id,
        "openedAt": tab.opened_at,
        "closedAt": tab.closed_at,
    })
}

/// Tabs are mutable until paid (they are not synced sales). Once paid, the tab
/// is frozen; the sale record is the append-only truth.
pub fn upsert_tab_conn(conn: &Connection, tab: &TabRecord) -> Result<(), String> {
    let existing: Option<String> = conn
        .query_row("SELECT status FROM tabs WHERE id = ?1", params![tab.id], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    if existing.as_deref() == Some("paid") {
        return Ok(());
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let lines_json = serde_json::to_string(&tab.lines).map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO tabs
           (id, label, customer_name, status, lines_json, sale_id,
            company_id, user_id, staff_id, terminal_id, location_id, opened_at, closed_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
         ON CONFLICT(id) DO UPDATE SET
           label = excluded.label,
           customer_name = excluded.customer_name,
           status = excluded.status,
           lines_json = excluded.lines_json,
           sale_id = excluded.sale_id,
           closed_at = excluded.closed_at",
        params![
            tab.id,
            tab.label,
            tab.customer_name,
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
    requeue_conn(&tx, "posTabs", &tab.id, &tab_payload(tab))?;
    tx.commit().map_err(|e| e.to_string())
}

fn tab_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TabRecord> {
    let lines_json: String = row.get(4)?;
    Ok(TabRecord {
        id: row.get(0)?,
        label: row.get(1)?,
        customer_name: row.get(2)?,
        status: row.get(3)?,
        lines: serde_json::from_str(&lines_json).unwrap_or_default(),
        sale_id: row.get(5)?,
        company_id: row.get(6)?,
        user_id: row.get(7)?,
        staff_id: row.get(8)?,
        terminal_id: row.get(9)?,
        location_id: row.get(10)?,
        opened_at: row.get(11)?,
        closed_at: row.get(12)?,
    })
}

const TAB_COLUMNS: &str = "id, label, customer_name, status, lines_json, sale_id,
     company_id, user_id, staff_id, terminal_id, location_id, opened_at, closed_at";

pub fn list_tabs_conn(conn: &Connection, status: Option<&str>) -> Result<Vec<TabRecord>, String> {
    let sql = match status {
        Some(_) => format!("SELECT {TAB_COLUMNS} FROM tabs WHERE status = ?1 ORDER BY opened_at"),
        None => format!("SELECT {TAB_COLUMNS} FROM tabs ORDER BY opened_at"),
    };
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = match status {
        Some(s) => stmt.query_map(params![s], tab_from_row),
        None => stmt.query_map([], tab_from_row),
    }
    .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

#[tauri::command]
pub fn upsert_tab(state: State<'_, DbState>, tab: TabRecord) -> Result<TabRecord, String> {
    let conn = super::lock_conn(&state)?;
    upsert_tab_conn(&conn, &tab)?;
    Ok(tab)
}

#[tauri::command]
pub fn list_tabs(state: State<'_, DbState>, status: Option<String>) -> Result<Vec<TabRecord>, String> {
    let conn = super::lock_conn(&state)?;
    list_tabs_conn(&conn, status.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::outbox::pending_conn;
    use crate::db::test_conn;

    fn test_tab(id: &str, status: &str) -> TabRecord {
        TabRecord {
            id: id.into(),
            label: "Table 4".into(),
            customer_name: Some("Josue".into()),
            status: status.into(),
            lines: vec![CartLine {
                id: "l1".into(),
                catalog_item_id: "c1".into(),
                name: "Pizza".into(),
                unit_price_cents: 1500,
                quantity: 1,
                taxable: true,
                modifiers: vec![],
                note: None,
            }],
            sale_id: None,
            company_id: "comp-1".into(),
            user_id: "user-1".into(),
            staff_id: "staff-1".into(),
            terminal_id: "term-1".into(),
            location_id: "loc-1".into(),
            opened_at: "2026-10-30T18:00:00.000Z".into(),
            closed_at: None,
        }
    }

    #[test]
    fn upsert_coalesces_pending_outbox() {
        let conn = test_conn();
        upsert_tab_conn(&conn, &test_tab("tab-1", "open")).unwrap();
        let mut updated = test_tab("tab-1", "open");
        updated.label = "Table 5".into();
        upsert_tab_conn(&conn, &updated).unwrap();

        let entries = pending_conn(&conn, 10).unwrap();
        assert_eq!(entries.len(), 1);
        assert!(entries[0].payload.contains("Table 5"));
    }

    #[test]
    fn paid_tab_is_frozen() {
        let conn = test_conn();
        upsert_tab_conn(&conn, &test_tab("tab-1", "open")).unwrap();
        let mut paid = test_tab("tab-1", "paid");
        paid.sale_id = Some("sale-1".into());
        paid.closed_at = Some("2026-10-30T20:00:00.000Z".into());
        upsert_tab_conn(&conn, &paid).unwrap();

        let mut reopen = test_tab("tab-1", "open");
        reopen.label = "Hacked".into();
        upsert_tab_conn(&conn, &reopen).unwrap();

        let tabs = list_tabs_conn(&conn, None).unwrap();
        assert_eq!(tabs.len(), 1);
        assert_eq!(tabs[0].status, "paid");
        assert_eq!(tabs[0].label, "Table 4");
        assert_eq!(tabs[0].sale_id.as_deref(), Some("sale-1"));
    }

    #[test]
    fn list_tabs_filters_by_status() {
        let conn = test_conn();
        upsert_tab_conn(&conn, &test_tab("tab-1", "open")).unwrap();
        upsert_tab_conn(&conn, &test_tab("tab-2", "open")).unwrap();
        let mut paid = test_tab("tab-2", "paid");
        paid.id = "tab-2".into();
        upsert_tab_conn(&conn, &paid).unwrap();
        assert_eq!(list_tabs_conn(&conn, Some("open")).unwrap().len(), 1);
        assert_eq!(list_tabs_conn(&conn, Some("paid")).unwrap().len(), 1);
        assert_eq!(list_tabs_conn(&conn, None).unwrap().len(), 2);
    }
}
