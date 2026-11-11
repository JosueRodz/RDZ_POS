use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use tauri::State;

use crate::db::{now_ms, DbState};
use crate::printing::{render_ticket, tcp, PrinterConfig, PrintJob, TicketLine};

use super::kv::{kv_get_conn, kv_set_conn};
use super::outbox::{backoff_ms, MAX_ATTEMPTS};

pub const PRINTER_CONFIG_KEY: &str = "printer:v1";
pub const JOB_KINDS: &[&str] = &["kitchen", "zreport", "receipt", "test"];

fn job_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<PrintJob> {
    Ok(PrintJob {
        id: row.get("id")?,
        kind: row.get("kind")?,
        text: row.get("text")?,
        status: row.get("status")?,
        attempts: row.get("attempts")?,
        next_retry_at: row.get("next_retry_at")?,
        last_error: row.get("last_error")?,
        ref_id: row.get("ref_id")?,
        created_at: row.get("created_at")?,
    })
}

const JOB_COLUMNS: &str = "id, kind, text, status, attempts, next_retry_at, last_error, ref_id, created_at";

pub fn printer_config_conn(conn: &Connection) -> Result<Option<PrinterConfig>, String> {
    Ok(PrinterConfig::from_kv(kv_get_conn(conn, PRINTER_CONFIG_KEY)?))
}

pub fn save_printer_config_conn(conn: &Connection, config: &Value) -> Result<(), String> {
    kv_set_conn(conn, PRINTER_CONFIG_KEY, &config.to_string())
}

pub fn enqueue_print_job_conn(
    conn: &Connection,
    kind: &str,
    text: &str,
    ref_id: Option<&str>,
) -> Result<PrintJob, String> {
    if !JOB_KINDS.contains(&kind) {
        return Err(format!("Unsupported print job kind: {kind}"));
    }
    if text.trim().is_empty() {
        return Err("Print job text is required".into());
    }
    let job = PrintJob {
        id: format!("prn-{}", uuid::Uuid::new_v4()),
        kind: kind.to_string(),
        text: text.to_string(),
        status: "pending".into(),
        attempts: 0,
        next_retry_at: None,
        last_error: None,
        ref_id: ref_id.map(|v| v.to_string()),
        created_at: now_ms(),
    };
    conn.execute(
        "INSERT INTO print_jobs
           (id, kind, text, status, attempts, next_retry_at, last_error, ref_id, created_at)
         VALUES (?1, ?2, ?3, 'pending', 0, NULL, NULL, ?4, ?5)",
        params![job.id, job.kind, job.text, job.ref_id, job.created_at],
    )
    .map_err(|e| e.to_string())?;
    Ok(job)
}

pub fn list_print_jobs_conn(
    conn: &Connection,
    status: Option<&str>,
    limit: i64,
) -> Result<Vec<PrintJob>, String> {
    let sql = match status {
        Some(_) => format!(
            "SELECT {JOB_COLUMNS} FROM print_jobs WHERE status = ?1 ORDER BY created_at DESC LIMIT ?2"
        ),
        None => format!(
            "SELECT {JOB_COLUMNS} FROM print_jobs ORDER BY created_at DESC LIMIT ?1"
        ),
    };
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = match status {
        Some(s) => stmt.query_map(params![s, limit], job_from_row),
        None => stmt.query_map(params![limit], job_from_row),
    }
    .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

/// Claim the next due pending job and deliver it over TCP. On failure the job
/// returns to `pending` with outbox-style backoff (or `failed` when attempts
/// are exhausted). Ok(None) means nothing is due.
pub fn print_claim_next_conn(conn: &Connection) -> Result<Option<PrintJob>, String> {
    let config = printer_config_conn(conn)?
        .ok_or_else(|| "No printer configured".to_string())?;
    let now = now_ms();
    let job: Option<PrintJob> = conn
        .query_row(
            &format!(
                "SELECT {JOB_COLUMNS} FROM print_jobs
                 WHERE status = 'pending' AND (next_retry_at IS NULL OR next_retry_at <= ?1)
                 ORDER BY created_at LIMIT ?2"
            ),
            params![now, 1],
            job_from_row,
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some(job) = job else { return Ok(None) };

    conn.execute("UPDATE print_jobs SET status = 'sending' WHERE id = ?1", params![job.id])
        .map_err(|e| e.to_string())?;

    // The stored text is plain ticket lines; render with the configured width.
    let rendered = render_ticket(config.width, &ticket_lines_from_text(&job.text, &job.kind));
    match tcp::send(&config.host, config.port, &rendered) {
        Ok(()) => {
            conn.execute(
                "UPDATE print_jobs SET status = 'sent', last_error = NULL WHERE id = ?1",
                params![job.id],
            )
            .map_err(|e| e.to_string())?;
            Ok(Some(PrintJob { status: "sent".into(), ..job }))
        }
        Err(err) => {
            let attempts = job.attempts + 1;
            let status = if attempts >= MAX_ATTEMPTS { "failed" } else { "pending" };
            let next_retry_at = if status == "pending" { Some(now + backoff_ms(attempts)) } else { None };
            conn.execute(
                "UPDATE print_jobs SET status = ?1, attempts = ?2, next_retry_at = ?3, last_error = ?4
                 WHERE id = ?5",
                params![status, attempts, next_retry_at, err, job.id],
            )
            .map_err(|e| e.to_string())?;
            Err(err)
        }
    }
}

/// Emphasis header (first non-empty line), rule after it when it looks like a
/// "== x ==" banner, plain body lines, and a cut.
fn ticket_lines_from_text(text: &str, kind: &str) -> Vec<TicketLine> {
    let mut out: Vec<TicketLine> = Vec::new();
    let mut first = true;
    for line in text.lines() {
        let trimmed = line.trim_end();
        if first && !trimmed.is_empty() {
            out.push(TicketLine::emphasis(trimmed));
            if trimmed.starts_with("== ") || kind == "test" {
                out.push(TicketLine::rule());
            }
            first = false;
        } else {
            out.push(TicketLine::text(trimmed));
        }
    }
    out
}

pub fn reprint_print_job_conn(conn: &Connection, id: &str) -> Result<(), String> {
    let changed = conn
        .execute(
            "UPDATE print_jobs SET status = 'pending', attempts = 0, next_retry_at = NULL,
                    last_error = NULL
             WHERE id = ?1 AND status <> 'sending'",
            params![id],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err("Print job not found or currently sending".into());
    }
    Ok(())
}

pub fn cancel_print_job_conn(conn: &Connection, id: &str) -> Result<(), String> {
    let changed = conn
        .execute(
            "UPDATE print_jobs SET status = 'canceled' WHERE id = ?1 AND status IN ('pending', 'failed')",
            params![id],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err("Only pending or failed jobs can be canceled".into());
    }
    Ok(())
}

#[tauri::command]
pub fn enqueue_print_job(
    state: State<'_, DbState>,
    kind: String,
    text: String,
    ref_id: Option<String>,
) -> Result<PrintJob, String> {
    let conn = super::lock_conn(&state)?;
    enqueue_print_job_conn(&conn, &kind, &text, ref_id.as_deref())
}

#[tauri::command]
pub fn list_print_jobs(
    state: State<'_, DbState>,
    status: Option<String>,
    limit: Option<i64>,
) -> Result<Vec<PrintJob>, String> {
    let conn = super::lock_conn(&state)?;
    list_print_jobs_conn(&conn, status.as_deref(), limit.unwrap_or(50).clamp(1, 500))
}

#[tauri::command]
pub fn print_claim_next(state: State<'_, DbState>) -> Result<Option<PrintJob>, String> {
    let conn = super::lock_conn(&state)?;
    print_claim_next_conn(&conn)
}

#[tauri::command]
pub fn reprint_print_job(state: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = super::lock_conn(&state)?;
    reprint_print_job_conn(&conn, &id)
}

#[tauri::command]
pub fn cancel_print_job(state: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = super::lock_conn(&state)?;
    cancel_print_job_conn(&conn, &id)
}

#[tauri::command]
pub fn get_printer_config(state: State<'_, DbState>) -> Result<Option<PrinterConfig>, String> {
    let conn = super::lock_conn(&state)?;
    printer_config_conn(&conn)
}

#[tauri::command]
pub fn save_printer_config(state: State<'_, DbState>, config: Value) -> Result<(), String> {
    let conn = super::lock_conn(&state)?;
    save_printer_config_conn(&conn, &config)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_conn;
    use serde_json::json;

    fn configure_dead_printer(conn: &Connection) {
        save_printer_config_conn(conn, &json!({ "host": "127.0.0.1", "port": 1, "width": 42 }))
            .unwrap();
    }

    #[test]
    fn enqueue_validates_and_lists() {
        let conn = test_conn();
        assert!(enqueue_print_job_conn(&conn, "nope", "x", None).is_err());
        assert!(enqueue_print_job_conn(&conn, "kitchen", "  ", None).is_err());
        let job = enqueue_print_job_conn(&conn, "kitchen", "== Table 4 ==", Some("tab-1")).unwrap();
        assert_eq!(job.status, "pending");
        assert_eq!(list_print_jobs_conn(&conn, Some("pending"), 10).unwrap().len(), 1);
    }

    #[test]
    fn claim_without_config_is_an_error() {
        let conn = test_conn();
        enqueue_print_job_conn(&conn, "kitchen", "ticket", None).unwrap();
        assert!(print_claim_next_conn(&conn).is_err());
    }

    #[test]
    fn claim_applies_backoff_on_failure() {
        let conn = test_conn();
        configure_dead_printer(&conn);
        enqueue_print_job_conn(&conn, "kitchen", "== Table 4 ==\n1x Cafe", None).unwrap();
        assert!(print_claim_next_conn(&conn).is_err());

        let job = list_print_jobs_conn(&conn, Some("pending"), 10).unwrap().remove(0);
        assert_eq!(job.attempts, 1);
        assert!(job.next_retry_at.unwrap() > now_ms());
        assert!(job.last_error.unwrap().contains("printer"));
        // Not due yet: a second claim finds nothing.
        assert!(print_claim_next_conn(&conn).unwrap().is_none());
    }

    #[test]
    fn reprint_and_cancel_transitions() {
        let conn = test_conn();
        configure_dead_printer(&conn);
        let job = enqueue_print_job_conn(&conn, "kitchen", "x", None).unwrap();
        print_claim_next_conn(&conn).unwrap_err();

        reprint_print_job_conn(&conn, &job.id).unwrap();
        let requeued = list_print_jobs_conn(&conn, Some("pending"), 10).unwrap();
        assert_eq!(requeued[0].attempts, 0);

        cancel_print_job_conn(&conn, &job.id).unwrap();
        assert!(list_print_jobs_conn(&conn, Some("pending"), 10).unwrap().is_empty());
        assert!(cancel_print_job_conn(&conn, &job.id).is_err());
    }
}
