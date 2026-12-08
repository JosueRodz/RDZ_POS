use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use tauri::State;

use crate::db::{now_ms, DbState};
use crate::models::{CatalogStockLink, CountLine, InventoryCount, InventoryItem, StockMovement};

use super::outbox::{enqueue_conn, requeue_conn};

pub const UNITS: &[&str] = &["pcs", "kg", "g", "L", "mL", "box"];
pub const MOVEMENT_KINDS: &[&str] = &["add", "remove", "waste", "sale", "count-adjustment"];

pub fn inventory_payload(item: &InventoryItem) -> serde_json::Value {
    json!({
        "id": item.id,
        "sku": item.sku,
        "name": item.name,
        "categoryId": item.category_id,
        "unit": item.unit,
        "quantity": item.quantity,
        "minThreshold": item.min_threshold,
        "active": item.active,
        "unitCostCents": item.unit_cost_cents,
        "parLevel": item.par_level,
        "purchaseUnit": item.purchase_unit,
        "purchaseToStock": item.purchase_to_stock,
        "usageUnit": item.usage_unit,
        "supplier": item.supplier,
        "supplierAliases": item.supplier_aliases,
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
        "unitCostCents": movement.unit_cost_cents,
        "vendor": movement.vendor,
        "expenseCategory": movement.expense_category,
        "expenseId": movement.expense_id,
        "pendingReceivingId": movement.pending_receiving_id,
        "createdAt": movement.created_at,
    })
}

pub fn normalize_alias(input: &str) -> String {
    let lower = input.to_lowercase();
    let mut out = String::new();
    for c in lower.chars() {
        if c.is_alphanumeric() {
            out.push(c);
        } else if c.is_whitespace() || c == '-' || c == '_' || c == '/' {
            if !out.ends_with(' ') && !out.is_empty() {
                out.push(' ');
            }
        }
    }
    // strip common pack sizes like "12x", "500g" handled by trimming tokens that are pure size?
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn now_iso(conn: &Connection) -> Result<String, String> {
    conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| r.get(0))
        .map_err(|e| e.to_string())
}

pub(crate) fn validate_unit(unit: &str) -> Result<(), String> {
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
    if let Some(u) = input.purchase_unit.as_deref().filter(|v| !v.trim().is_empty()) {
        validate_unit(u)?;
    }
    if let Some(u) = input.usage_unit.as_deref().filter(|v| !v.trim().is_empty()) {
        validate_unit(u)?;
    }
    if !input.quantity.is_finite() || !input.min_threshold.is_finite() || !input.par_level.is_finite() {
        return Err("Quantity, threshold and par level must be finite numbers".into());
    }
    if input.par_level < 0.0 {
        return Err("Par level must be zero or more".into());
    }
    if input.purchase_unit.as_deref().is_some_and(|v| !v.trim().is_empty())
        && !matches!(input.purchase_to_stock, Some(f) if f.is_finite() && f > 0.0)
    {
        return Err("Purchase conversion must be a positive number of stock units".into());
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

    // Preserve supplier_aliases when caller sends empty vec on update
    let existing_aliases_json: Option<String> = conn
        .query_row(
            "SELECT supplier_aliases_json FROM inventory_items WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .flatten();
    let supplier_aliases = if input.supplier_aliases.is_empty() && existing_aliases_json.is_some() {
        serde_json::from_str::<Vec<crate::models::SupplierAlias>>(
            &existing_aliases_json.unwrap_or_else(|| "[]".to_string()),
        )
        .unwrap_or_default()
    } else {
        input.supplier_aliases.clone()
    };
    let supplier_aliases_json =
        serde_json::to_string(&supplier_aliases).unwrap_or_else(|_| "[]".to_string());

    let item = InventoryItem {
        id: id.clone(),
        sku: input.sku.clone().filter(|v| !v.trim().is_empty()),
        name: name.to_string(),
        category_id: input.category_id.clone().filter(|v| !v.trim().is_empty()),
        unit: input.unit.clone(),
        quantity: input.quantity,
        min_threshold: input.min_threshold,
        active: input.active,
        unit_cost_cents: if input.unit_cost_cents > 0 { input.unit_cost_cents } else { 0 },
        par_level: input.par_level,
        purchase_unit: input.purchase_unit.clone().filter(|x| !x.trim().is_empty()),
        purchase_to_stock: input.purchase_to_stock,
        usage_unit: input.usage_unit.clone().filter(|x| !x.trim().is_empty()),
        supplier: input.supplier.clone().filter(|x| !x.trim().is_empty()),
        supplier_aliases: supplier_aliases.clone(),
        created_at,
        updated_at: now,
    };

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO inventory_items
           (id, sku, name, category_id, unit, quantity, min_threshold,
            active, unit_cost_cents, par_level, purchase_unit, purchase_to_stock,
            usage_unit, supplier, supplier_aliases_json, updated_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
         ON CONFLICT(id) DO UPDATE SET
           sku = excluded.sku,
           name = excluded.name,
           category_id = excluded.category_id,
           unit = excluded.unit,
           min_threshold = excluded.min_threshold,
           active = excluded.active,
           unit_cost_cents = excluded.unit_cost_cents,
           par_level = excluded.par_level,
           purchase_unit = excluded.purchase_unit,
           purchase_to_stock = excluded.purchase_to_stock,
           usage_unit = excluded.usage_unit,
           supplier = excluded.supplier,
           supplier_aliases_json = excluded.supplier_aliases_json,
           updated_at = excluded.updated_at",
        params![
            item.id,
            item.sku,
            item.name,
            item.category_id,
            item.unit,
            item.quantity,
            item.min_threshold,
            item.active as i64,
            item.unit_cost_cents,
            item.par_level,
            item.purchase_unit,
            item.purchase_to_stock,
            item.usage_unit,
            item.supplier,
            supplier_aliases_json,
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
        "SELECT id, sku, name, category_id, unit, quantity, min_threshold,
                active, unit_cost_cents, created_at, updated_at,
                 par_level, purchase_unit, purchase_to_stock, usage_unit, supplier,
                 supplier_aliases_json
         FROM inventory_items WHERE id = ?1",
        params![id],
        |row| {
            let aliases_json: Option<String> = row.get(16)?;
            let supplier_aliases = aliases_json
                .as_deref()
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_default();
            Ok(InventoryItem {
                id: row.get(0)?,
                sku: row.get(1)?,
                name: row.get(2)?,
                category_id: row.get(3)?,
                unit: row.get(4)?,
                quantity: row.get(5)?,
                min_threshold: row.get(6)?,
                active: row.get::<_, i64>(7)? != 0,
                unit_cost_cents: row.get(8)?,
                par_level: row.get(11)?,
                purchase_unit: row.get(12)?,
                purchase_to_stock: row.get(13)?,
                usage_unit: row.get(14)?,
                supplier: row.get(15)?,
                supplier_aliases,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
            })
        },
    )
    .map_err(|e| e.to_string())
}

pub fn list_inventory_conn(conn: &Connection, active_only: bool) -> Result<Vec<InventoryItem>, String> {
    let sql = if active_only {
        "SELECT id, sku, name, category_id, unit, quantity, min_threshold,
                active, unit_cost_cents, created_at, updated_at,
                 par_level, purchase_unit, purchase_to_stock, usage_unit, supplier,
                 supplier_aliases_json
         FROM inventory_items WHERE active = 1 ORDER BY name"
    } else {
        "SELECT id, sku, name, category_id, unit, quantity, min_threshold,
                active, unit_cost_cents, created_at, updated_at,
                 par_level, purchase_unit, purchase_to_stock, usage_unit, supplier,
                 supplier_aliases_json
         FROM inventory_items ORDER BY name"
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            let aliases_json: Option<String> = row.get(16)?;
            let supplier_aliases = aliases_json
                .as_deref()
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_default();
            Ok(InventoryItem {
                id: row.get(0)?,
                sku: row.get(1)?,
                name: row.get(2)?,
                category_id: row.get(3)?,
                unit: row.get(4)?,
                quantity: row.get(5)?,
                min_threshold: row.get(6)?,
                active: row.get::<_, i64>(7)? != 0,
                unit_cost_cents: row.get(8)?,
                par_level: row.get(11)?,
                purchase_unit: row.get(12)?,
                purchase_to_stock: row.get(13)?,
                usage_unit: row.get(14)?,
                supplier: row.get(15)?,
                supplier_aliases,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

/// Deduct stock for every sale line inside the caller's transaction (used by
/// create_sale: atomic, idempotent via the sale-exists early return). Never
/// blocks the sale: stock may go negative and shows as critical/low in the UI.
///
/// Resolution order per catalog item:
/// 1. If a recipe exists (1-many), deduct each ingredient line (light or full).
/// 2. Else if a 1:1 `catalog_stock_links` row exists, deduct that (sellable).
/// 3. Else nothing (no-recipe dish — counts handle it).
pub fn deduct_linked_stock_tx(
    tx: &rusqlite::Transaction<'_>,
    sale_id: &str,
    staff_id: &str,
    lines: &[(String, f64)],
) -> Result<(), String> {
    for (catalog_item_id, line_qty) in lines {
        if !line_qty.is_finite() || *line_qty <= 0.0 {
            continue;
        }
        // Try recipe first.
        let recipe_json: Option<String> = tx
            .query_row(
                "SELECT lines_json FROM recipes WHERE catalog_item_id = ?1",
                rusqlite::params![catalog_item_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if let Some(json) = recipe_json {
            let recipe_lines: Vec<crate::models::RecipeLine> =
                serde_json::from_str(&json).unwrap_or_default();
            if !recipe_lines.is_empty() {
                let reason = format!("Sale {}", sale_id.chars().take(8).collect::<String>());
                for recipe_line in recipe_lines {
                    if !recipe_line.quantity.is_finite() || recipe_line.quantity <= 0.0 {
                        continue;
                    }
                    let take = line_qty * recipe_line.quantity;
                    let stock_row: Option<(f64, String, i64)> = tx
                        .query_row(
                            "SELECT quantity, unit, unit_cost_cents FROM inventory_items WHERE id = ?1",
                            rusqlite::params![recipe_line.stock_item_id],
                            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                        )
                        .optional()
                        .map_err(|e| e.to_string())?;
                    let Some((qty, unit, cost)) = stock_row else { continue };
                    let now = now_ms();
                    tx.execute(
                        "UPDATE inventory_items SET quantity = ?1, updated_at = ?2 WHERE id = ?3",
                        rusqlite::params![qty - take, now, recipe_line.stock_item_id],
                    )
                    .map_err(|e| e.to_string())?;
                    let movement_id = format!("mov-{}", uuid::Uuid::new_v4());
                    tx.execute(
                        "INSERT INTO stock_movements
                           (id, item_id, kind, quantity, unit, reason, note, staff_id,
                            unit_cost_cents, vendor, expense_category, created_at)
                         VALUES (?1, ?2, 'sale', ?3, ?4, ?5, NULL, ?6, ?7, NULL, NULL, ?8)",
                        rusqlite::params![
                            movement_id,
                            recipe_line.stock_item_id,
                            take,
                            unit,
                            reason,
                            staff_id,
                            cost,
                            now_iso(tx)?,
                        ],
                    )
                    .map_err(|e| e.to_string())?;
                    let movement = StockMovement {
                        id: movement_id,
                        item_id: recipe_line.stock_item_id.clone(),
                        kind: "sale".into(),
                        quantity: take,
                        unit,
                        reason: reason.clone(),
                        note: None,
                        staff_id: Some(staff_id.to_string()),
                        unit_cost_cents: cost,
                        vendor: None,
                        expense_category: None,
                        expense_id: None,
                        pending_receiving_id: None,
                        created_at: now_iso(tx)?,
                    };
                    enqueue_conn(&tx, "posStockMovements", &movement.id, &movement.id, &movement_payload(&movement))?;
                    let updated = inventory_item_conn(&tx, &movement.item_id)?;
                    requeue_conn(&tx, "posInventory", &updated.id, &inventory_payload(&updated))?;
                }
                continue;
            }
        }
        // Fallback: 1:1 sellable link.
        let link: Option<(String, f64)> = tx
            .query_row(
                "SELECT stock_item_id, qty FROM catalog_stock_links WHERE catalog_item_id = ?1",
                rusqlite::params![catalog_item_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some((stock_id, per_unit)) = link else { continue };
        if !per_unit.is_finite() || per_unit <= 0.0 {
            continue;
        }
        let (qty, unit, cost): (f64, String, i64) = tx
            .query_row(
                "SELECT quantity, unit, unit_cost_cents FROM inventory_items WHERE id = ?1",
                rusqlite::params![stock_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(|e| e.to_string())?;
        let take = line_qty * per_unit;
        let reason = format!("Sale {}", sale_id.chars().take(8).collect::<String>());
        let now = now_ms();
        tx.execute(
            "UPDATE inventory_items SET quantity = ?1, updated_at = ?2 WHERE id = ?3",
            rusqlite::params![qty - take, now, stock_id],
        )
        .map_err(|e| e.to_string())?;
        let movement_id = format!("mov-{}", uuid::Uuid::new_v4());
        tx.execute(
            "INSERT INTO stock_movements
               (id, item_id, kind, quantity, unit, reason, note, staff_id,
                unit_cost_cents, vendor, expense_category, created_at)
             VALUES (?1, ?2, 'sale', ?3, ?4, ?5, NULL, ?6, ?7, NULL, NULL, ?8)",
            rusqlite::params![
                movement_id,
                stock_id,
                take,
                unit,
                reason,
                staff_id,
                cost,
                now_iso(tx)?,
            ],
        )
        .map_err(|e| e.to_string())?;
        let movement = StockMovement {
            id: movement_id,
            item_id: stock_id,
            kind: "sale".into(),
            quantity: take,
            unit,
            reason,
            note: None,
            staff_id: Some(staff_id.to_string()),
            unit_cost_cents: cost,
            vendor: None,
            expense_category: None,
            expense_id: None,
            pending_receiving_id: None,
            created_at: now_iso(tx)?,
        };
        enqueue_conn(&tx, "posStockMovements", &movement.id, &movement.id, &movement_payload(&movement))?;
        let updated = inventory_item_conn(&tx, &movement.item_id)?;
        requeue_conn(&tx, "posInventory", &updated.id, &inventory_payload(&updated))?;
    }
    Ok(())
}

pub fn adjust_stock_conn(
    conn: &Connection,
    item_id: &str,
    kind: &str,
    quantity: f64,
    reason: &str,
    note: Option<&str>,
    staff_id: Option<&str>,
    unit_cost_cents: i64,
    vendor: Option<&str>,
    expense_category: Option<&str>,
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
    let unit_cost_cents = if unit_cost_cents > 0 { unit_cost_cents } else { 0 };

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let current = inventory_item_conn(&tx, item_id)?;
    let delta = if kind == "add" { quantity } else { -quantity };
    let new_quantity = current.quantity + delta;
    // Last-cost costing: a receipt with a cost updates the item's unit cost.
    let new_unit_cost = if kind == "add" && unit_cost_cents > 0 {
        unit_cost_cents
    } else {
        current.unit_cost_cents
    };

    tx.execute(
        "UPDATE inventory_items SET quantity = ?1, unit_cost_cents = ?2, updated_at = ?3 WHERE id = ?4",
        params![new_quantity, new_unit_cost, now_ms(), item_id],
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
        unit_cost_cents,
        vendor: vendor.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()),
        expense_category: expense_category
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty()),
        expense_id: None,
        pending_receiving_id: None,
        created_at: now_iso(&tx)?,
    };
    tx.execute(
        "INSERT INTO stock_movements
           (id, item_id, kind, quantity, unit, reason, note, staff_id,
            unit_cost_cents, vendor, expense_category, expense_id, pending_receiving_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        params![
            movement.id,
            movement.item_id,
            movement.kind,
            movement.quantity,
            movement.unit,
            movement.reason,
            movement.note,
            movement.staff_id,
            movement.unit_cost_cents,
            movement.vendor,
            movement.expense_category,
            movement.expense_id,
            movement.pending_receiving_id,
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
            "SELECT id, item_id, kind, quantity, unit, reason, note, staff_id,
                    unit_cost_cents, vendor, expense_category, expense_id, pending_receiving_id, created_at
             FROM stock_movements WHERE item_id = ?1 ORDER BY created_at DESC LIMIT ?2"
        }
        None => {
            "SELECT id, item_id, kind, quantity, unit, reason, note, staff_id,
                    unit_cost_cents, vendor, expense_category, expense_id, pending_receiving_id, created_at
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
            unit_cost_cents: row.get(8)?,
            vendor: row.get(9)?,
            expense_category: row.get(10)?,
            expense_id: row.get(11)?,
            pending_receiving_id: row.get(12)?,
            created_at: row.get(13)?,
        })
    };
    let rows = match item_id {
        Some(id) => stmt.query_map(params![id, limit], map),
        None => stmt.query_map(params![limit], map),
    }
    .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

pub fn link_payload(link: &CatalogStockLink) -> serde_json::Value {
    json!({
        "catalogItemId": link.catalog_item_id,
        "stockItemId": link.stock_item_id,
        "qty": link.qty,
        "updatedAt": link.updated_at,
    })
}

fn link_from_row(row: &rusqlite::Row<'_>) -> Result<CatalogStockLink, rusqlite::Error> {
    Ok(CatalogStockLink {
        catalog_item_id: row.get(0)?,
        stock_item_id: row.get(1)?,
        qty: row.get(2)?,
        updated_at: row.get(3)?,
    })
}

pub fn list_catalog_stock_links_conn(conn: &Connection) -> Result<Vec<CatalogStockLink>, String> {
    let mut stmt = conn
        .prepare("SELECT catalog_item_id, stock_item_id, qty, updated_at FROM catalog_stock_links")
        .map_err(|e| e.to_string())?;
    stmt.query_map([], link_from_row)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

pub fn set_catalog_stock_link_conn(
    conn: &Connection,
    catalog_item_id: &str,
    stock_item_id: Option<&str>,
    qty: f64,
) -> Result<Option<CatalogStockLink>, String> {
    if catalog_item_id.trim().is_empty() {
        return Err("Catalog item id is required".into());
    }
    let now = now_ms();
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let out = match stock_item_id.map(str::trim).filter(|v| !v.is_empty()) {
        None => {
            tx.execute(
                "DELETE FROM catalog_stock_links WHERE catalog_item_id = ?1",
                params![catalog_item_id],
            )
            .map_err(|e| e.to_string())?;
            requeue_conn(&tx, "posCatalogLinks", catalog_item_id, &json!({ "deleted": true }))?;
            None
        }
        Some(stock) => {
            if !qty.is_finite() || qty <= 0.0 {
                return Err("Link quantity must be greater than zero".into());
            }
            tx.execute(
                "INSERT INTO catalog_stock_links (catalog_item_id, stock_item_id, qty, updated_at)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(catalog_item_id) DO UPDATE SET
                   stock_item_id = excluded.stock_item_id,
                   qty = excluded.qty,
                   updated_at = excluded.updated_at",
                params![catalog_item_id, stock, qty, now],
            )
            .map_err(|e| e.to_string())?;
            let link = CatalogStockLink {
                catalog_item_id: catalog_item_id.to_string(),
                stock_item_id: stock.to_string(),
                qty,
                updated_at: now,
            };
            requeue_conn(&tx, "posCatalogLinks", catalog_item_id, &link_payload(&link))?;
            Some(link)
        }
    };
    tx.commit().map_err(|e| e.to_string())?;
    Ok(out)
}

#[tauri::command]
pub fn list_catalog_stock_links(state: State<'_, DbState>) -> Result<Vec<CatalogStockLink>, String> {
    let conn = super::lock_conn(&state)?;
    list_catalog_stock_links_conn(&conn)
}

#[tauri::command]
pub fn set_catalog_stock_link(
    state: State<'_, DbState>,
    catalog_item_id: String,
    stock_item_id: Option<String>,
    qty: Option<f64>,
) -> Result<Option<CatalogStockLink>, String> {
    let conn = super::lock_conn(&state)?;
    set_catalog_stock_link_conn(&conn, &catalog_item_id, stock_item_id.as_deref(), qty.unwrap_or(1.0))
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
    unit_cost_cents: Option<i64>,
    vendor: Option<String>,
    expense_category: Option<String>,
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
        unit_cost_cents.unwrap_or(0),
        vendor.as_deref(),
        expense_category.as_deref(),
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

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryValuation {
    pub inventory_value_cents: i64,
    pub purchases_value_cents: i64,
    pub waste_value_cents: i64,
}

fn sum_movement_value(
    conn: &Connection,
    kind: &str,
    start: Option<&str>,
    end: Option<&str>,
) -> Result<i64, String> {
    let mut sql =
        String::from("SELECT COALESCE(SUM(quantity * unit_cost_cents), 0) FROM stock_movements WHERE kind = ?1");
    let mut args: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(kind.to_string())];
    if let Some(s) = start {
        sql.push_str(" AND created_at >= ?");
        args.push(Box::new(s.to_string()));
    }
    if let Some(e) = end {
        sql.push_str(" AND created_at < ?");
        args.push(Box::new(e.to_string()));
    }
    let value: f64 = conn
        .query_row(&sql, rusqlite::params_from_iter(args.iter()), |r| r.get(0))
        .map_err(|e| e.to_string())?;
    Ok(value.round() as i64)
}

fn sum_unexpensed_purchases(
    conn: &Connection,
    start: Option<&str>,
    end: Option<&str>,
) -> Result<i64, String> {
    let mut sql = String::from(
        "SELECT COALESCE(SUM(quantity * unit_cost_cents), 0) FROM stock_movements WHERE kind = 'add' AND (expense_id IS NULL OR expense_id = '')",
    );
    let mut args: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
    if let Some(s) = start {
        sql.push_str(" AND created_at >= ?");
        args.push(Box::new(s.to_string()));
    }
    if let Some(e) = end {
        sql.push_str(" AND created_at < ?");
        args.push(Box::new(e.to_string()));
    }
    let value: f64 = conn
        .query_row(&sql, rusqlite::params_from_iter(args.iter()), |r| r.get(0))
        .map_err(|e| e.to_string())?;
    Ok(value.round() as i64)
}

/// On-hand inventory value plus purchases and waste valued at movement cost,
/// optionally bounded to a [start, end) ISO window. POS-only (asset view).
pub fn valuation_conn(
    conn: &Connection,
    start: Option<&str>,
    end: Option<&str>,
) -> Result<InventoryValuation, String> {
    let on_hand: f64 = conn
        .query_row(
            "SELECT COALESCE(SUM(quantity * unit_cost_cents), 0) FROM inventory_items WHERE active = 1",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    Ok(InventoryValuation {
        inventory_value_cents: on_hand.round() as i64,
        purchases_value_cents: sum_movement_value(conn, "add", start, end)?,
        waste_value_cents: sum_movement_value(conn, "waste", start, end)?,
    })
}

#[tauri::command]
pub fn inventory_valuation(
    state: State<'_, DbState>,
    start: Option<String>,
    end: Option<String>,
) -> Result<InventoryValuation, String> {
    let conn = super::lock_conn(&state)?;
    valuation_conn(&conn, start.as_deref(), end.as_deref())
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CountItemInput {
    pub item_id: String,
    pub quantity: f64,
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCountInput {
    pub period_start: String,
    pub period_end: String,
    #[serde(default)]
    pub staff_id: Option<String>,
    pub items: Vec<CountItemInput>,
}

/// Record a physical inventory count and compute Cost of Goods Sold for the
/// period: `COGS = opening + purchases - closing - waste`. Opening is the
/// closing value of the most recent prior count. POS-only (no outbox here);
/// the COGS expense is emitted in a later phase.
pub fn create_inventory_count_conn(
    conn: &Connection,
    input: &CreateCountInput,
) -> Result<InventoryCount, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let mut counted: Vec<CountLine> = Vec::new();
    let mut closing: i64 = 0;
    for entry in &input.items {
        if !entry.quantity.is_finite() {
            return Err(format!("Counted quantity for {} is not a number", entry.item_id));
        }
        let current: Option<(f64, String, i64)> = tx
            .query_row(
                "SELECT quantity, unit, unit_cost_cents FROM inventory_items WHERE id = ?1",
                params![entry.item_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some((on_hand, unit, cost)) = current else {
            return Err(format!("Unknown stock item: {}", entry.item_id));
        };
        let line = (entry.quantity * cost as f64).round() as i64;
        closing += line;
        counted.push(CountLine {
            item_id: entry.item_id.clone(),
            quantity: entry.quantity,
            unit_cost_cents: cost,
            line_value_cents: line,
        });
        // The count is the source of truth: post the difference as an
        // adjustment movement (never a silent overwrite).
        let diff = entry.quantity - on_hand;
        if diff.abs() > f64::EPSILON {
            let now_move = now_ms();
            let movement_id = format!("mov-{}", uuid::Uuid::new_v4());
            tx.execute(
                "UPDATE inventory_items SET quantity = ?1, updated_at = ?2 WHERE id = ?3",
                params![entry.quantity, now_move, entry.item_id],
            )
            .map_err(|e| e.to_string())?;
            tx.execute(
                "INSERT INTO stock_movements
                   (id, item_id, kind, quantity, unit, reason, note, staff_id,
                    unit_cost_cents, vendor, expense_category, expense_id, pending_receiving_id, created_at)
                 VALUES (?1, ?2, 'count-adjustment', ?3, ?4, 'Inventory count', NULL, ?5, ?6, NULL, NULL, NULL, NULL, ?7)",
                params![
                    movement_id,
                    entry.item_id,
                    diff.abs(),
                    unit,
                    input.staff_id,
                    cost,
                    now_iso(&tx)?,
                ],
            )
            .map_err(|e| e.to_string())?;
            let movement = StockMovement {
                id: movement_id,
                item_id: entry.item_id.clone(),
                kind: "count-adjustment".into(),
                quantity: diff.abs(),
                unit,
                reason: "Inventory count".into(),
                note: None,
                staff_id: input.staff_id.clone(),
                unit_cost_cents: cost,
                vendor: None,
                expense_category: None,
                expense_id: None,
                pending_receiving_id: None,
                created_at: now_iso(&tx)?,
            };
            enqueue_conn(&tx, "posStockMovements", &movement.id, &movement.id, &movement_payload(&movement))?;
            let updated = inventory_item_conn(&tx, &entry.item_id)?;
            requeue_conn(&tx, "posInventory", &updated.id, &inventory_payload(&updated))?;
        }
    }

    // COGS resolution: purchases linked to an expense (agent flow) are excluded — they already hit P&L as invoice expenses.
    let purchases_unexpensed = sum_unexpensed_purchases(&tx, Some(&input.period_start), Some(&input.period_end))?;
    let waste_value = sum_movement_value(&tx, "waste", Some(&input.period_start), Some(&input.period_end))?;
    let opening: i64 = tx
        .query_row(
            "SELECT closing_value_cents FROM inventory_counts
             WHERE period_end <= ?1 ORDER BY period_end DESC LIMIT 1",
            params![input.period_start],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or(0);
    let cogs = opening + purchases_unexpensed - closing - waste_value;

    let id = format!("cnt-{}", uuid::Uuid::new_v4());
    let counted_json = serde_json::to_string(&counted).map_err(|e| e.to_string())?;
    let now = now_ms();
    tx.execute(
        "INSERT INTO inventory_counts
           (id, period_start, period_end, opening_value_cents, purchases_value_cents,
            waste_value_cents, closing_value_cents, cogs_cents, counted_json,
            staff_id, expense_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL, ?11)",
        params![
            id,
            input.period_start,
            input.period_end,
            opening,
            purchases_unexpensed,
            waste_value,
            closing,
            cogs,
            counted_json,
            input.staff_id,
            now,
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;

    Ok(InventoryCount {
        id,
        period_start: input.period_start.clone(),
        period_end: input.period_end.clone(),
        opening_value_cents: opening,
        purchases_value_cents: purchases_unexpensed,
        waste_value_cents: waste_value,
        closing_value_cents: closing,
        cogs_cents: cogs,
        counted,
        staff_id: input.staff_id.clone(),
        expense_id: None,
        created_at: now,
    })
}

fn count_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<InventoryCount> {
    let counted_json: String = row.get(8)?;
    Ok(InventoryCount {
        id: row.get(0)?,
        period_start: row.get(1)?,
        period_end: row.get(2)?,
        opening_value_cents: row.get(3)?,
        purchases_value_cents: row.get(4)?,
        waste_value_cents: row.get(5)?,
        closing_value_cents: row.get(6)?,
        cogs_cents: row.get(7)?,
        counted: serde_json::from_str(&counted_json).unwrap_or_default(),
        staff_id: row.get(9)?,
        expense_id: row.get(10)?,
        created_at: row.get(11)?,
    })
}

pub fn list_inventory_counts_conn(
    conn: &Connection,
    limit: i64,
) -> Result<Vec<InventoryCount>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, period_start, period_end, opening_value_cents,
                    purchases_value_cents, waste_value_cents, closing_value_cents,
                    cogs_cents, counted_json, staff_id, expense_id, created_at
             FROM inventory_counts ORDER BY period_end DESC LIMIT ?1",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![limit], count_from_row)
        .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

#[tauri::command]
pub fn create_inventory_count(
    state: State<'_, DbState>,
    input: CreateCountInput,
) -> Result<InventoryCount, String> {
    let conn = super::lock_conn(&state)?;
    create_inventory_count_conn(&conn, &input)
}

#[tauri::command]
pub fn list_inventory_counts(
    state: State<'_, DbState>,
    limit: Option<i64>,
) -> Result<Vec<InventoryCount>, String> {
    let conn = super::lock_conn(&state)?;
    list_inventory_counts_conn(&conn, limit.unwrap_or(60).clamp(1, 366))
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PostCountExpensesResult {
    pub cogs_expense_id: String,
    pub waste_expense_id: Option<String>,
}

/// Enqueue the count's COGS (+ optional Waste) expense to Easy2Bill and mark
/// the count posted. Append-only: a count with an expense already posted cannot
/// be re-posted (a corrective re-count creates a new count/period instead).
pub fn post_count_expenses_conn(
    conn: &Connection,
    count_id: &str,
    cogs: &Value,
    waste: Option<&Value>,
) -> Result<PostCountExpensesResult, String> {
    let current: Option<Option<String>> = conn
        .query_row(
            "SELECT expense_id FROM inventory_counts WHERE id = ?1",
            params![count_id],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let existing = current.ok_or_else(|| "inventory count not found".to_string())?;
    if existing.is_some() {
        return Err("COGS for this count is already posted".into());
    }

    let cogs_id = cogs
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or("cogs expense missing id")?
        .to_string();

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    enqueue_conn(&tx, "expenses", &cogs_id, &cogs_id, cogs)?;
    let mut waste_id = None;
    if let Some(w) = waste {
        let wid = w
            .get("id")
            .and_then(|v| v.as_str())
            .ok_or("waste expense missing id")?
            .to_string();
        enqueue_conn(&tx, "expenses", &wid, &wid, w)?;
        waste_id = Some(wid);
    }
    tx.execute(
        "UPDATE inventory_counts SET expense_id = ?1 WHERE id = ?2 AND expense_id IS NULL",
        params![cogs_id, count_id],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;

    Ok(PostCountExpensesResult {
        cogs_expense_id: cogs_id,
        waste_expense_id: waste_id,
    })
}

#[tauri::command]
pub fn post_count_expenses(
    state: State<'_, DbState>,
    count_id: String,
    cogs: Value,
    waste: Option<Value>,
) -> Result<PostCountExpensesResult, String> {
    let conn = super::lock_conn(&state)?;
    post_count_expenses_conn(&conn, &count_id, &cogs, waste.as_ref())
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
            category_id: None,
            unit: "kg".into(),
            quantity,
            min_threshold: 2.0,
            active: true,
            unit_cost_cents: 0,
            par_level: 10.0,
            purchase_unit: Some("box".into()),
            purchase_to_stock: Some(24.0),
            usage_unit: Some("g".into()),
            supplier: Some("Sysco".into()),
            supplier_aliases: vec![],
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn v7_fields_round_trip_and_validate() {
        let conn = test_conn();
        let saved = upsert_inventory_item_conn(&conn, &item("inv-1", 5.0)).unwrap();
        assert_eq!(saved.par_level, 10.0);
        assert_eq!(saved.purchase_unit.as_deref(), Some("box"));
        assert_eq!(saved.purchase_to_stock, Some(24.0));
        assert_eq!(saved.usage_unit.as_deref(), Some("g"));
        assert_eq!(saved.supplier.as_deref(), Some("Sysco"));
        let listed = list_inventory_conn(&conn, true).unwrap();
        assert_eq!(listed[0].par_level, 10.0);
        assert!(inventory_payload(&listed[0])["parLevel"] == 10.0);

        let mut bad = item("inv-2", 1.0);
        bad.purchase_unit = Some("box".into());
        bad.purchase_to_stock = Some(0.0);
        assert!(upsert_inventory_item_conn(&conn, &bad).is_err());
        let mut bad2 = item("inv-3", 1.0);
        bad2.purchase_unit = Some("crate".into());
        bad2.purchase_to_stock = Some(12.0);
        assert!(upsert_inventory_item_conn(&conn, &bad2).is_err());
        let mut bad3 = item("inv-4", 1.0);
        bad3.par_level = -1.0;
        assert!(upsert_inventory_item_conn(&conn, &bad3).is_err());
    }

    #[test]
    fn catalog_stock_link_crud_and_outbox() {
        let conn = test_conn();
        upsert_inventory_item_conn(&conn, &item("inv-1", 5.0)).unwrap();
        let link = set_catalog_stock_link_conn(&conn, "menu-1", Some("inv-1"), 2.0)
            .unwrap()
            .expect("link");
        assert_eq!(link.qty, 2.0);
        let links = list_catalog_stock_links_conn(&conn).unwrap();
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].catalog_item_id, "menu-1");
        // unlink
        assert!(set_catalog_stock_link_conn(&conn, "menu-1", None, 0.0).unwrap().is_none());
        assert!(list_catalog_stock_links_conn(&conn).unwrap().is_empty());
        // bad qty rejected
        assert!(set_catalog_stock_link_conn(&conn, "menu-2", Some("inv-1"), 0.0).is_err());
        let entries = pending_conn(&conn, 20).unwrap();
        assert!(entries.iter().any(|e| e.entity_type == "posCatalogLinks"));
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
        let updated =
            adjust_stock_conn(&conn, "inv-1", "remove", 2.5, "Prep", None, Some("s1"), 0, None, None)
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
    fn receive_records_cost_vendor_and_updates_unit_cost() {
        let conn = test_conn();
        upsert_inventory_item_conn(&conn, &item("inv-1", 5.0)).unwrap();
        let updated = adjust_stock_conn(
            &conn,
            "inv-1",
            "add",
            3.0,
            "Receiving from Supplier",
            None,
            Some("s1"),
            1250,
            Some("Sysco PR"),
            Some("Cost of Goods Sold"),
        )
        .unwrap();
        assert_eq!(updated.quantity, 8.0);
        assert_eq!(updated.unit_cost_cents, 1250);

        let movement = list_stock_movements_conn(&conn, Some("inv-1"), 10).unwrap().remove(0);
        assert_eq!(movement.unit_cost_cents, 1250);
        assert_eq!(movement.vendor.as_deref(), Some("Sysco PR"));
        assert_eq!(movement.expense_category.as_deref(), Some("Cost of Goods Sold"));
    }

    #[test]
    fn negative_stock_is_allowed() {
        let conn = test_conn();
        upsert_inventory_item_conn(&conn, &item("inv-1", 1.0)).unwrap();
        let updated =
            adjust_stock_conn(&conn, "inv-1", "waste", 3.0, "Spoiled", None, None, 0, None, None)
                .unwrap();
        assert_eq!(updated.quantity, -2.0);
    }

    #[test]
    fn rejects_bad_inputs() {
        let conn = test_conn();
        upsert_inventory_item_conn(&conn, &item("inv-1", 1.0)).unwrap();
        assert!(adjust_stock_conn(&conn, "inv-1", "add", 0.0, "x", None, None, 0, None, None).is_err());
        assert!(adjust_stock_conn(&conn, "inv-1", "add", 1.0, "  ", None, None, 0, None, None).is_err());
        assert!(adjust_stock_conn(&conn, "inv-1", "nope", 1.0, "x", None, None, 0, None, None).is_err());
        let mut bad_unit = item("inv-2", 1.0);
        bad_unit.unit = "oz".into();
        assert!(upsert_inventory_item_conn(&conn, &bad_unit).is_err());
    }

    #[test]
    fn valuation_totals_on_hand_and_period_flows() {
        let conn = test_conn();
        upsert_inventory_item_conn(&conn, &item("inv-1", 0.0)).unwrap();
        // receive 4 @ 1250 -> on-hand 5000, purchases 5000
        adjust_stock_conn(&conn, "inv-1", "add", 4.0, "Receiving", None, Some("s1"), 1250, Some("Sysco"), None)
            .unwrap();
        // waste 1 @ 1250 -> on-hand 3750, waste 1250
        adjust_stock_conn(&conn, "inv-1", "waste", 1.0, "Spoiled", None, Some("s1"), 1250, None, None)
            .unwrap();

        let all = valuation_conn(&conn, None, None).unwrap();
        assert_eq!(all.inventory_value_cents, 3750);
        assert_eq!(all.purchases_value_cents, 5000);
        assert_eq!(all.waste_value_cents, 1250);

        // A window before any movement excludes them.
        let empty = valuation_conn(&conn, Some("2000-01-01T00:00:00.000Z"), Some("2000-01-02T00:00:00.000Z"))
            .unwrap();
        assert_eq!(empty.purchases_value_cents, 0);
        assert_eq!(empty.waste_value_cents, 0);
        // On-hand value is current regardless of window.
        assert_eq!(empty.inventory_value_cents, 3750);
    }

    #[test]
    fn inventory_count_computes_cogs_with_opening() {
        let conn = test_conn();
        let mut it = item("inv-1", 10.0);
        it.unit_cost_cents = 100;
        upsert_inventory_item_conn(&conn, &it).unwrap();
        conn.execute(
            "INSERT INTO stock_movements
               (id, item_id, kind, quantity, unit, reason, note, staff_id,
                unit_cost_cents, vendor, expense_category, created_at)
             VALUES ('m1','inv-1','add',10,'kg','Receiving',NULL,'s1',100,NULL,NULL,'2026-11-15T00:00:00.000Z')",
            [],
        )
        .unwrap();

        let c1 = create_inventory_count_conn(
            &conn,
            &CreateCountInput {
                period_start: "2026-11-01T00:00:00.000Z".into(),
                period_end: "2026-12-01T00:00:00.000Z".into(),
                staff_id: Some("s1".into()),
                items: vec![CountItemInput { item_id: "inv-1".into(), quantity: 4.0 }],
            },
        )
        .unwrap();
        // closing 4*100=400; purchases 1000; waste 0; opening 0; cogs 600
        assert_eq!(c1.closing_value_cents, 400);
        assert_eq!(c1.purchases_value_cents, 1000);
        assert_eq!(c1.opening_value_cents, 0);
        assert_eq!(c1.cogs_cents, 600);

        // Period 2 rolls opening from the prior closing.
        conn.execute(
            "INSERT INTO stock_movements
               (id, item_id, kind, quantity, unit, reason, note, staff_id,
                unit_cost_cents, vendor, expense_category, created_at)
             VALUES ('m2','inv-1','add',6,'kg','Receiving',NULL,'s1',100,NULL,NULL,'2026-12-15T00:00:00.000Z')",
            [],
        )
        .unwrap();
        let c2 = create_inventory_count_conn(
            &conn,
            &CreateCountInput {
                period_start: "2026-12-01T00:00:00.000Z".into(),
                period_end: "2027-01-01T00:00:00.000Z".into(),
                staff_id: Some("s1".into()),
                items: vec![CountItemInput { item_id: "inv-1".into(), quantity: 3.0 }],
            },
        )
        .unwrap();
        // opening 400; purchases 600; closing 300; cogs 400+600-300=700
        assert_eq!(c2.opening_value_cents, 400);
        assert_eq!(c2.purchases_value_cents, 600);
        assert_eq!(c2.closing_value_cents, 300);
        assert_eq!(c2.cogs_cents, 700);
    }

    #[test]
    fn count_posts_adjustments_and_sets_quantities() {
        let conn = test_conn();
        let mut it = item("inv-1", 10.0);
        it.unit_cost_cents = 100;
        upsert_inventory_item_conn(&conn, &it).unwrap();
        let mut it2 = item("inv-2", 3.0);
        it2.unit_cost_cents = 50;
        upsert_inventory_item_conn(&conn, &it2).unwrap();
        let count = create_inventory_count_conn(
            &conn,
            &CreateCountInput {
                period_start: "2026-11-01T00:00:00.000Z".into(),
                period_end: "2026-12-01T00:00:00.000Z".into(),
                staff_id: Some("s1".into()),
                items: vec![
                    CountItemInput { item_id: "inv-1".into(), quantity: 4.0 },
                    CountItemInput { item_id: "inv-2".into(), quantity: 3.0 },
                ],
            },
        )
        .unwrap();
        // inv-1 counted 4 vs 10 -> adjustment movement of 6, qty set to 4.
        let movements = list_stock_movements_conn(&conn, Some("inv-1"), 10).unwrap();
        assert_eq!(movements.len(), 1);
        assert_eq!(movements[0].kind, "count-adjustment");
        assert_eq!(movements[0].quantity, 6.0);
        // inv-2 counted == on hand -> no movement, no outbox noise.
        assert!(list_stock_movements_conn(&conn, Some("inv-2"), 10).unwrap().is_empty());
        let qty: f64 = conn
            .query_row("SELECT quantity FROM inventory_items WHERE id = 'inv-1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(qty, 4.0);
        // Adjustment movement + inventory sync rows ride the same commit.
        let entries = pending_conn(&conn, 20).unwrap();
        assert!(entries.iter().any(|e| e.entity_type == "posStockMovements"));
        assert!(entries.iter().any(|e| e.entity_type == "posInventory"));
        // Unknown items fail loudly instead of silently valuing at zero.
        assert!(create_inventory_count_conn(
            &conn,
            &CreateCountInput {
                period_start: "2026-11-01T00:00:00.000Z".into(),
                period_end: "2026-12-01T00:00:00.000Z".into(),
                staff_id: None,
                items: vec![CountItemInput { item_id: "nope".into(), quantity: 1.0 }],
            },
        )
        .is_err());
        let _ = count;
    }

    #[test]
    fn post_count_expenses_marks_and_blocks_double_post() {
        let conn = test_conn();
        let mut it = item("inv-1", 10.0);
        it.unit_cost_cents = 100;
        upsert_inventory_item_conn(&conn, &it).unwrap();
        let count = create_inventory_count_conn(
            &conn,
            &CreateCountInput {
                period_start: "2026-11-01T00:00:00.000Z".into(),
                period_end: "2026-12-01T00:00:00.000Z".into(),
                staff_id: Some("s1".into()),
                items: vec![CountItemInput { item_id: "inv-1".into(), quantity: 4.0 }],
            },
        )
        .unwrap();

        let cogs = json!({ "id": "EXP-COGS-20261201", "totalAmount": 6.0 });
        let waste = json!({ "id": "EXP-WASTE-20261201", "totalAmount": 1.0 });
        let res = post_count_expenses_conn(&conn, &count.id, &cogs, Some(&waste)).unwrap();
        assert_eq!(res.cogs_expense_id, "EXP-COGS-20261201");
        assert_eq!(res.waste_expense_id.as_deref(), Some("EXP-WASTE-20261201"));

        let queued: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM outbox WHERE entity_type = 'expenses'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(queued, 2);

        // Double post is blocked.
        assert!(post_count_expenses_conn(&conn, &count.id, &cogs, None).is_err());
    }
}
