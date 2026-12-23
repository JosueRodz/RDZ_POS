use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;
use tauri::State;

use crate::db::DbState;
use crate::models::{CartLine, ReversalRecord, TabRecord};

use super::outbox::requeue_conn;
use super::reversals::insert_reversal_conn;
use super::sales::{cents_to_decimal, line_discount_cents, line_payload};

/// Terminal tab statuses can never be reopened or edited.
fn is_terminal(status: &str) -> bool {
    matches!(status, "paid" | "voided" | "cancelled" | "merged")
}

fn now_iso(conn: &Connection) -> Result<String, String> {
    conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| r.get(0))
        .map_err(|e| e.to_string())
}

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
        "tableNumber": tab.table_number,
        "tabType": tab.tab_type,
        "guestName": tab.guest_name.clone().or(tab.customer_name.clone()),
        "guestCount": tab.guest_count,
        "status": tab.status,
        "lines": tab.lines.iter().map(line_payload).collect::<Vec<_>>(),
        "orderDiscount": match &tab.order_discount {
            Some(d) => crate::commands::sales::order_discount_payload(d, crate::commands::sales::discount_amount_cents(lines_total, &d.kind, d.percent, d.fixed_cents)),
            None => serde_json::Value::Null,
        },
        "linesTotal": cents_to_decimal(lines_total),
        "saleId": tab.sale_id,
        "openedAt": tab.opened_at,
        "closedAt": tab.closed_at,
        "mergedIntoTabId": tab.merged_into_tab_id,
    })
}

/// Tabs are mutable until they reach a terminal status (paid/voided/cancelled).
/// Once terminal, the tab is frozen; the sale or reversal record is the truth.
pub fn upsert_tab_conn(conn: &Connection, tab: &TabRecord) -> Result<(), String> {
    let existing: Option<String> = conn
        .query_row("SELECT status FROM tabs WHERE id = ?1", params![tab.id], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    if existing.as_deref().map(is_terminal).unwrap_or(false) {
        return Ok(());
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    write_tab_tx(&tx, tab)?;
    tx.commit().map_err(|e| e.to_string())
}

/// Insert/update one tab row + its `posTabs` outbox entry inside an existing
/// transaction (shared by upsert, item-move, and tab-merge so multi-tab writes
/// commit atomically).
fn write_tab_tx(tx: &Connection, tab: &TabRecord) -> Result<(), String> {
    let lines_json = serde_json::to_string(&tab.lines).map_err(|e| e.to_string())?;
    let order_discount_json: Option<String> = tab
        .order_discount
        .as_ref()
        .map(|d| serde_json::to_string(d))
        .transpose()
        .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO tabs
           (id, label, customer_name, table_number, tab_type, guest_name, guest_count,
            status, lines_json, sale_id,
            company_id, user_id, staff_id, terminal_id, location_id, opened_at, closed_at, order_discount_json, merged_into_tab_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
         ON CONFLICT(id) DO UPDATE SET
           label = excluded.label,
           customer_name = excluded.customer_name,
           table_number = excluded.table_number,
           tab_type = excluded.tab_type,
           guest_name = excluded.guest_name,
           guest_count = excluded.guest_count,
           status = excluded.status,
           lines_json = excluded.lines_json,
           order_discount_json = excluded.order_discount_json,
           sale_id = excluded.sale_id,
           closed_at = excluded.closed_at,
           merged_into_tab_id = excluded.merged_into_tab_id",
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
            order_discount_json,
            tab.merged_into_tab_id,
        ],
    )
    .map_err(|e| e.to_string())?;
    requeue_conn(tx, "posTabs", &tab.id, &tab_payload(tab))
}

fn tab_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TabRecord> {
    let lines_json: String = row.get(8)?;
    let order_discount_json: Option<String> = row.get(17)?;
    Ok(TabRecord {
        id: row.get(0)?,
        label: row.get(1)?,
        customer_name: row.get(2)?,
        table_number: row.get(3)?,
        tab_type: row.get(4)?,
        guest_name: row.get(5)?,
        guest_count: row.get(6)?,
        status: row.get(7)?,
        lines: serde_json::from_str(&lines_json).unwrap_or_default(),
        order_discount: order_discount_json
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok()),
        sale_id: row.get(9)?,
        company_id: row.get(10)?,
        user_id: row.get(11)?,
        staff_id: row.get(12)?,
        terminal_id: row.get(13)?,
        location_id: row.get(14)?,
        opened_at: row.get(15)?,
        closed_at: row.get(16)?,
        merged_into_tab_id: row.get(18)?,
    })
}

const TAB_COLUMNS: &str = "id, label, customer_name, table_number, tab_type, guest_name,
     guest_count, status, lines_json, sale_id,
     company_id, user_id, staff_id, terminal_id, location_id, opened_at, closed_at, order_discount_json, merged_into_tab_id";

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

pub fn get_tab_conn(conn: &Connection, id: &str) -> Result<Option<TabRecord>, String> {
    let sql = format!("SELECT {TAB_COLUMNS} FROM tabs WHERE id = ?1");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let row = stmt
        .query_map(params![id], tab_from_row)
        .map_err(|e| e.to_string())?
        .next()
        .transpose()
        .map_err(|e| e.to_string())?;
    Ok(row)
}

/// Manager void of a non-empty open tab: sets the tab to `voided` (lines kept
/// for audit) and appends exactly one `void` reversal with no saleId, in a
/// single transaction. Both changes reach Firestore through the outbox.
pub fn void_tab_conn(
    conn: &Connection,
    tab_id: &str,
    reason: &str,
    amount_cents: i64,
    staff_id: &str,
) -> Result<TabRecord, String> {
    let reason = reason.trim();
    if reason.is_empty() {
        return Err("A void reason is required".into());
    }
    if amount_cents <= 0 {
        return Err("Void amount must be greater than zero".into());
    }
    let mut tab = get_tab_conn(conn, tab_id)?
        .ok_or_else(|| format!("tab {tab_id} not found"))?;
    if tab.status != "open" {
        return Err("Only open tabs can be voided".into());
    }
    if tab.lines.is_empty() {
        return Err("Empty tabs must be discarded, not voided".into());
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let closed_at = now_iso(&tx)?;
    tab.status = "voided".into();
    tab.closed_at = Some(closed_at.clone());
    tab.staff_id = staff_id.to_string();
    let lines_json = serde_json::to_string(&tab.lines).map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE tabs SET status = 'voided', closed_at = ?1, staff_id = ?2, lines_json = ?3 WHERE id = ?4",
        params![closed_at, staff_id, lines_json, tab.id],
    )
    .map_err(|e| e.to_string())?;
    requeue_conn(&tx, "posTabs", &tab.id, &tab_payload(&tab))?;

    let reversal = ReversalRecord {
        id: uuid::Uuid::new_v4().to_string(),
        sale_id: None,
        kind: "void".into(),
        reason: Some(reason.to_string()),
        amount_cents,
        company_id: tab.company_id.clone(),
        user_id: tab.user_id.clone(),
        staff_id: staff_id.to_string(),
        terminal_id: tab.terminal_id.clone(),
        location_id: tab.location_id.clone(),
        created_at: closed_at,
        subtotal_cents: None,
        tax_cents: None,
        tip_cents: None,
        note: None,
    };
    insert_reversal_conn(&tx, &reversal)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(tab)
}

/// Empty tabs may be discarded by any staff member: status becomes
/// `cancelled` and no reversal is created.
pub fn cancel_tab_conn(conn: &Connection, tab_id: &str) -> Result<TabRecord, String> {
    let mut tab = get_tab_conn(conn, tab_id)?
        .ok_or_else(|| format!("tab {tab_id} not found"))?;
    if tab.status != "open" {
        return Err("Only open tabs can be cancelled".into());
    }
    if !tab.lines.is_empty() {
        return Err("Only empty tabs can be discarded; non-empty tabs need a manager void".into());
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let closed_at = now_iso(&tx)?;
    tab.status = "cancelled".into();
    tab.closed_at = Some(closed_at.clone());
    tx.execute(
        "UPDATE tabs SET status = 'cancelled', closed_at = ?1 WHERE id = ?2",
        params![closed_at, tab.id],
    )
    .map_err(|e| e.to_string())?;
    requeue_conn(&tx, "posTabs", &tab.id, &tab_payload(&tab))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(tab)
}

/// Both tabs must share scope + table and be open (move/merge precondition).
fn validate_tab_pair(source: &TabRecord, destination: &TabRecord) -> Result<(), String> {
    if source.id == destination.id {
        return Err("Source and destination tabs must be different".into());
    }
    if source.status != "open" || destination.status != "open" {
        return Err("Only open tabs can move or merge items".into());
    }
    let same_scope = source.company_id == destination.company_id
        && source.user_id == destination.user_id
        && source.terminal_id == destination.terminal_id
        && source.location_id == destination.location_id;
    if !same_scope {
        return Err("Tabs belong to different scopes".into());
    }
    if source.table_number != destination.table_number || source.tab_type != destination.tab_type {
        return Err("Items can only move or merge between tabs on the same table".into());
    }
    Ok(())
}

fn stamp_line_discount(line: &mut CartLine) {
    if line.discount.is_some() {
        let amount = line_discount_cents(line);
        if let Some(d) = &mut line.discount {
            d.amount_cents = amount;
        }
    }
}

fn discounts_match(a: &CartLine, b: &CartLine) -> bool {
    match (&a.discount, &b.discount) {
        (None, None) => true,
        (Some(x), Some(y)) => {
            x.kind == y.kind
                && x.percent == y.percent
                && x.fixed_cents == y.fixed_cents
                && x.reason_text == y.reason_text
                && x.applied_by == y.applied_by
        }
        _ => false,
    }
}

/// Fold `incoming` into `lines`: merge quantities into a matching line
/// (item+modifiers+note+fired+discount) or append as a new line.
fn merge_line_into(lines: &mut Vec<CartLine>, incoming: CartLine) {
    let existing = lines.iter_mut().find(|l| {
        l.catalog_item_id == incoming.catalog_item_id
            && l.unit_price_cents == incoming.unit_price_cents
            && l.taxable == incoming.taxable
            && l.modifiers == incoming.modifiers
            && l.note == incoming.note
            && l.fired == incoming.fired
            && discounts_match(l, &incoming)
    });
    match existing {
        Some(l) => {
            l.quantity += incoming.quantity;
            stamp_line_discount(l);
        }
        None => lines.push(incoming),
    }
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)] // staff_id reserved for audit stamping
pub struct MoveTabLineInput {
    pub source_tab_id: String,
    pub destination_tab_id: String,
    pub line_id: String,
    pub quantity: i64,
    #[serde(default)]
    pub staff_id: String,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveTabLineResult {
    pub source: TabRecord,
    pub destination: TabRecord,
}

/// Move part (or all) of one line from an open tab to another open tab on the
/// same table, in a single transaction. The moved portion keeps its discount
/// unless the destination has an order discount (then it is stripped). If the
/// source tab becomes empty it is auto-discarded (cancelled).
pub fn move_tab_line_conn(
    conn: &Connection,
    input: &MoveTabLineInput,
) -> Result<MoveTabLineResult, String> {
    if input.quantity <= 0 {
        return Err("Move quantity must be greater than zero".into());
    }
    let mut source = get_tab_conn(conn, &input.source_tab_id)?
        .ok_or_else(|| format!("tab {} not found", input.source_tab_id))?;
    let mut destination = get_tab_conn(conn, &input.destination_tab_id)?
        .ok_or_else(|| format!("tab {} not found", input.destination_tab_id))?;
    validate_tab_pair(&source, &destination)?;

    let idx = source
        .lines
        .iter()
        .position(|l| l.id == input.line_id)
        .ok_or_else(|| format!("line {} not found on source tab", input.line_id))?;
    if input.quantity > source.lines[idx].quantity {
        return Err("Move quantity exceeds the line quantity".into());
    }

    let mut moved = source.lines[idx].clone();
    moved.quantity = input.quantity;
    if moved.discount.is_some() && destination.order_discount.is_some() {
        moved.discount = None;
    } else {
        stamp_line_discount(&mut moved);
    }

    if input.quantity == source.lines[idx].quantity {
        source.lines.remove(idx);
    } else {
        source.lines[idx].quantity -= input.quantity;
        stamp_line_discount(&mut source.lines[idx]);
    }
    merge_line_into(&mut destination.lines, moved);

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    if source.lines.is_empty() {
        source.status = "cancelled".into();
        source.closed_at = Some(now_iso(&tx)?);
        source.order_discount = None;
    }
    write_tab_tx(&tx, &source)?;
    write_tab_tx(&tx, &destination)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(MoveTabLineResult { source, destination })
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)] // staff_id reserved for audit stamping
pub struct MergeTabsInput {
    pub source_tab_id: String,
    pub destination_tab_id: String,
    #[serde(default)]
    pub staff_id: String,
}

/// Fold every source line into the destination tab (same table, both open) in
/// one transaction. Destination discount setup wins: the source order discount
/// is dropped, and source line discounts are stripped when the destination
/// keeps an order discount. The source freezes as `merged` pointing at the
/// destination; its lines are cleared (the destination is the truth).
pub fn merge_tabs_conn(
    conn: &Connection,
    input: &MergeTabsInput,
) -> Result<MoveTabLineResult, String> {
    let mut source = get_tab_conn(conn, &input.source_tab_id)?
        .ok_or_else(|| format!("tab {} not found", input.source_tab_id))?;
    let mut destination = get_tab_conn(conn, &input.destination_tab_id)?
        .ok_or_else(|| format!("tab {} not found", input.destination_tab_id))?;
    validate_tab_pair(&source, &destination)?;

    let destination_has_order_discount = destination.order_discount.is_some();
    for mut line in std::mem::take(&mut source.lines) {
        if line.discount.is_some() && destination_has_order_discount {
            line.discount = None;
        } else {
            stamp_line_discount(&mut line);
        }
        merge_line_into(&mut destination.lines, line);
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    source.status = "merged".into();
    source.merged_into_tab_id = Some(destination.id.clone());
    source.closed_at = Some(now_iso(&tx)?);
    source.order_discount = None;
    write_tab_tx(&tx, &source)?;
    write_tab_tx(&tx, &destination)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(MoveTabLineResult { source, destination })
}

#[tauri::command]
pub fn move_tab_line(
    state: State<'_, DbState>,
    input: MoveTabLineInput,
) -> Result<MoveTabLineResult, String> {
    let conn = super::lock_conn(&state)?;
    move_tab_line_conn(&conn, &input)
}

#[tauri::command]
pub fn merge_tabs(
    state: State<'_, DbState>,
    input: MergeTabsInput,
) -> Result<MoveTabLineResult, String> {
    let conn = super::lock_conn(&state)?;
    merge_tabs_conn(&conn, &input)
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

#[tauri::command]
pub fn get_tab(state: State<'_, DbState>, id: String) -> Result<Option<TabRecord>, String> {
    let conn = super::lock_conn(&state)?;
    get_tab_conn(&conn, &id)
}

#[tauri::command]
pub fn void_tab(
    state: State<'_, DbState>,
    tab_id: String,
    reason: String,
    amount_cents: i64,
    staff_id: String,
) -> Result<TabRecord, String> {
    let conn = super::lock_conn(&state)?;
    void_tab_conn(&conn, &tab_id, &reason, amount_cents, &staff_id)
}

#[tauri::command]
pub fn cancel_tab(state: State<'_, DbState>, tab_id: String) -> Result<TabRecord, String> {
    let conn = super::lock_conn(&state)?;
    cancel_tab_conn(&conn, &tab_id)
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
            table_number: Some(4),
            tab_type: "dine_in".into(),
            guest_name: Some("Josue".into()),
            guest_count: Some(2),
            status: status.into(),
            lines: vec![CartLine {
                id: "l1".into(),
                catalog_item_id: "c1".into(),
                name: "Pizza".into(),
                unit_price_cents: 1500,
                quantity: 1,
                taxable: true,
                modifiers: vec![],
                note: None, fired: false, discount: None,
            }],
            sale_id: None,
            company_id: "comp-1".into(),
            user_id: "user-1".into(),
            staff_id: "staff-1".into(),
            terminal_id: "term-1".into(),
            location_id: "loc-1".into(),
            opened_at: "2026-10-30T18:00:00.000Z".into(),
            closed_at: None,
            order_discount: None,
            merged_into_tab_id: None,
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

    #[test]
    fn void_creates_one_reversal_and_keeps_lines() {
        let conn = test_conn();
        upsert_tab_conn(&conn, &test_tab("tab-1", "open")).unwrap();
        let voided = void_tab_conn(&conn, "tab-1", "guest left", 1500, "staff-9").unwrap();
        assert_eq!(voided.status, "voided");
        assert_eq!(voided.lines.len(), 1);

        let reversals: i64 = conn
            .query_row("SELECT COUNT(*) FROM reversals", [], |r| r.get(0))
            .unwrap();
        assert_eq!(reversals, 1);
        let (kind, sale_id, reason): (String, Option<String>, Option<String>) = conn
            .query_row(
                "SELECT type, sale_id, reason FROM reversals",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(kind, "void");
        assert!(sale_id.is_none());
        assert_eq!(reason.as_deref(), Some("guest left"));

        let entries = pending_conn(&conn, 10).unwrap();
        assert!(entries.iter().any(|e| e.entity_type == "posTabs" && e.entity_id == "tab-1"));
        assert!(entries.iter().any(|e| e.entity_type == "posReversals"));

        // voided tabs are terminal
        let reopen = test_tab("tab-1", "open");
        upsert_tab_conn(&conn, &reopen).unwrap();
        assert_eq!(get_tab_conn(&conn, "tab-1").unwrap().unwrap().status, "voided");
    }

    #[test]
    fn void_rejects_empty_tabs_and_bad_input() {
        let conn = test_conn();
        let mut empty = test_tab("tab-empty", "open");
        empty.lines = vec![];
        upsert_tab_conn(&conn, &empty).unwrap();
        assert!(void_tab_conn(&conn, "tab-empty", "oops", 100, "s").is_err());
        assert!(void_tab_conn(&conn, "tab-1", "", 100, "s").is_err());
        assert!(void_tab_conn(&conn, "tab-1", "why", 0, "s").is_err());
    }

    #[test]
    fn cancel_only_empty_tabs_and_creates_no_reversal() {
        let conn = test_conn();
        let mut empty = test_tab("tab-empty", "open");
        empty.lines = vec![];
        upsert_tab_conn(&conn, &empty).unwrap();
        let cancelled = cancel_tab_conn(&conn, "tab-empty").unwrap();
        assert_eq!(cancelled.status, "cancelled");
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM reversals", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );

        upsert_tab_conn(&conn, &test_tab("tab-full", "open")).unwrap();
        assert!(cancel_tab_conn(&conn, "tab-full").is_err());
    }

    fn discounted_line(id: &str, qty: i64) -> CartLine {
        let mut line = test_tab("x", "open").lines[0].clone();
        line.id = id.into();
        line.quantity = qty;
        line.discount = Some(crate::models::LineDiscount {
            kind: "percent".into(),
            percent: Some(10.0),
            fixed_cents: None,
            amount_cents: 0,
            reason_text: "promo".into(),
            applied_by: "mgr-1".into(),
        });
        stamp_line_discount(&mut line);
        line
    }

    fn order_discount() -> crate::models::OrderDiscount {
        crate::models::OrderDiscount {
            kind: "percent".into(),
            percent: Some(20.0),
            fixed_cents: None,
            amount_cents: 0,
            source: "manual".into(),
            code: "loyalty".into(),
            promo_id: None,
            applied_by: "mgr-1".into(),
            note: None,
        }
    }

    fn move_input(source: &str, dest: &str, line: &str, qty: i64) -> MoveTabLineInput {
        MoveTabLineInput {
            source_tab_id: source.into(),
            destination_tab_id: dest.into(),
            line_id: line.into(),
            quantity: qty,
            staff_id: "staff-1".into(),
        }
    }

    #[test]
    fn move_partial_quantity_merges_into_matching_destination_line() {
        let conn = test_conn();
        let mut source = test_tab("tab-1", "open");
        source.lines[0].quantity = 3;
        let mut dest = test_tab("tab-2", "open");
        dest.guest_name = Some("Other guest".into());
        upsert_tab_conn(&conn, &source).unwrap();
        upsert_tab_conn(&conn, &dest).unwrap();

        let result = move_tab_line_conn(&conn, &move_input("tab-1", "tab-2", "l1", 1)).unwrap();
        assert_eq!(result.source.lines[0].quantity, 2);
        assert_eq!(result.destination.lines.len(), 1);
        assert_eq!(result.destination.lines[0].quantity, 2);
        assert_eq!(result.source.status, "open");
        // Both tabs enqueued for sync.
        let entries = pending_conn(&conn, 10).unwrap();
        assert!(entries.iter().any(|e| e.entity_id == "tab-1"));
        assert!(entries.iter().any(|e| e.entity_id == "tab-2"));
    }

    #[test]
    fn move_whole_line_strips_discount_on_conflict_and_cancels_empty_source() {
        let conn = test_conn();
        let mut source = test_tab("tab-1", "open");
        source.lines = vec![discounted_line("l1", 1)];
        let mut dest = test_tab("tab-2", "open");
        dest.order_discount = Some(order_discount());
        upsert_tab_conn(&conn, &source).unwrap();
        upsert_tab_conn(&conn, &dest).unwrap();

        let result = move_tab_line_conn(&conn, &move_input("tab-1", "tab-2", "l1", 1)).unwrap();
        assert_eq!(result.source.status, "cancelled");
        assert!(result.source.lines.is_empty());
        assert!(result.destination.lines[0].discount.is_none());
        assert!(result.destination.order_discount.is_some());
    }

    #[test]
    fn move_rejects_cross_table_terminal_and_bad_quantity() {
        let conn = test_conn();
        upsert_tab_conn(&conn, &test_tab("tab-1", "open")).unwrap();
        let mut other_table = test_tab("tab-9", "open");
        other_table.table_number = Some(9);
        upsert_tab_conn(&conn, &other_table).unwrap();
        assert!(move_tab_line_conn(&conn, &move_input("tab-1", "tab-9", "l1", 1)).is_err());
        assert!(move_tab_line_conn(&conn, &move_input("tab-1", "tab-1", "l1", 1)).is_err());
        upsert_tab_conn(&conn, &test_tab("tab-2", "open")).unwrap();
        assert!(move_tab_line_conn(&conn, &move_input("tab-1", "tab-2", "l1", 5)).is_err());
        assert!(move_tab_line_conn(&conn, &move_input("tab-1", "tab-2", "l1", 0)).is_err());
        let mut paid = test_tab("tab-2", "paid");
        paid.sale_id = Some("sale-1".into());
        upsert_tab_conn(&conn, &paid).unwrap();
        assert!(move_tab_line_conn(&conn, &move_input("tab-1", "tab-2", "l1", 1)).is_err());
    }

    #[test]
    fn merge_folds_lines_destination_wins_and_marks_source_merged() {
        let conn = test_conn();
        let mut source = test_tab("tab-1", "open");
        source.lines = vec![discounted_line("l1", 2)];
        source.order_discount = Some(order_discount());
        let mut dest = test_tab("tab-2", "open");
        dest.order_discount = Some(order_discount());
        upsert_tab_conn(&conn, &source).unwrap();
        upsert_tab_conn(&conn, &dest).unwrap();

        let result = merge_tabs_conn(
            &conn,
            &MergeTabsInput {
                source_tab_id: "tab-1".into(),
                destination_tab_id: "tab-2".into(),
                staff_id: "staff-1".into(),
            },
        )
        .unwrap();
        // Source line (1500 x2) merges with dest's identical Pizza line, discount stripped.
        assert_eq!(result.destination.lines.len(), 1);
        assert_eq!(result.destination.lines[0].quantity, 3);
        assert!(result.destination.lines[0].discount.is_none());
        assert!(result.destination.order_discount.is_some());
        // Destination guest info untouched (never inherited).
        assert_eq!(result.destination.guest_name.as_deref(), Some("Josue"));
        // Source frozen as merged with pointer, lines cleared.
        assert_eq!(result.source.status, "merged");
        assert_eq!(result.source.merged_into_tab_id.as_deref(), Some("tab-2"));
        assert!(result.source.lines.is_empty());
        assert!(result.source.order_discount.is_none());
        // Merged is terminal: reopening is a no-op.
        upsert_tab_conn(&conn, &test_tab("tab-1", "open")).unwrap();
        assert_eq!(get_tab_conn(&conn, "tab-1").unwrap().unwrap().status, "merged");
    }

    #[test]
    fn merge_keeps_source_line_discounts_when_destination_has_no_order_discount() {
        let conn = test_conn();
        let mut source = test_tab("tab-1", "open");
        source.lines = vec![discounted_line("l1", 1)];
        upsert_tab_conn(&conn, &source).unwrap();
        upsert_tab_conn(&conn, &test_tab("tab-2", "open")).unwrap();

        let result = merge_tabs_conn(
            &conn,
            &MergeTabsInput {
                source_tab_id: "tab-1".into(),
                destination_tab_id: "tab-2".into(),
                staff_id: "staff-1".into(),
            },
        )
        .unwrap();
        // Discounted source line does not match dest's plain line: kept as its own line.
        assert_eq!(result.destination.lines.len(), 2);
        assert!(result.destination.lines.iter().any(|l| l.discount.is_some()));
    }

    #[test]
    fn fired_flag_round_trips_through_lines_json() {
        let conn = test_conn();
        let mut tab = test_tab("tab-fired", "open");
        tab.lines[0].fired = true;
        upsert_tab_conn(&conn, &tab).unwrap();
        let loaded = get_tab_conn(&conn, "tab-fired").unwrap().unwrap();
        assert!(loaded.lines[0].fired);
    }
}
