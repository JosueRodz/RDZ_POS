use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;
use tauri::State;

use crate::db::{now_ms, DbState};
use crate::models::{PendingReceiving, PendingReceivingLine, StockMovement};

use super::inventory::{inventory_payload, movement_payload, normalize_alias};
use super::kv::kv_get_conn;
use super::outbox::{enqueue_conn, requeue_conn};

#[allow(dead_code)]
pub fn fingerprint_for(supplier: &str, invoice_number: Option<&str>, invoice_date: Option<&str>, grand_total_cents: i64) -> String {
    let norm_sup = normalize_alias(supplier);
    if let Some(num) = invoice_number.filter(|s| !s.trim().is_empty()) {
        format!("{}|{}|{}", norm_sup, num.trim().to_lowercase(), grand_total_cents)
    } else if let Some(date) = invoice_date.filter(|s| !s.trim().is_empty()) {
        format!("{}|{}|{}", norm_sup, date.trim(), grand_total_cents)
    } else {
        format!("{}||{}", norm_sup, grand_total_cents)
    }
}

fn pending_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<PendingReceiving> {
    let lines_json: String = row.get(7)?;
    let movement_ids_json: String = row.get(16)?;
    Ok(PendingReceiving {
        id: row.get(0)?,
        company_id: row.get(1)?,
        location_id: row.get(2)?,
        supplier_name: row.get(3)?,
        custom_vendor_id: row.get(4)?,
        invoice_number: row.get(5)?,
        invoice_date: row.get(6)?,
        status: row.get(8)?,
        lines: serde_json::from_str(&lines_json).unwrap_or_default(),
        subtotal_cents: row.get(9)?,
        tax_cents: row.get(10)?,
        grand_total_cents: row.get(11)?,
        fingerprint: row.get(12)?,
        submitted_by_key_id: row.get(13)?,
        submitted_by_key_name: row.get(14)?,
        submitted_at: row.get(15)?,
        confirmed_by: row.get(17)?,
        confirmed_at: row.get(18)?,
        expense_id: row.get(19)?,
        movement_ids: serde_json::from_str(&movement_ids_json).unwrap_or_default(),
        created_at: row.get(20)?,
        updated_at: row.get(21)?,
    })
}

#[allow(dead_code)]
const PENDING_COLS: &str = "id, company_id, location_id, supplier_name, custom_vendor_id, invoice_number, invoice_date, lines_json, status, subtotal_cents, tax_cents, grand_total_cents, fingerprint, submitted_by_key_id, submitted_by_key_name, submitted_at, movement_ids_json, confirmed_by, confirmed_at, expense_id, created_at, updated_at";

pub fn upsert_pending_receiving_conn(conn: &Connection, pr: &PendingReceiving) -> Result<PendingReceiving, String> {
    // Don't let a stale remote pending overwrite a locally confirmed/rejected that is newer
    if let Some(existing) = get_pending_receiving_conn(conn, &pr.id)? {
        if existing.status != "pending" && pr.status == "pending" && existing.updated_at > pr.updated_at {
            return Ok(existing);
        }
        if existing.status == "confirmed" && pr.status == "pending" {
            return Ok(existing);
        }
    }
    let lines_json = serde_json::to_string(&pr.lines).map_err(|e| e.to_string())?;
    let movement_ids_json = serde_json::to_string(&pr.movement_ids).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO pending_receivings
           (id, company_id, location_id, supplier_name, custom_vendor_id, invoice_number, invoice_date, lines_json, status, subtotal_cents, tax_cents, grand_total_cents, fingerprint, submitted_by_key_id, submitted_by_key_name, submitted_at, movement_ids_json, confirmed_by, confirmed_at, expense_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)
         ON CONFLICT(id) DO UPDATE SET
           supplier_name = excluded.supplier_name,
           custom_vendor_id = excluded.custom_vendor_id,
           invoice_number = excluded.invoice_number,
           invoice_date = excluded.invoice_date,
           lines_json = excluded.lines_json,
           status = excluded.status,
           subtotal_cents = excluded.subtotal_cents,
           tax_cents = excluded.tax_cents,
           grand_total_cents = excluded.grand_total_cents,
           fingerprint = excluded.fingerprint,
           movement_ids_json = excluded.movement_ids_json,
           confirmed_by = excluded.confirmed_by,
           confirmed_at = excluded.confirmed_at,
           expense_id = excluded.expense_id,
           updated_at = excluded.updated_at",
        params![
            pr.id,
            pr.company_id,
            pr.location_id,
            pr.supplier_name,
            pr.custom_vendor_id,
            pr.invoice_number,
            pr.invoice_date,
            lines_json,
            pr.status,
            pr.subtotal_cents,
            pr.tax_cents,
            pr.grand_total_cents,
            pr.fingerprint,
            pr.submitted_by_key_id,
            pr.submitted_by_key_name,
            pr.submitted_at,
            movement_ids_json,
            pr.confirmed_by,
            pr.confirmed_at,
            pr.expense_id,
            pr.created_at,
            pr.updated_at,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(pr.clone())
}

pub fn list_pending_receivings_conn(conn: &Connection, status: Option<&str>, limit: i64) -> Result<Vec<PendingReceiving>, String> {
    let mut sql = "SELECT id, company_id, location_id, supplier_name, custom_vendor_id, invoice_number, invoice_date, lines_json, status, subtotal_cents, tax_cents, grand_total_cents, fingerprint, submitted_by_key_id, submitted_by_key_name, submitted_at, movement_ids_json, confirmed_by, confirmed_at, expense_id, created_at, updated_at FROM pending_receivings".to_string();
    if status.is_some() {
        sql.push_str(" WHERE status = ?1");
    }
    sql.push_str(" ORDER BY submitted_at DESC LIMIT ?");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows: Vec<PendingReceiving> = if let Some(s) = status {
        stmt.query_map(params![s, limit], pending_from_row)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    } else {
        stmt.query_map(params![limit], |row| pending_from_row(row))
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };
    // Auto-hide rejected older than 30 days — filter in query already, but double filter here
    let now = now_ms();
    let thirty_days_ms = 30 * 24 * 60 * 60 * 1000;
    Ok(rows
        .into_iter()
        .filter(|pr| {
            if pr.status == "rejected" {
                if let Some(conf_at) = pr.confirmed_at {
                    return now - conf_at <= thirty_days_ms;
                }
                // if no confirmed_at use submitted_at
                return now - pr.submitted_at <= thirty_days_ms;
            }
            true
        })
        .collect())
}

pub fn get_pending_receiving_conn(conn: &Connection, id: &str) -> Result<Option<PendingReceiving>, String> {
    conn.query_row(
        "SELECT id, company_id, location_id, supplier_name, custom_vendor_id, invoice_number, invoice_date, lines_json, status, subtotal_cents, tax_cents, grand_total_cents, fingerprint, submitted_by_key_id, submitted_by_key_name, submitted_at, movement_ids_json, confirmed_by, confirmed_at, expense_id, created_at, updated_at FROM pending_receivings WHERE id = ?1",
        params![id],
        pending_from_row,
    )
    .optional()
    .map_err(|e| e.to_string())
}

pub fn find_duplicate_fingerprint_conn(conn: &Connection, fingerprint: &str, exclude_id: Option<&str>) -> Result<Option<PendingReceiving>, String> {
    let mut sql = "SELECT id, company_id, location_id, supplier_name, custom_vendor_id, invoice_number, invoice_date, lines_json, status, subtotal_cents, tax_cents, grand_total_cents, fingerprint, submitted_by_key_id, submitted_by_key_name, submitted_at, movement_ids_json, confirmed_by, confirmed_at, expense_id, created_at, updated_at FROM pending_receivings WHERE fingerprint = ?1 AND status != 'rejected'".to_string();
    if exclude_id.is_some() {
        sql.push_str(" AND id != ?2");
    }
    sql.push_str(" LIMIT 1");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let row = if let Some(ex) = exclude_id {
        stmt.query_row(params![fingerprint, ex], pending_from_row).optional().map_err(|e| e.to_string())?
    } else {
        stmt.query_row(params![fingerprint], pending_from_row).optional().map_err(|e| e.to_string())?
    };
    Ok(row)
}

/// Confirm a pending receiving: creates stock movements, updates last costs, learns aliases/conversions, creates expense via outbox, marks confirmed.
/// Caller must verify manager PIN before invoking.
#[allow(unused_variables, unused_assignments)]
pub fn confirm_pending_receiving_conn(
    conn: &Connection,
    id: &str,
    confirmed_by: &str,
    // caller provides edited lines (after fixing matches)
    edited_lines: Vec<PendingReceivingLine>,
    // caller provides updated conversions for items that were corrected (item_id -> new purchase_to_stock)
    conversion_corrections: Vec<(String, f64)>,
    expense_category: Option<String>,
) -> Result<PendingReceiving, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let mut pr = get_pending_receiving_conn(&tx, id)?.ok_or_else(|| "pending receiving not found".to_string())?;
    if pr.status != "pending" {
        return Err(format!("pending receiving is already {}", pr.status));
    }
    // Duplicate warning is soft-block: caller should have checked duplicate and forced with PIN override.
    // We just record that duplicate exists as note — no hard block here.
    // Validate lines
    for line in &edited_lines {
        if line.receipt_qty <= 0.0 || !line.receipt_qty.is_finite() {
            return Err(format!("Invalid receipt qty for {}", line.receipt_description));
        }
        if line.converted_qty <= 0.0 || !line.converted_qty.is_finite() {
            return Err(format!("Invalid converted qty for {}", line.receipt_description));
        }
        if line.stock_item_id.is_none() {
            return Err(format!("Unmatched line must be assigned: {}", line.receipt_description));
        }
    }

    let now = now_ms();
    let mut movement_ids: Vec<String> = Vec::new();
    let mut total_expense_cents = 0;

    // Apply conversion corrections first
    for (item_id, new_factor) in &conversion_corrections {
        if !new_factor.is_finite() || *new_factor <= 0.0 {
            continue;
        }
        tx.execute(
            "UPDATE inventory_items SET purchase_to_stock = ?1, updated_at = ?2 WHERE id = ?3",
            params![new_factor, now, item_id],
        )
        .map_err(|e| e.to_string())?;
        // requeue inventory for sync
        let updated = crate::commands::inventory::list_inventory_conn(&tx, false)?
            .into_iter()
            .find(|i| &i.id == item_id)
            .ok_or_else(|| format!("stock item not found for conversion update: {}", item_id))?;
        requeue_conn(&tx, "posInventory", &updated.id, &crate::commands::inventory::inventory_payload(&updated))?;
    }

    for line in &edited_lines {
        let stock_id = line.stock_item_id.as_ref().unwrap();
        // fetch stock item for unit/cost — a proposed id from the agent may not
        // exist locally (e.g. demo-seed ids); fail with an actionable message.
        let stock_row: Option<(f64, String)> = tx
            .query_row(
                "SELECT quantity, unit FROM inventory_items WHERE id = ?1",
                params![stock_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let (qty, unit) = stock_row.ok_or_else(|| {
            format!(
                "Stock item {stock_id} not found on this terminal — assign a local stock item before confirming"
            )
        })?;
        let new_qty = qty + line.converted_qty;
        tx.execute(
            "UPDATE inventory_items SET quantity = ?1, unit_cost_cents = ?2, updated_at = ?3 WHERE id = ?4",
            params![new_qty, line.unit_cost_cents, now, stock_id],
        )
        .map_err(|e| e.to_string())?;

        // alias learning: global alias
        let norm = normalize_alias(&line.receipt_description);
        // also consider sku alias
        let aliases_json: Option<String> = tx
            .query_row("SELECT supplier_aliases_json FROM inventory_items WHERE id = ?1", params![stock_id], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())?
            .flatten();
        let mut aliases: Vec<crate::models::SupplierAlias> = aliases_json
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_default();
        // check if alias already exists for this normalized
        if !aliases.iter().any(|a| a.normalized == norm) {
            // check collision: does any other item have this normalized?
            let collision: Option<String> = tx
                .query_row(
                    "SELECT id FROM inventory_items WHERE id != ?1 AND supplier_aliases_json LIKE ?2 LIMIT 1",
                    params![stock_id, format!("%\"{}\"%", norm)],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?
                .flatten();
            // simplistic: if collision found, mark ambiguous — don't auto-learn, save as ambiguous flag?
            // For global alias collision policy: don't learn if collision exists
            if collision.is_none() {
                aliases.push(crate::models::SupplierAlias {
                    product_name: line.receipt_description.clone(),
                    sku: line.sku.clone(),
                    normalized: norm.clone(),
                });
                let json = serde_json::to_string(&aliases).unwrap_or_else(|_| "[]".to_string());
                tx.execute(
                    "UPDATE inventory_items SET supplier_aliases_json = ?1, updated_at = ?2 WHERE id = ?3",
                    params![json, now, stock_id],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        if let Some(sku) = &line.sku {
            let sku_norm = normalize_alias(sku);
            if !sku_norm.is_empty() && !aliases.iter().any(|a| a.normalized == sku_norm) {
                // reuse aliases vec already updated above? refetch
                let json2: Option<String> = tx
                    .query_row("SELECT supplier_aliases_json FROM inventory_items WHERE id = ?1", params![stock_id], |r| r.get(0))
                    .optional()
                    .map_err(|e| e.to_string())?
                    .flatten();
                let mut aliases2: Vec<crate::models::SupplierAlias> = json2
                    .as_deref()
                    .and_then(|s| serde_json::from_str(s).ok())
                    .unwrap_or_default();
                if !aliases2.iter().any(|a| a.normalized == sku_norm) {
                    aliases2.push(crate::models::SupplierAlias {
                        product_name: line.receipt_description.clone(),
                        sku: Some(sku.clone()),
                        normalized: sku_norm.clone(),
                    });
                    let j2 = serde_json::to_string(&aliases2).unwrap_or_else(|_| "[]".to_string());
                    tx.execute(
                        "UPDATE inventory_items SET supplier_aliases_json = ?1, updated_at = ?2 WHERE id = ?3",
                        params![j2, now, stock_id],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        }

        // create movement
        let mov_id = format!("mov-{}", uuid::Uuid::new_v4());
        let now_iso = tx
            .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let expense_id = pr.expense_id.clone(); // will be set after expense creation
        tx.execute(
            "INSERT INTO stock_movements
               (id, item_id, kind, quantity, unit, reason, note, staff_id, unit_cost_cents, vendor, expense_category, expense_id, pending_receiving_id, created_at)
             VALUES (?1, ?2, 'add', ?3, ?4, ?5, NULL, ?6, ?7, ?8, NULL, ?9, ?10, ?11)",
            params![
                mov_id,
                stock_id,
                line.converted_qty,
                unit,
                format!("Receiving {}", pr.invoice_number.as_deref().unwrap_or(&pr.id[..8])),
                confirmed_by,
                line.unit_cost_cents,
                pr.supplier_name,
                expense_id,
                pr.id,
                now_iso
            ],
        )
        .map_err(|e| e.to_string())?;
        let movement = StockMovement {
            id: mov_id.clone(),
            item_id: stock_id.clone(),
            kind: "add".to_string(),
            quantity: line.converted_qty,
            unit,
            reason: format!("Receiving {}", pr.invoice_number.as_deref().unwrap_or(&pr.id[..8])),
            note: None,
            staff_id: Some(confirmed_by.to_string()),
            unit_cost_cents: line.unit_cost_cents,
            vendor: Some(pr.supplier_name.clone()),
            expense_category: None,
            expense_id: expense_id.clone(),
            pending_receiving_id: Some(pr.id.clone()),
            created_at: now_iso.clone(),
        };
        enqueue_conn(&tx, "posStockMovements", &movement.id, &movement.id, &movement_payload(&movement))?;
        let updated = crate::commands::inventory::list_inventory_conn(&tx, false)?
            .into_iter()
            .find(|i| &i.id == stock_id)
            .unwrap();
        requeue_conn(&tx, "posInventory", &updated.id, &inventory_payload(&updated))?;
        movement_ids.push(mov_id);
        total_expense_cents += line.line_total_cents;
    }

    // Create expense in outbox (Easy2Bill expense) — pre-tax subtotal as amount
    let expense_id = format!("exp-{}", uuid::Uuid::new_v4());
    let category = expense_category
        .filter(|c| !c.trim().is_empty())
        .unwrap_or_else(|| "Inventory purchases".to_string());
    let expense_payload = json!({
        "id": expense_id,
        "companyId": pr.company_id,
        "userId": pr.company_id, // will be replaced by POS user on confirm? keep companyId for now
        "customVendorId": pr.custom_vendor_id,
        "vendorName": pr.supplier_name,
        "amount": pr.subtotal_cents as f64 / 100.0,
        "taxAmount": pr.tax_cents as f64 / 100.0,
        "totalAmount": pr.grand_total_cents as f64 / 100.0,
        "invoiceNumber": pr.invoice_number,
        "invoiceDate": pr.invoice_date,
        "category": category,
        "pendingReceivingId": pr.id,
        "locationId": pr.location_id,
        "locationName": kv_get_conn(&tx, "locationName").ok().flatten().unwrap_or_else(|| pr.location_id.clone()),
        "source": "pos",
        "createdAt": tx.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?,
    });
    enqueue_conn(&tx, "expenses", &expense_id, &expense_id, &expense_payload)?;

    // update pending
    pr.lines = edited_lines;
    pr.status = "confirmed".to_string();
    pr.confirmed_by = Some(confirmed_by.to_string());
    pr.confirmed_at = Some(now);
    pr.expense_id = Some(expense_id.clone());
    pr.movement_ids = movement_ids.clone();
    pr.updated_at = now;
    let lines_json = serde_json::to_string(&pr.lines).map_err(|e| e.to_string())?;
    let mids_json = serde_json::to_string(&movement_ids).map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE pending_receivings SET lines_json = ?1, status = 'confirmed', confirmed_by = ?2, confirmed_at = ?3, expense_id = ?4, movement_ids_json = ?5, updated_at = ?6 WHERE id = ?7",
        params![lines_json, pr.confirmed_by, pr.confirmed_at, pr.expense_id, mids_json, now, pr.id],
    )
    .map_err(|e| e.to_string())?;

    // need to update movements with expense_id now that we have it
    for mid in &movement_ids {
        tx.execute(
            "UPDATE stock_movements SET expense_id = ?1 WHERE id = ?2",
            params![expense_id, mid],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(pr)
}

pub fn reject_pending_receiving_conn(conn: &Connection, id: &str, rejected_by: &str) -> Result<PendingReceiving, String> {
    let mut pr = get_pending_receiving_conn(conn, id)?.ok_or_else(|| "pending receiving not found".to_string())?;
    if pr.status != "pending" {
        return Err(format!("cannot reject, status is {}", pr.status));
    }
    let now = now_ms();
    conn.execute(
        "UPDATE pending_receivings SET status = 'rejected', confirmed_by = ?1, confirmed_at = ?2, updated_at = ?3 WHERE id = ?4",
        params![rejected_by, now, now, id],
    )
    .map_err(|e| e.to_string())?;
    pr.status = "rejected".to_string();
    pr.confirmed_by = Some(rejected_by.to_string());
    pr.confirmed_at = Some(now);
    pr.updated_at = now;
    Ok(pr)
}

#[tauri::command]
pub fn list_pending_receivings(state: State<'_, DbState>, status: Option<String>, limit: Option<i64>) -> Result<Vec<PendingReceiving>, String> {
    let conn = crate::commands::lock_conn(&state)?;
    list_pending_receivings_conn(&conn, status.as_deref(), limit.unwrap_or(50).clamp(1, 200))
}

#[tauri::command]
pub fn get_pending_receiving(state: State<'_, DbState>, id: String) -> Result<Option<PendingReceiving>, String> {
    let conn = crate::commands::lock_conn(&state)?;
    get_pending_receiving_conn(&conn, &id)
}

#[tauri::command]
pub fn upsert_pending_receiving(state: State<'_, DbState>, pending: PendingReceiving) -> Result<PendingReceiving, String> {
    let conn = crate::commands::lock_conn(&state)?;
    upsert_pending_receiving_conn(&conn, &pending)
}

#[allow(non_snake_case)]
#[tauri::command]
pub fn confirm_pending_receiving(
    state: State<'_, DbState>,
    id: String,
    confirmedBy: String,
    lines: Vec<PendingReceivingLine>,
    conversionCorrections: Option<Vec<(String, f64)>>,
    expenseCategory: Option<String>,
) -> Result<PendingReceiving, String> {
    let conn = crate::commands::lock_conn(&state)?;
    confirm_pending_receiving_conn(&conn, &id, &confirmedBy, lines, conversionCorrections.unwrap_or_default(), expenseCategory)
}

#[allow(non_snake_case)]
#[tauri::command]
pub fn reject_pending_receiving(state: State<'_, DbState>, id: String, rejectedBy: String) -> Result<PendingReceiving, String> {
    let conn = crate::commands::lock_conn(&state)?;
    reject_pending_receiving_conn(&conn, &id, &rejectedBy)
}

pub fn reverse_pending_receiving_conn(conn: &Connection, id: &str, reversed_by: &str) -> Result<PendingReceiving, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let pr = get_pending_receiving_conn(&tx, id)?.ok_or_else(|| "pending receiving not found".to_string())?;
    if pr.status != "confirmed" {
        return Err("Only confirmed receivings can be reversed".to_string());
    }
    let now = now_ms();
    let now_iso = tx.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
    // Reverse each movement: create compensating remove movement
    for line in &pr.lines {
        let stock_id = line.stock_item_id.as_deref().ok_or_else(|| "line without stock item cannot be reversed".to_string())?;
        let stock_row: Option<(f64, String)> = tx
            .query_row("SELECT quantity, unit FROM inventory_items WHERE id = ?1", params![stock_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .map_err(|e| e.to_string())?;
        let (qty, unit) = stock_row.ok_or_else(|| {
            format!("Stock item {stock_id} not found on this terminal — cannot reverse receiving")
        })?;
        let new_qty = qty - line.converted_qty;
        tx.execute("UPDATE inventory_items SET quantity = ?1, updated_at = ?2 WHERE id = ?3", params![new_qty, now, stock_id]).map_err(|e| e.to_string())?;
        let mov_id = format!("mov-{}", uuid::Uuid::new_v4());
        tx.execute(
            "INSERT INTO stock_movements (id, item_id, kind, quantity, unit, reason, note, staff_id, unit_cost_cents, vendor, expense_category, expense_id, pending_receiving_id, created_at) VALUES (?1, ?2, 'remove', ?3, ?4, ?5, NULL, ?6, ?7, ?8, NULL, ?9, ?10, ?11)",
            params![mov_id, stock_id, line.converted_qty, unit, format!("Reversal of receiving {}", pr.id), reversed_by, line.unit_cost_cents, pr.supplier_name, pr.expense_id, pr.id, now_iso],
        ).map_err(|e| e.to_string())?;
        let movement = StockMovement {
            id: mov_id.clone(),
            item_id: stock_id.to_string(),
            kind: "remove".into(),
            quantity: line.converted_qty,
            unit,
            reason: format!("Reversal of receiving {}", pr.id),
            note: None,
            staff_id: Some(reversed_by.to_string()),
            unit_cost_cents: line.unit_cost_cents,
            vendor: Some(pr.supplier_name.clone()),
            expense_category: None,
            expense_id: pr.expense_id.clone(),
            pending_receiving_id: Some(pr.id.clone()),
            created_at: now_iso.clone(),
        };
        enqueue_conn(&tx, "posStockMovements", &movement.id, &movement.id, &movement_payload(&movement))?;
        let updated = crate::commands::inventory::list_inventory_conn(&tx, false)?
            .into_iter()
            .find(|i| i.id == stock_id)
            .ok_or_else(|| format!("Stock item {stock_id} not found after reversal update"))?;
        requeue_conn(&tx, "posInventory", &updated.id, &crate::commands::inventory::inventory_payload(&updated))?;
    }
    // Mark original as reversed by appending suffix to status? Keep confirmed but note reversal — we store reversal note in movement, and allow new corrected receiving to be submitted separately.
    // For audit, we create a new pending receiving as correction placeholder? For now just return original.
    tx.commit().map_err(|e| e.to_string())?;
    get_pending_receiving_conn(conn, id)?.ok_or_else(|| "not found after reversal".to_string())
}

#[allow(non_snake_case)]
#[tauri::command]
pub fn reverse_pending_receiving(state: State<'_, DbState>, id: String, reversedBy: String) -> Result<PendingReceiving, String> {
    let conn = crate::commands::lock_conn(&state)?;
    reverse_pending_receiving_conn(&conn, &id, &reversedBy)
}

#[allow(non_snake_case)]
#[tauri::command]
pub fn check_duplicate_receiving(state: State<'_, DbState>, fingerprint: String, excludeId: Option<String>) -> Result<Option<PendingReceiving>, String> {
    let conn = crate::commands::lock_conn(&state)?;
    find_duplicate_fingerprint_conn(&conn, &fingerprint, excludeId.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_conn;
    use crate::models::PendingReceivingLine;

    fn sample_pending(id: &str, supplier: &str, number: Option<&str>, date: Option<&str>, total: i64) -> PendingReceiving {
        PendingReceiving {
            id: id.to_string(),
            company_id: "comp-1".into(),
            location_id: "loc-1".into(),
            supplier_name: supplier.to_string(),
            custom_vendor_id: None,
            invoice_number: number.map(|s| s.to_string()),
            invoice_date: date.map(|s| s.to_string()),
            status: "pending".into(),
            lines: vec![PendingReceivingLine {
                receipt_description: "Tomatoes 5kg".into(),
                sku: None,
                stock_item_id: None,
                match_flag: "unmatched".into(),
                receipt_qty: 1.0,
                receipt_unit: "box".into(),
                converted_qty: 5.0,
                unit_cost_cents: 1000,
                line_total_cents: 1000,
                line_tax_cents: 0,
            }],
            subtotal_cents: total,
            tax_cents: 0,
            grand_total_cents: total,
            fingerprint: fingerprint_for(supplier, number, date, total),
            submitted_by_key_id: Some("key-1".into()),
            submitted_by_key_name: Some("agent".into()),
            submitted_at: 0,
            confirmed_by: None,
            confirmed_at: None,
            expense_id: None,
            movement_ids: vec![],
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn fingerprint_fallback_logic() {
        assert_eq!(fingerprint_for("Sysco", Some("INV-1"), Some("2026-01-01"), 1000), "sysco|inv-1|1000");
        assert_eq!(fingerprint_for("Sysco", None, Some("2026-01-01"), 1000), "sysco|2026-01-01|1000");
        assert_eq!(fingerprint_for("Sysco", Some(""), Some("2026-01-01"), 1000), "sysco|2026-01-01|1000");
        assert_eq!(fingerprint_for("Sys Co.", Some("INV 1"), None, 1000), "sys co|inv 1|1000");
    }

    #[test]
    fn duplicate_detection() {
        let conn = test_conn();
        let pr = sample_pending("pr-1", "Sysco", Some("INV-1"), None, 1000);
        upsert_pending_receiving_conn(&conn, &pr).unwrap();
        let dup = find_duplicate_fingerprint_conn(&conn, &pr.fingerprint, None).unwrap();
        assert!(dup.is_some());
        assert!(find_duplicate_fingerprint_conn(&conn, &pr.fingerprint, Some("pr-1")).unwrap().is_none());
        let other_fp = fingerprint_for("Other", Some("INV-1"), None, 1000);
        assert!(find_duplicate_fingerprint_conn(&conn, &other_fp, None).unwrap().is_none());
    }

    #[test]
    fn confirm_rejects_unknown_stock_item_with_clear_error() {
        let conn = test_conn();
        let mut pr = sample_pending("pr-1", "Sysco", Some("INV-1"), None, 1000);
        pr.lines[0].stock_item_id = Some("inv-ghost".into());
        pr.lines[0].match_flag = "matched".into();
        upsert_pending_receiving_conn(&conn, &pr).unwrap();

        let err = confirm_pending_receiving_conn(
            &conn,
            "pr-1",
            "mgr-1",
            pr.lines.clone(),
            vec![],
            None,
        )
        .unwrap_err();
        assert!(err.contains("inv-ghost"), "error should name the item: {err}");
        assert!(err.contains("not found on this terminal"), "error should be actionable: {err}");
        // Rolled back: still pending, no movements written.
        let after = get_pending_receiving_conn(&conn, "pr-1").unwrap().unwrap();
        assert_eq!(after.status, "pending");
    }

    #[test]
    fn reject_pending_marks_rejected_and_guards_status() {
        let conn = test_conn();
        let pr = sample_pending("pr-1", "Sysco", Some("INV-1"), None, 1000);
        upsert_pending_receiving_conn(&conn, &pr).unwrap();

        let rejected = reject_pending_receiving_conn(&conn, "pr-1", "mgr-1").unwrap();
        assert_eq!(rejected.status, "rejected");
        assert_eq!(rejected.confirmed_by.as_deref(), Some("mgr-1"));
        // Second reject is a clean error, not a panic.
        let err = reject_pending_receiving_conn(&conn, "pr-1", "mgr-1").unwrap_err();
        assert!(err.contains("cannot reject"), "{err}");
        // Unknown id is a clean error too.
        assert!(reject_pending_receiving_conn(&conn, "pr-ghost", "mgr-1").is_err());
    }

    #[test]
    fn reverse_unknown_stock_item_fails_cleanly() {
        let conn = test_conn();
        let mut pr = sample_pending("pr-1", "Sysco", Some("INV-1"), None, 1000);
        pr.status = "confirmed".into();
        pr.lines[0].stock_item_id = Some("inv-ghost".into());
        upsert_pending_receiving_conn(&conn, &pr).unwrap();
        let err = reverse_pending_receiving_conn(&conn, "pr-1", "mgr-1").unwrap_err();
        assert!(err.contains("inv-ghost"), "{err}");
        assert!(err.contains("not found on this terminal"), "{err}");
    }

    #[test]
    fn alias_normalization_global() {
        assert_eq!(normalize_alias("Tomatoes 5kg"), "tomatoes 5kg");
        assert_eq!(normalize_alias("  Tomatoes — 5KG "), "tomatoes 5kg");
        assert_eq!(normalize_alias("TOMATES"), "tomates");
    }
}
