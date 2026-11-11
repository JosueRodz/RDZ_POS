use rusqlite::{params, Connection, OptionalExtension};
use tauri::State;

use crate::db::{now_ms, DbState};
use crate::models::{OutboxEntry, OutboxSummary};

pub const MAX_ATTEMPTS: i64 = 10;
const BASE_BACKOFF_MS: i64 = 30_000;
const MAX_BACKOFF_MS: i64 = 900_000;

pub fn backoff_ms(attempts: i64) -> i64 {
    let exp = attempts.saturating_sub(1).max(0) as u32;
    BASE_BACKOFF_MS
        .saturating_mul(2_i64.saturating_pow(exp.min(20)))
        .min(MAX_BACKOFF_MS)
}

pub fn enqueue_conn(
    conn: &Connection,
    entity_type: &str,
    entity_id: &str,
    idempotency_key: &str,
    payload: &serde_json::Value,
) -> Result<(), String> {
    conn.execute(
        "INSERT OR IGNORE INTO outbox
           (entity_type, entity_id, idempotency_key, payload, status, attempts, created_at)
         VALUES (?1, ?2, ?3, ?4, 'pending', 0, ?5)",
        params![entity_type, entity_id, idempotency_key, payload.to_string(), now_ms()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Replace any not-yet-synced entry for this entity (last-write-wins entities
/// like tabs, catalog, staff) and enqueue the fresh payload.
pub fn requeue_conn(
    conn: &Connection,
    entity_type: &str,
    entity_id: &str,
    payload: &serde_json::Value,
) -> Result<(), String> {
    conn.execute(
        "DELETE FROM outbox WHERE entity_type = ?1 AND entity_id = ?2 AND status = 'pending'",
        params![entity_type, entity_id],
    )
    .map_err(|e| e.to_string())?;
    enqueue_conn(
        conn,
        entity_type,
        entity_id,
        &uuid::Uuid::new_v4().to_string(),
        payload,
    )
}

fn map_entry(row: &rusqlite::Row<'_>) -> rusqlite::Result<OutboxEntry> {
    Ok(OutboxEntry {
        id: row.get("id")?,
        entity_type: row.get("entity_type")?,
        entity_id: row.get("entity_id")?,
        idempotency_key: row.get("idempotency_key")?,
        payload: row.get("payload")?,
        status: row.get("status")?,
        attempts: row.get("attempts")?,
        next_retry_at: row.get("next_retry_at")?,
        last_error: row.get("last_error")?,
        created_at: row.get("created_at")?,
    })
}

const ENTRY_COLUMNS: &str = "id, entity_type, entity_id, idempotency_key, payload,
     status, attempts, next_retry_at, last_error, created_at";

pub fn pending_conn(conn: &Connection, limit: i64) -> Result<Vec<OutboxEntry>, String> {
    let sql = format!(
        "SELECT {ENTRY_COLUMNS} FROM outbox
         WHERE status = 'pending' AND (next_retry_at IS NULL OR next_retry_at <= ?1)
         ORDER BY id LIMIT ?2"
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![now_ms(), limit], map_entry)
        .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

pub fn mark_synced_conn(conn: &Connection, ids: &[i64]) -> Result<usize, String> {
    if ids.is_empty() {
        return Ok(0);
    }
    let placeholders = vec!["?"; ids.len()].join(",");
    let sql = format!("UPDATE outbox SET status = 'synced' WHERE id IN ({placeholders})");
    conn.execute(&sql, rusqlite::params_from_iter(ids.iter()))
        .map_err(|e| e.to_string())
}

pub fn mark_failed_conn(conn: &Connection, id: i64, error: &str) -> Result<(), String> {
    let attempts: i64 = conn
        .query_row(
            "SELECT attempts FROM outbox WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("outbox entry {id} not found"))?;
    let new_attempts = attempts + 1;
    let status = if new_attempts >= MAX_ATTEMPTS {
        "failed"
    } else {
        "pending"
    };
    let next_retry_at = now_ms() + backoff_ms(new_attempts);
    conn.execute(
        "UPDATE outbox SET attempts = ?1, status = ?2, next_retry_at = ?3, last_error = ?4
         WHERE id = ?5",
        params![new_attempts, status, next_retry_at, error, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn summary_conn(conn: &Connection) -> Result<OutboxSummary, String> {
    let mut stmt = conn
        .prepare("SELECT status, COUNT(*) FROM outbox GROUP BY status")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
        .map_err(|e| e.to_string())?;
    let mut summary = OutboxSummary {
        pending: 0,
        failed: 0,
        synced: 0,
    };
    for row in rows {
        let (status, count) = row.map_err(|e| e.to_string())?;
        match status.as_str() {
            "pending" => summary.pending = count,
            "failed" => summary.failed = count,
            "synced" => summary.synced = count,
            _ => {}
        }
    }
    Ok(summary)
}

/// Move exhausted `failed` rows back to `pending` so the worker retries them
/// (e.g. after Firestore rules are deployed or an outage clears). Returns the
/// number requeued.
pub fn requeue_failed_conn(conn: &Connection) -> Result<usize, String> {
    conn.execute(
        "UPDATE outbox SET status = 'pending', attempts = 0, next_retry_at = NULL, last_error = NULL
         WHERE status = 'failed'",
        [],
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn outbox_pending(state: State<'_, DbState>, limit: Option<i64>) -> Result<Vec<OutboxEntry>, String> {
    let conn = super::lock_conn(&state)?;
    pending_conn(&conn, limit.unwrap_or(50).clamp(1, 500))
}

#[tauri::command]
pub fn outbox_mark_synced(state: State<'_, DbState>, ids: Vec<i64>) -> Result<usize, String> {
    let conn = super::lock_conn(&state)?;
    mark_synced_conn(&conn, &ids)
}

#[tauri::command]
pub fn outbox_mark_failed(state: State<'_, DbState>, id: i64, error: String) -> Result<(), String> {
    let conn = super::lock_conn(&state)?;
    mark_failed_conn(&conn, id, &error)
}

#[tauri::command]
pub fn outbox_summary(state: State<'_, DbState>) -> Result<OutboxSummary, String> {
    let conn = super::lock_conn(&state)?;
    summary_conn(&conn)
}

#[tauri::command]
pub fn outbox_requeue_failed(state: State<'_, DbState>) -> Result<usize, String> {
    let conn = super::lock_conn(&state)?;
    requeue_failed_conn(&conn)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_conn;
    use serde_json::json;

    #[test]
    fn backoff_grows_and_caps() {
        assert_eq!(backoff_ms(1), 30_000);
        assert_eq!(backoff_ms(2), 60_000);
        assert_eq!(backoff_ms(3), 120_000);
        assert_eq!(backoff_ms(10), MAX_BACKOFF_MS);
        assert_eq!(backoff_ms(50), MAX_BACKOFF_MS);
    }

    #[test]
    fn enqueue_dedupes_on_idempotency_key() {
        let conn = test_conn();
        enqueue_conn(&conn, "posSales", "s1", "s1", &json!({"a": 1})).unwrap();
        enqueue_conn(&conn, "posSales", "s1", "s1", &json!({"a": 1})).unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM outbox", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn requeue_replaces_pending_entry() {
        let conn = test_conn();
        requeue_conn(&conn, "posTabs", "t1", &json!({"v": 1})).unwrap();
        requeue_conn(&conn, "posTabs", "t1", &json!({"v": 2})).unwrap();
        let entries = pending_conn(&conn, 10).unwrap();
        assert_eq!(entries.len(), 1);
        assert!(entries[0].payload.contains("\"v\":2"));
    }

    #[test]
    fn pending_respects_retry_schedule() {
        let conn = test_conn();
        enqueue_conn(&conn, "posSales", "s1", "s1", &json!({})).unwrap();
        let entries = pending_conn(&conn, 10).unwrap();
        assert_eq!(entries.len(), 1);

        mark_failed_conn(&conn, entries[0].id, "network down").unwrap();
        // scheduled into the future -> not due yet
        assert_eq!(pending_conn(&conn, 10).unwrap().len(), 0);

        let (attempts, status, next_retry_at): (i64, String, i64) = conn
            .query_row(
                "SELECT attempts, status, next_retry_at FROM outbox WHERE id = ?1",
                params![entries[0].id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(attempts, 1);
        assert_eq!(status, "pending");
        assert!(next_retry_at > now_ms());

        // simulate the retry window elapsing
        conn.execute(
            "UPDATE outbox SET next_retry_at = ?1 WHERE id = ?2",
            params![now_ms() - 1, entries[0].id],
        )
        .unwrap();
        assert_eq!(pending_conn(&conn, 10).unwrap().len(), 1);
    }

    #[test]
    fn mark_synced_removes_from_pending() {
        let conn = test_conn();
        enqueue_conn(&conn, "posSales", "s1", "s1", &json!({})).unwrap();
        let entries = pending_conn(&conn, 10).unwrap();
        let n = mark_synced_conn(&conn, &[entries[0].id]).unwrap();
        assert_eq!(n, 1);
        assert_eq!(pending_conn(&conn, 10).unwrap().len(), 0);
        let summary = summary_conn(&conn).unwrap();
        assert_eq!(summary.synced, 1);
        assert_eq!(summary.pending, 0);
    }

    #[test]
    fn exhausted_retries_become_failed() {
        let conn = test_conn();
        enqueue_conn(&conn, "posSales", "s1", "s1", &json!({})).unwrap();
        let id = pending_conn(&conn, 10).unwrap()[0].id;
        for _ in 0..MAX_ATTEMPTS {
            conn.execute(
                "UPDATE outbox SET next_retry_at = NULL WHERE id = ?1",
                params![id],
            )
            .unwrap();
            mark_failed_conn(&conn, id, "still down").unwrap();
        }
        let summary = summary_conn(&conn).unwrap();
        assert_eq!(summary.failed, 1);
        assert_eq!(summary.pending, 0);
    }

    #[test]
    fn mark_synced_empty_is_noop() {
        let conn = test_conn();
        assert_eq!(mark_synced_conn(&conn, &[]).unwrap(), 0);
    }

    #[test]
    fn requeue_failed_moves_back_to_pending() {
        let conn = test_conn();
        enqueue_conn(&conn, "posSales", "s1", "s1", &json!({})).unwrap();
        let id = pending_conn(&conn, 10).unwrap()[0].id;
        for _ in 0..MAX_ATTEMPTS {
            conn.execute("UPDATE outbox SET next_retry_at = NULL WHERE id = ?1", params![id])
                .unwrap();
            mark_failed_conn(&conn, id, "still down").unwrap();
        }
        assert_eq!(summary_conn(&conn).unwrap().failed, 1);

        let moved = requeue_failed_conn(&conn).unwrap();
        assert_eq!(moved, 1);
        let summary = summary_conn(&conn).unwrap();
        assert_eq!(summary.failed, 0);
        assert_eq!(summary.pending, 1);
        // Reset so it is immediately due again.
        assert_eq!(pending_conn(&conn, 10).unwrap().len(), 1);
    }
}
