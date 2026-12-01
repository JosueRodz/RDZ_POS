use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use tauri::State;

use crate::db::{now_ms, DbState};
use crate::models::{Recipe, RecipeLine};

use super::inventory::validate_unit;
use super::outbox::requeue_conn;

pub fn recipe_payload(recipe: &Recipe) -> Value {
    json!({
        "catalogItemId": recipe.catalog_item_id,
        "lines": recipe.lines.iter().map(|l| json!({
            "stockItemId": l.stock_item_id,
            "quantity": l.quantity,
            "usageUnit": l.usage_unit,
        })).collect::<Vec<_>>(),
        "updatedAt": recipe.updated_at,
    })
}

fn recipe_from_row(row: &rusqlite::Row<'_>) -> Result<Recipe, rusqlite::Error> {
    let lines_json: String = row.get(1)?;
    Ok(Recipe {
        catalog_item_id: row.get(0)?,
        lines: serde_json::from_str(&lines_json).unwrap_or_default(),
        updated_at: row.get(2)?,
    })
}

pub fn get_recipe_conn(conn: &Connection, catalog_item_id: &str) -> Result<Option<Recipe>, String> {
    conn.query_row(
        "SELECT catalog_item_id, lines_json, updated_at FROM recipes WHERE catalog_item_id = ?1",
        params![catalog_item_id],
        recipe_from_row,
    )
    .optional()
    .map_err(|e| e.to_string())
}

pub fn list_recipes_conn(conn: &Connection) -> Result<Vec<Recipe>, String> {
    let mut stmt = conn
        .prepare("SELECT catalog_item_id, lines_json, updated_at FROM recipes")
        .map_err(|e| e.to_string())?;
    stmt.query_map([], recipe_from_row)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// Upsert a recipe. An empty line list deletes the recipe (dish back to no-recipe).
pub fn set_recipe_conn(
    conn: &Connection,
    catalog_item_id: &str,
    lines: Vec<RecipeLine>,
) -> Result<Option<Recipe>, String> {
    if catalog_item_id.trim().is_empty() {
        return Err("Catalog item id is required".into());
    }
    // Every line must reference a real stock item with a positive quantity.
    for line in &lines {
        if line.stock_item_id.trim().is_empty() {
            return Err("Recipe lines need a stock item".into());
        }
        if !line.quantity.is_finite() || line.quantity <= 0.0 {
            return Err("Recipe quantities must be greater than zero".into());
        }
        if let Some(u) = line.usage_unit.as_deref().filter(|v| !v.trim().is_empty()) {
            validate_unit(u)?;
        }
        let exists: bool = conn
            .query_row(
                "SELECT 1 FROM inventory_items WHERE id = ?1",
                params![line.stock_item_id],
                |_| Ok(true),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .unwrap_or(false);
        if !exists {
            return Err(format!("Unknown stock item: {}", line.stock_item_id));
        }
    }
    let now = now_ms();
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let out = if lines.is_empty() {
        tx.execute("DELETE FROM recipes WHERE catalog_item_id = ?1", params![catalog_item_id])
            .map_err(|e| e.to_string())?;
        requeue_conn(&tx, "posRecipes", catalog_item_id, &json!({ "deleted": true }))?;
        None
    } else {
        let lines_json = serde_json::to_string(&lines).map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO recipes (catalog_item_id, lines_json, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(catalog_item_id) DO UPDATE SET
               lines_json = excluded.lines_json,
               updated_at = excluded.updated_at",
            params![catalog_item_id, lines_json, now],
        )
        .map_err(|e| e.to_string())?;
        let recipe = Recipe { catalog_item_id: catalog_item_id.to_string(), lines, updated_at: now };
        requeue_conn(&tx, "posRecipes", catalog_item_id, &recipe_payload(&recipe))?;
        Some(recipe)
    };
    tx.commit().map_err(|e| e.to_string())?;
    Ok(out)
}

#[tauri::command]
pub fn get_recipe(state: State<'_, DbState>, catalog_item_id: String) -> Result<Option<Recipe>, String> {
    let conn = super::lock_conn(&state)?;
    get_recipe_conn(&conn, &catalog_item_id)
}

#[tauri::command]
pub fn list_recipes(state: State<'_, DbState>) -> Result<Vec<Recipe>, String> {
    let conn = super::lock_conn(&state)?;
    list_recipes_conn(&conn)
}

#[tauri::command]
pub fn set_recipe(
    state: State<'_, DbState>,
    catalog_item_id: String,
    lines: Vec<RecipeLine>,
) -> Result<Option<Recipe>, String> {
    let conn = super::lock_conn(&state)?;
    set_recipe_conn(&conn, &catalog_item_id, lines)
}
