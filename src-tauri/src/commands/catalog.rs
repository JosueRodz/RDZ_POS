use rusqlite::{params, Connection};
use serde_json::json;
use tauri::State;

use crate::db::{now_ms, DbState};
use crate::models::{CatalogItem, CatalogModifier};

use super::outbox::requeue_conn;

pub fn catalog_payload(item: &CatalogItem) -> serde_json::Value {
    json!({
        "id": item.id,
        "name": item.name,
        "nameEs": item.name_es,
        "price": super::sales::cents_to_decimal(item.price_cents),
        "taxable": item.taxable,
        "categoryId": item.category_id,
        "station": item.station,
        "status": item.status,
        "modifiers": item.modifiers.iter().map(|m| json!({
            "id": m.id,
            "name": m.name,
            "nameEs": m.name_es,
            "price": super::sales::cents_to_decimal(m.price_cents),
            "sort": m.sort,
        })).collect::<Vec<_>>(),
    })
}

pub fn upsert_catalog_item_conn(conn: &Connection, item: &CatalogItem) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO catalog_items
           (id, name, name_es, price_cents, taxable, category_id, station, status, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           name_es = excluded.name_es,
           price_cents = excluded.price_cents,
           taxable = excluded.taxable,
           category_id = excluded.category_id,
           station = excluded.station,
           status = excluded.status,
           updated_at = excluded.updated_at",
        params![
            item.id,
            item.name,
            item.name_es,
            item.price_cents,
            item.taxable as i64,
            item.category_id,
            item.station,
            item.status,
            now_ms(),
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM catalog_modifiers WHERE item_id = ?1",
        params![item.id],
    )
    .map_err(|e| e.to_string())?;
    for m in &item.modifiers {
        tx.execute(
            "INSERT INTO catalog_modifiers (id, item_id, name, name_es, price_cents, sort)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![m.id, item.id, m.name, m.name_es, m.price_cents, m.sort],
        )
        .map_err(|e| e.to_string())?;
    }
    requeue_conn(&tx, "posCatalog", &item.id, &catalog_payload(item))?;
    tx.commit().map_err(|e| e.to_string())
}

pub fn set_catalog_status_conn(conn: &Connection, id: &str, status: &str) -> Result<(), String> {
    conn.execute(
        "UPDATE catalog_items SET status = ?1, updated_at = ?2 WHERE id = ?3",
        params![status, now_ms(), id],
    )
    .map_err(|e| e.to_string())?;
    // Re-enqueue the updated document so the status change reaches Firestore.
    if let Some(item) = list_catalog_conn(conn, false)?
        .into_iter()
        .find(|item| item.id == id)
    {
        requeue_conn(conn, "posCatalog", &item.id, &catalog_payload(&item))?;
    }
    Ok(())
}

fn modifiers_for(conn: &Connection, item_id: &str) -> Result<Vec<CatalogModifier>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, name, name_es, price_cents, sort FROM catalog_modifiers
             WHERE item_id = ?1 ORDER BY sort, name",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![item_id], |row| {
            Ok(CatalogModifier {
                id: row.get(0)?,
                name: row.get(1)?,
                name_es: row.get(2)?,
                price_cents: row.get(3)?,
                sort: row.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

pub fn list_catalog_conn(conn: &Connection, active_only: bool) -> Result<Vec<CatalogItem>, String> {
    let sql = if active_only {
        "SELECT id, name, name_es, price_cents, taxable, category_id, station, status
         FROM catalog_items WHERE status = 'active' ORDER BY name"
    } else {
        "SELECT id, name, name_es, price_cents, taxable, category_id, station, status
         FROM catalog_items ORDER BY name"
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                CatalogItem {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    name_es: row.get(2)?,
                    price_cents: row.get(3)?,
                    taxable: row.get::<_, i64>(4)? != 0,
                    category_id: row.get(5)?,
                    station: row.get(6)?,
                    status: row.get(7)?,
                    modifiers: vec![],
                },
                row.get::<_, String>(0)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    let mut items = Vec::new();
    for row in rows {
        let (mut item, id) = row.map_err(|e| e.to_string())?;
        item.modifiers = modifiers_for(conn, &id)?;
        items.push(item);
    }
    Ok(items)
}

#[tauri::command]
pub fn upsert_catalog_item(
    state: State<'_, DbState>,
    item: CatalogItem,
) -> Result<CatalogItem, String> {
    let conn = super::lock_conn(&state)?;
    upsert_catalog_item_conn(&conn, &item)?;
    Ok(item)
}

#[tauri::command]
pub fn set_catalog_status(state: State<'_, DbState>, id: String, status: String) -> Result<(), String> {
    let conn = super::lock_conn(&state)?;
    set_catalog_status_conn(&conn, &id, &status)
}

#[tauri::command]
pub fn list_catalog(
    state: State<'_, DbState>,
    active_only: Option<bool>,
) -> Result<Vec<CatalogItem>, String> {
    let conn = super::lock_conn(&state)?;
    list_catalog_conn(&conn, active_only.unwrap_or(true))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::outbox::pending_conn;
    use crate::db::test_conn;

    fn test_item(id: &str) -> CatalogItem {
        CatalogItem {
            id: id.into(),
            name: "Burger".into(),
            name_es: Some("Hamburguesa".into()),
            price_cents: 1099,
            taxable: true,
            category_id: Some("mains".into()),
            station: Some("kitchen".into()),
            status: "active".into(),
            modifiers: vec![CatalogModifier {
                id: "mod-1".into(),
                name: "Extra cheese".into(),
                name_es: Some("Queso extra".into()),
                price_cents: 150,
                sort: 0,
            }],
        }
    }

    #[test]
    fn upsert_replaces_modifiers_and_coalesces_outbox() {
        let conn = test_conn();
        upsert_catalog_item_conn(&conn, &test_item("item-1")).unwrap();
        let mut v2 = test_item("item-1");
        v2.price_cents = 1199;
        v2.modifiers = vec![];
        upsert_catalog_item_conn(&conn, &v2).unwrap();

        let items = list_catalog_conn(&conn, true).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].price_cents, 1199);
        assert!(items[0].modifiers.is_empty());

        let entries = pending_conn(&conn, 10).unwrap();
        assert_eq!(entries.len(), 1);
        assert!(entries[0].payload.contains("11.99"));
    }

    #[test]
    fn inactive_items_hidden_when_active_only() {
        let conn = test_conn();
        upsert_catalog_item_conn(&conn, &test_item("item-1")).unwrap();
        set_catalog_status_conn(&conn, "item-1", "inactive").unwrap();
        assert!(list_catalog_conn(&conn, true).unwrap().is_empty());
        assert_eq!(list_catalog_conn(&conn, false).unwrap().len(), 1);
    }

    #[test]
    fn status_change_requeues_payload() {
        let conn = test_conn();
        upsert_catalog_item_conn(&conn, &test_item("item-1")).unwrap();
        conn.execute("DELETE FROM outbox", []).unwrap();
        set_catalog_status_conn(&conn, "item-1", "inactive").unwrap();
        let entries = pending_conn(&conn, 10).unwrap();
        assert_eq!(entries.len(), 1);
        assert!(entries[0].payload.contains("inactive"));
    }
}
