use rusqlite::{params, Connection};
use serde_json::Value;
use tauri::State;

use crate::db::DbState;

use super::outbox::requeue_conn;

pub const SETTINGS_KEY: &str = "settings:v1";
pub const COMPANY_PROFILE_KEY: &str = "companyProfile:v1";

fn put_kv_conn(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO kv (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Local operational settings + outbox entry in one transaction.
pub fn save_settings_conn(conn: &Connection, value: &Value) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    put_kv_conn(&tx, SETTINGS_KEY, &value.to_string())?;
    requeue_conn(&tx, "posSettings", "settings", value)?;
    tx.commit().map_err(|e| e.to_string())
}

/// Local profile edit + outbox entry routed to the company root doc (merge).
pub fn save_company_profile_conn(conn: &Connection, value: &Value) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    put_kv_conn(&tx, COMPANY_PROFILE_KEY, &value.to_string())?;
    requeue_conn(&tx, "companyProfile", "company", value)?;
    tx.commit().map_err(|e| e.to_string())
}

/// Cache cloud profile without enqueueing it: bootstrap must not echo cloud
/// data back into the outbox.
pub fn cache_company_profile_conn(conn: &Connection, value: &Value) -> Result<(), String> {
    put_kv_conn(conn, COMPANY_PROFILE_KEY, &value.to_string())
}

#[tauri::command]
pub fn save_settings(state: State<'_, DbState>, settings: Value) -> Result<(), String> {
    let conn = super::lock_conn(&state)?;
    save_settings_conn(&conn, &settings)
}

#[tauri::command]
pub fn save_company_profile(state: State<'_, DbState>, profile: Value) -> Result<(), String> {
    let conn = super::lock_conn(&state)?;
    save_company_profile_conn(&conn, &profile)
}

#[tauri::command]
pub fn cache_company_profile(state: State<'_, DbState>, profile: Value) -> Result<(), String> {
    let conn = super::lock_conn(&state)?;
    cache_company_profile_conn(&conn, &profile)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::outbox::pending_conn;
    use crate::db::test_conn;
    use serde_json::json;

    #[test]
    fn save_settings_persists_and_enqueues() {
        let conn = test_conn();
        save_settings_conn(&conn, &json!({"currency":"USD"})).unwrap();
        let stored: String = conn
            .query_row(
                "SELECT value FROM kv WHERE key = ?1",
                params![SETTINGS_KEY],
                |r| r.get(0),
            )
            .unwrap();
        assert!(stored.contains("USD"));
        let entries = pending_conn(&conn, 10).unwrap();
        assert_eq!(entries[0].entity_type, "posSettings");
        assert_eq!(entries[0].entity_id, "settings");
    }

    #[test]
    fn cache_profile_does_not_enqueue() {
        let conn = test_conn();
        cache_company_profile_conn(&conn, &json!({"name":"RDZ"})).unwrap();
        assert!(pending_conn(&conn, 10).unwrap().is_empty());
        let stored: String = conn
            .query_row(
                "SELECT value FROM kv WHERE key = ?1",
                params![COMPANY_PROFILE_KEY],
                |r| r.get(0),
            )
            .unwrap();
        assert!(stored.contains("RDZ"));
    }

    #[test]
    fn save_profile_enqueues_merge_target() {
        let conn = test_conn();
        save_company_profile_conn(&conn, &json!({"name":"RDZ"})).unwrap();
        let entries = pending_conn(&conn, 10).unwrap();
        assert_eq!(entries[0].entity_type, "companyProfile");
    }
}
