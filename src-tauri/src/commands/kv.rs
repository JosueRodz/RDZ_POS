use rusqlite::{params, Connection, OptionalExtension};
use tauri::State;

use crate::db::DbState;

pub fn kv_set_conn(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO kv (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = ?2",
        params![key, value],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn kv_get_conn(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    conn.query_row("SELECT value FROM kv WHERE key = ?1", params![key], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())
}

pub fn kv_delete_conn(conn: &Connection, key: &str) -> Result<(), String> {
    conn.execute("DELETE FROM kv WHERE key = ?1", params![key])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn kv_set(state: State<'_, DbState>, key: String, value: String) -> Result<(), String> {
    let conn = super::lock_conn(&state)?;
    kv_set_conn(&conn, &key, &value)
}

#[tauri::command]
pub fn kv_get(state: State<'_, DbState>, key: String) -> Result<Option<String>, String> {
    let conn = super::lock_conn(&state)?;
    kv_get_conn(&conn, &key)
}

#[tauri::command]
pub fn kv_delete(state: State<'_, DbState>, key: String) -> Result<(), String> {
    let conn = super::lock_conn(&state)?;
    kv_delete_conn(&conn, &key)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_conn;

    #[test]
    fn set_get_delete_roundtrip() {
        let conn = test_conn();
        assert_eq!(kv_get_conn(&conn, "terminalId").unwrap(), None);
        kv_set_conn(&conn, "terminalId", "T-1").unwrap();
        assert_eq!(kv_get_conn(&conn, "terminalId").unwrap().as_deref(), Some("T-1"));
        kv_set_conn(&conn, "terminalId", "T-2").unwrap();
        assert_eq!(kv_get_conn(&conn, "terminalId").unwrap().as_deref(), Some("T-2"));
        kv_delete_conn(&conn, "terminalId").unwrap();
        assert_eq!(kv_get_conn(&conn, "terminalId").unwrap(), None);
    }
}
