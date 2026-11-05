use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;
use tauri::State;

use crate::db::{now_ms, DbState};
use crate::models::Category;

use super::outbox::{enqueue_conn, requeue_conn};

pub fn category_payload(category: &Category) -> serde_json::Value {
    json!({
        "id": category.id,
        "name": category.name,
        "nameEs": category.name_es,
        "sort": category.sort,
        "createdAt": category.created_at,
        "updatedAt": category.updated_at,
    })
}

pub fn upsert_category_conn(conn: &Connection, input: &Category) -> Result<Category, String> {
    let id = if input.id.trim().is_empty() {
        format!("cat-{}", uuid::Uuid::new_v4())
    } else {
        input.id.clone()
    };
    let name = input.name.trim();
    if name.is_empty() {
        return Err("Category name is required".into());
    }

    let existing_created: Option<i64> = conn
        .query_row(
            "SELECT created_at FROM categories WHERE id = ?1",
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

    let category = Category {
        id: id.clone(),
        name: name.to_string(),
        name_es: input.name_es.clone().filter(|v| !v.trim().is_empty()),
        sort: input.sort,
        created_at,
        updated_at: now,
    };

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO categories (id, name, name_es, sort, updated_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           name_es = excluded.name_es,
           sort = excluded.sort,
           updated_at = excluded.updated_at",
        params![
            category.id,
            category.name,
            category.name_es,
            category.sort,
            category.updated_at,
            category.created_at,
        ],
    )
    .map_err(|e| e.to_string())?;
    requeue_conn(&tx, "posCategories", &category.id, &category_payload(&category))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(category)
}

pub fn list_categories_conn(conn: &Connection) -> Result<Vec<Category>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, name, name_es, sort, created_at, updated_at
             FROM categories ORDER BY sort, name",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(Category {
                id: row.get(0)?,
                name: row.get(1)?,
                name_es: row.get(2)?,
                sort: row.get(3)?,
                created_at: row.get(4)?,
                updated_at: row.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

pub fn delete_category_conn(conn: &Connection, id: &str) -> Result<(), String> {
    let catalog_refs: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM catalog_items WHERE category_id = ?1",
            params![id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if catalog_refs > 0 {
        return Err("Cannot delete a category that still has menu items".into());
    }
    let inventory_refs: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM inventory_items WHERE category_id = ?1",
            params![id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if inventory_refs > 0 {
        return Err("Cannot delete a category that still has stock items".into());
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM categories WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    // Tombstone so the sync worker can delete the cloud document.
    enqueue_conn(
        &tx,
        "posCategories",
        id,
        &uuid::Uuid::new_v4().to_string(),
        &json!({ "id": id, "__delete": true }),
    )?;
    tx.commit().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn upsert_category(state: State<'_, DbState>, category: Category) -> Result<Category, String> {
    let conn = super::lock_conn(&state)?;
    upsert_category_conn(&conn, &category)
}

#[tauri::command]
pub fn list_categories(state: State<'_, DbState>) -> Result<Vec<Category>, String> {
    let conn = super::lock_conn(&state)?;
    list_categories_conn(&conn)
}

#[tauri::command]
pub fn delete_category(state: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = super::lock_conn(&state)?;
    delete_category_conn(&conn, &id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::outbox::pending_conn;
    use crate::db::test_conn;
    use crate::models::{CatalogItem, CatalogModifier};

    fn category(id: &str, name: &str) -> Category {
        Category {
            id: id.into(),
            name: name.into(),
            name_es: None,
            sort: 0,
            created_at: 0,
            updated_at: 0,
        }
    }

    fn catalog_item(id: &str, category_id: &str) -> CatalogItem {
        CatalogItem {
            id: id.into(),
            name: "Burger".into(),
            name_es: None,
            price_cents: 1000,
            taxable: true,
            category_id: Some(category_id.into()),
            station: None,
            status: "active".into(),
            modifiers: Vec::<CatalogModifier>::new(),
        }
    }

    #[test]
    fn upsert_preserves_created_at_and_coalesces_outbox() {
        let conn = test_conn();
        let first = upsert_category_conn(&conn, &category("cat-1", "Drinks")).unwrap();
        let mut renamed = category("cat-1", "Beverages");
        renamed.created_at = 1;
        let second = upsert_category_conn(&conn, &renamed).unwrap();
        assert_eq!(second.created_at, first.created_at);

        let listed = list_categories_conn(&conn).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].name, "Beverages");
        assert_eq!(pending_conn(&conn, 10).unwrap().len(), 1);
    }

    #[test]
    fn delete_blocks_catalog_references() {
        let conn = test_conn();
        upsert_category_conn(&conn, &category("cat-1", "Drinks")).unwrap();
        super::super::catalog::upsert_catalog_item_conn(&conn, &catalog_item("item-1", "cat-1"))
            .unwrap();
        assert!(delete_category_conn(&conn, "cat-1").is_err());
    }

    #[test]
    fn delete_enqueues_tombstone() {
        let conn = test_conn();
        upsert_category_conn(&conn, &category("cat-1", "Drinks")).unwrap();
        conn.execute("DELETE FROM outbox", []).unwrap();
        delete_category_conn(&conn, "cat-1").unwrap();
        assert!(list_categories_conn(&conn).unwrap().is_empty());
        let entries = pending_conn(&conn, 10).unwrap();
        assert_eq!(entries.len(), 1);
        assert!(entries[0].payload.contains("__delete"));
    }
}
