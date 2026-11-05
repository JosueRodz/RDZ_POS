use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;
use tauri::State;

use crate::db::{now_ms, DbState};
use crate::models::{InventoryItem, StockMovement};

use super::outbox::{enqueue_conn, requeue_conn};

pub const UNITS: &[&str] = &["pcs", "kg", "g", "L", "mL", "box"];
pub const MOVEMENT_KINDS: &[&str] = &["add", "remove", "waste"];

pub fn inventory_payload(item: &InventoryItem) -> serde_json::Value {
    json!({
        "id": item.id,
        "sku": item.sku,
        "name": item.name,
        "nameEs": item.name_es,
        "categoryId": item.category_id,
        "unit": item.unit,
        "quantity": item.quantity,
        "minThreshold": item.min_threshold,
        "active": item.active,
        "createdAt": item.created_at,
        "updatedAt": item.updated_at,
    })
}

pub fn movement_payload(movement: &StockMovement) -> serde_json::Value {
    json!({
        "id": movement.id,
        "itemId": movement.item_id,
        "kind": movement.kind,
        "quantity": movement.quantity,
        "unit": movement.unit,
        "reason": movement.reason,
        "note": movement.note,
        "staffId": movement.staff_id,
        "createdAt": movement.created_at,
    })
}

fn now_iso(conn: &Connection) -> Result<String, String> {
    conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| r.get(0))
        .map_err(|e| e.to_string())
}

fn validate_unit(unit: &str) -> Result<(), String> {
    if UNITS.contains(&unit) {
        Ok(())
    } else {
        Err(format!("Unsupported unit: {unit}"))
    }
}

pub fn upsert_inventory_item_conn(
    conn: &Connection,
    input: &InventoryItem,
) -> Result<InventoryItem, String> {
    let id = if input.id.trim().is_empty() {
        format!("inv-{}", uuid::Uuid::new_v4())
    } else {
        input.id.clone()
    };
    let name = input.name.trim();
    if name.is_empty() {
        return Err("Stock item name is required".into());
    }
    validate_unit(&input.unit)?;
    if !input.quantity.is_finite() || !input.min_threshold.is_finite() {
        return Err("Quantity and threshold must be finite numbers".into());
    }

    let existing_created: Option<i64> = conn
        .query_row(
            "SELECT created_at FROM inventory_items WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let now = now_ms();
    let created_at = existing_created.unwrap_or(if input.created_at > 0 {
        input.created_at
    } else {
        now
    });

    let item = InventoryItem {
        id: id.clone(),
        sku: input.sku.clone().filter(|v| !v.trim().is_empty()),
        name: name.to_string(),
        name_es: input.name_es.clone().filter(|v| !v.trim().is_empty()),
        category_id: input.category_id.clone().filter(|v| !v.trim().is_empty()),
        unit: input.unit.clone(),
        quantity: input.quantity,
        min_threshold: input.min_threshold,
        active: input.active,
        created_at,
        updated_at: now,
    };

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO inventory_items
           (id, sku, name, name_es, category_id, unit, quantity, min_threshold,
            active, updated_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(id) DO UPDATE SET
           sku = excluded.sku,
           name = excluded.name,
           name_es = excluded.name_es,
           category_id = excluded.category_id,
           unit = excluded.unit,
           min_threshold = excluded.min_threshold,
           active = excluded.active,
           updated_at = excluded.updated_at",
        params![
            item.id,
            item.sku,
            item.name,
            item.name_es,
            item.category_id,
            item.unit,
            item.quantity,
            item.min_threshold,
            item.active as i64,
            item.updated_at,
            item.created_at,
        ],
    )
    .map_err(|e| e.to_string())?;
    requeue_conn(&tx, "posInventory", &item.id, &inventory_payload(&item))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(item)
}

fn inventory_item_conn(conn: &Connection, id: &str) -> Result<InventoryItem, String> {
    conn.query_row(
        "SELECT id, sku, name, name_es, category_id, unit, quantity, min_threshold,
                active, created_at, updated_at
         FROM inventory_items WHERE id = ?1",
        params![id],
        |row| {
            Ok(InventoryItem {
                id: row.get(0)?,
                sku: row.get(1)?,
                name: row.get(2)?,
                name_es: row.get(3)?,
                category_id: row.get(4)?,
                unit: row.get(5)?,
                quantity: row.get(6)?,
                min_threshold: row.get(7)?,
                active: row.get::<_, i64>(8)? != 0,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
            })
        },
    )
    .map_err(|e| e.to_string())
}

pub fn list_inventory_conn(conn: &Connection, active_only: bool) -> Result<Vec<InventoryItem>, String> {
    let sql = if active_only {
        "SELECT id, sku, name, name_es, category_id, unit, quantity, min_threshold,
                active, created_at, updated_at
         FROM inventory_items WHERE active = 1 ORDER BY name"
    } else {
        "SELECT id, sku, name, name_es, category_id, unit, quantity, min_threshold,
                active, created_at, updated_at
         FROM inventory_items ORDER BY name"
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(InventoryItem {
                id: row.get(0)?,
                sku: row.get(1)?,
                name: row.get(2)?,
                name_es: row.get(3)?,
                category_id: row.get(4)?,
                unit: row.get(5)?,
                quantity: row.get(6)?,
                min_threshold: row.get(7)?,
                active: row.get::<_, i64>(8)? != 0,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

pub fn adjust_stock_conn(
    conn: &Connection,
    item_id: &str,
    kind: &str,
    quantity: f64,
    reason: &str,
    note: Option<&str>,
    staff_id: Option<&str>,
) -> Result<InventoryItem, String> {
    if !MOVEMENT_KINDS.contains(&kind) {
        return Err(format!("Unsupported movement kind: {kind}"));
    }
    if !quantity.is_finite() || quantity <= 0.0 {
        return Err("Quantity must be greater than zero".into());
    }
    let reason = reason.trim();
    if reason.is_empty() {
        return Err("A reason is required".into());
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let current = inventory_item_conn(&tx, item_id)?;
    let delta = if kind == "add" { quantity } else { -quantity };
    let new_quantity = current.quantity + delta;

    tx.execute(
        "UPDATE inventory_items SET quantity = ?1, updated_at = ?2 WHERE id = ?3",
        params![new_quantity, now_ms(), item_id],
    )
    .map_err(|e| e.to_string())?;

    let movement = StockMovement {
        id: format!("mov-{}", uuid::Uuid::new_v4()),
        item_id: item_id.to_string(),
        kind: kind.to_string(),
        quantity,
        unit: current.unit.clone(),
        reason: reason.to_string(),
        note: note.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()),
        staff_id: staff_id.map(|v| v.to_string()),
        created_at: now_iso(&tx)?,
    };
    tx.execute(
        "INSERT INTO stock_movements
           (id, item_id, kind, quantity, unit, reason, note, staff_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            movement.id,
            movement.item_id,
            movement.kind,
            movement.quantity,
            movement.unit,
            movement.reason,
            movement.note,
            movement.staff_id,
            movement.created_at,
        ],
    )
    .map_err(|e| e.to_string())?;

    enqueue_conn(
        &tx,
        "posStockMovements",
        &movement.id,
        &movement.id,
        &movement_payload(&movement),
    )?;

    let updated = inventory_item_conn(&tx, item_id)?;
    requeue_conn(&tx, "posInventory", &updated.id, &inventory_payload(&updated))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(updated)
}

pub fn list_stock_movements_conn(
    conn: &Connection,
    item_id: Option<&str>,
    limit: i64,
) -> Result<Vec<StockMovement>, String> {
    let sql = match item_id {
        Some(_) => {
            "SELECT id, item_id, kind, quantity, unit, reason, note, staff_id, created_at
             FROM stock_movements WHERE item_id = ?1 ORDER BY created_at DESC LIMIT ?2"
        }
        None => {
            "SELECT id, item_id, kind, quantity, unit, reason, note, staff_id, created_at
             FROM stock_movements ORDER BY created_at DESC LIMIT ?1"
        }
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let map = |row: &rusqlite::Row<'_>| {
        Ok(StockMovement {
            id: row.get(0)?,
            item_id: row.get(1)?,
            kind: row.get(2)?,
            quantity: row.get(3)?,
            unit: row.get(4)?,
            reason: row.get(5)?,
            note: row.get(6)?,
            staff_id: row.get(7)?,
            created_at: row.get(8)?,
        })
    };
    let rows = match item_id {
        Some(id) => stmt.query_map(params![id, limit], map),
        None => stmt.query_map(params![limit], map),
    }
    .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

#[tauri::command]
pub fn upsert_inventory_item(
    state: State<'_, DbState>,
    item: InventoryItem,
) -> Result<InventoryItem, String> {
    let conn = super::lock_conn(&state)?;
    upsert_inventory_item_conn(&conn, &item)
}

#[tauri::command]
pub fn list_inventory(
    state: State<'_, DbState>,
    active_only: Option<bool>,
) -> Result<Vec<InventoryItem>, String> {
    let conn = super::lock_conn(&state)?;
    list_inventory_conn(&conn, active_only.unwrap_or(false))
}

#[tauri::command]
pub fn adjust_stock(
    state: State<'_, DbState>,
    item_id: String,
    kind: String,
    quantity: f64,
    reason: String,
    note: Option<String>,
    staff_id: Option<String>,
) -> Result<InventoryItem, String> {
    let conn = super::lock_conn(&state)?;
    adjust_stock_conn(
        &conn,
        &item_id,
        &kind,
        quantity,
        &reason,
        note.as_deref(),
        staff_id.as_deref(),
    )
}

#[tauri::command]
pub fn list_stock_movements(
    state: State<'_, DbState>,
    item_id: Option<String>,
    limit: Option<i64>,
) -> Result<Vec<StockMovement>, String> {
    let conn = super::lock_conn(&state)?;
    list_stock_movements_conn(&conn, item_id.as_deref(), limit.unwrap_or(100).clamp(1, 1000))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::outbox::pending_conn;
    use crate::db::test_conn;

    fn item(id: &str, quantity: f64) -> InventoryItem {
        InventoryItem {
            id: id.into(),
            sku: Some("SKU-1".into()),
            name: "Coffee beans".into(),
            name_es: None,
            category_id: None,
            unit: "kg".into(),
            quantity,
            min_threshold: 2.0,
            active: true,
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn upsert_coalesces_outbox_and_keeps_stock() {
        let conn = test_conn();
        upsert_inventory_item_conn(&conn, &item("inv-1", 5.0)).unwrap();
        let mut edited = item("inv-1", 6.0);
        edited.name = "Espresso beans".into();
        upsert_inventory_item_conn(&conn, &edited).unwrap();
        let listed = list_inventory_conn(&conn, true).unwrap();
        assert_eq!(listed[0].name, "Espresso beans");
        // quantity only changes through stock movements
        assert_eq!(listed[0].quantity, 5.0);
        assert_eq!(pending_conn(&conn, 10).unwrap().len(), 1);
    }

    #[test]
    fn adjust_appends_movement_and_updates_quantity() {
        let conn = test_conn();
        upsert_inventory_item_conn(&conn, &item("inv-1", 5.0)).unwrap();
        let updated = adjust_stock_conn(&conn, "inv-1", "remove", 2.5, "Prep", None, Some("s1"))
            .unwrap();
        assert_eq!(updated.quantity, 2.5);

        let movements = list_stock_movements_conn(&conn, Some("inv-1"), 10).unwrap();
        assert_eq!(movements.len(), 1);
        assert_eq!(movements[0].kind, "remove");
        assert_eq!(movements[0].quantity, 2.5);

        let entries = pending_conn(&conn, 10).unwrap();
        assert!(entries.iter().any(|e| e.entity_type == "posStockMovements"));
        assert!(entries.iter().any(|e| e.entity_type == "posInventory"));
    }

    #[test]
    fn negative_stock_is_allowed() {
        let conn = test_conn();
        upsert_inventory_item_conn(&conn, &item("inv-1", 1.0)).unwrap();
        let updated =
            adjust_stock_conn(&conn, "inv-1", "waste", 3.0, "Spoiled", None, None).unwrap();
        assert_eq!(updated.quantity, -2.0);
    }

    #[test]
    fn rejects_bad_inputs() {
        let conn = test_conn();
        upsert_inventory_item_conn(&conn, &item("inv-1", 1.0)).unwrap();
        assert!(adjust_stock_conn(&conn, "inv-1", "add", 0.0, "x", None, None).is_err());
        assert!(adjust_stock_conn(&conn, "inv-1", "add", 1.0, "  ", None, None).is_err());
        assert!(adjust_stock_conn(&conn, "inv-1", "nope", 1.0, "x", None, None).is_err());
        let mut bad_unit = item("inv-2", 1.0);
        bad_unit.unit = "oz".into();
        assert!(upsert_inventory_item_conn(&conn, &bad_unit).is_err());
    }
}
