use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;
use tauri::State;

use crate::db::DbState;
use crate::models::ReservationRecord;

use super::outbox::requeue_conn;

pub const STATUSES: &[&str] = &["booked", "seated", "cancelled", "no-show"];

pub fn reservation_payload(r: &ReservationRecord) -> serde_json::Value {
    json!({
        "id": r.id,
        "tableNumber": r.table_number,
        "guestName": r.guest_name,
        "partySize": r.party_size,
        "reservedAt": r.reserved_at,
        "notes": r.notes,
        "status": r.status,
        "createdBy": r.created_by,
        "updatedBy": r.updated_by,
        "createdAt": r.created_at,
        "updatedAt": r.updated_at,
    })
}

fn now_iso(conn: &Connection) -> Result<String, String> {
    conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| r.get(0))
        .map_err(|e| e.to_string())
}

pub fn upsert_reservation_conn(
    conn: &Connection,
    input: &ReservationRecord,
) -> Result<ReservationRecord, String> {
    let id = if input.id.trim().is_empty() {
        format!("res-{}", uuid::Uuid::new_v4())
    } else {
        input.id.clone()
    };
    if !(1..=50).contains(&input.table_number) {
        return Err("Table number must be between 1 and 50".into());
    }
    let guest_name = input.guest_name.trim();
    if guest_name.is_empty() {
        return Err("Guest name is required".into());
    }
    if input.party_size < 1 {
        return Err("Party size must be at least 1".into());
    }
    if input.reserved_at.trim().is_empty() {
        return Err("Reservation time is required".into());
    }
    if !STATUSES.contains(&input.status.as_str()) {
        return Err(format!("Unsupported reservation status: {}", input.status));
    }

    let existing_created: Option<String> = conn
        .query_row(
            "SELECT created_at FROM reservations WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let now = now_iso(conn)?;
    let created_at = existing_created.unwrap_or_else(|| {
        if input.created_at.trim().is_empty() {
            now.clone()
        } else {
            input.created_at.clone()
        }
    });

    let reservation = ReservationRecord {
        id: id.clone(),
        table_number: input.table_number,
        guest_name: guest_name.to_string(),
        party_size: input.party_size,
        reserved_at: input.reserved_at.clone(),
        notes: input.notes.clone().filter(|v| !v.trim().is_empty()),
        status: input.status.clone(),
        created_by: input.created_by.clone(),
        updated_by: input.updated_by.clone(),
        created_at,
        updated_at: now,
    };

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO reservations
           (id, table_number, guest_name, party_size, reserved_at, notes, status,
            created_by, updated_by, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(id) DO UPDATE SET
           table_number = excluded.table_number,
           guest_name = excluded.guest_name,
           party_size = excluded.party_size,
           reserved_at = excluded.reserved_at,
           notes = excluded.notes,
           status = excluded.status,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at",
        params![
            reservation.id,
            reservation.table_number,
            reservation.guest_name,
            reservation.party_size,
            reservation.reserved_at,
            reservation.notes,
            reservation.status,
            reservation.created_by,
            reservation.updated_by,
            reservation.created_at,
            reservation.updated_at,
        ],
    )
    .map_err(|e| e.to_string())?;
    requeue_conn(
        &tx,
        "posReservations",
        &reservation.id,
        &reservation_payload(&reservation),
    )?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(reservation)
}

pub fn list_reservations_conn(
    conn: &Connection,
    status: Option<&str>,
    table_number: Option<i64>,
) -> Result<Vec<ReservationRecord>, String> {
    let mut sql = "SELECT id, table_number, guest_name, party_size, reserved_at, notes,
                          status, created_by, updated_by, created_at, updated_at
                   FROM reservations WHERE 1 = 1"
        .to_string();
    let mut args: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
    if let Some(status) = status {
        sql.push_str(" AND status = ?");
        args.push(Box::new(status.to_string()));
    }
    if let Some(table) = table_number {
        sql.push_str(" AND table_number = ?");
        args.push(Box::new(table));
    }
    sql.push_str(" ORDER BY reserved_at");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params_from_iter(args.iter()), |row| {
            Ok(ReservationRecord {
                id: row.get(0)?,
                table_number: row.get(1)?,
                guest_name: row.get(2)?,
                party_size: row.get(3)?,
                reserved_at: row.get(4)?,
                notes: row.get(5)?,
                status: row.get(6)?,
                created_by: row.get(7)?,
                updated_by: row.get(8)?,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

#[tauri::command]
pub fn upsert_reservation(
    state: State<'_, DbState>,
    reservation: ReservationRecord,
) -> Result<ReservationRecord, String> {
    let conn = super::lock_conn(&state)?;
    upsert_reservation_conn(&conn, &reservation)
}

#[tauri::command]
pub fn list_reservations(
    state: State<'_, DbState>,
    status: Option<String>,
    table_number: Option<i64>,
) -> Result<Vec<ReservationRecord>, String> {
    let conn = super::lock_conn(&state)?;
    list_reservations_conn(&conn, status.as_deref(), table_number)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::outbox::pending_conn;
    use crate::db::test_conn;

    fn reservation(id: &str, status: &str) -> ReservationRecord {
        ReservationRecord {
            id: id.into(),
            table_number: 3,
            guest_name: "Marta".into(),
            party_size: 2,
            reserved_at: "2026-11-05T19:00:00.000Z".into(),
            notes: None,
            status: status.into(),
            created_by: Some("s1".into()),
            updated_by: Some("s1".into()),
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[test]
    fn upsert_preserves_created_at_and_coalesces() {
        let conn = test_conn();
        let first = upsert_reservation_conn(&conn, &reservation("res-1", "booked")).unwrap();
        let mut seated = reservation("res-1", "seated");
        seated.created_at = "2000-01-01T00:00:00.000Z".into();
        let second = upsert_reservation_conn(&conn, &seated).unwrap();
        assert_eq!(second.created_at, first.created_at);
        assert_eq!(second.status, "seated");
        assert_eq!(pending_conn(&conn, 10).unwrap().len(), 1);
    }

    #[test]
    fn list_filters() {
        let conn = test_conn();
        upsert_reservation_conn(&conn, &reservation("res-1", "booked")).unwrap();
        upsert_reservation_conn(&conn, &reservation("res-2", "cancelled")).unwrap();
        assert_eq!(list_reservations_conn(&conn, Some("booked"), None).unwrap().len(), 1);
        assert_eq!(list_reservations_conn(&conn, None, Some(3)).unwrap().len(), 2);
        assert_eq!(list_reservations_conn(&conn, None, Some(4)).unwrap().len(), 0);
    }

    #[test]
    fn rejects_invalid_input() {
        let conn = test_conn();
        let mut bad = reservation("res-1", "booked");
        bad.guest_name = "  ".into();
        assert!(upsert_reservation_conn(&conn, &bad).is_err());
        let mut bad = reservation("res-1", "booked");
        bad.table_number = 51;
        assert!(upsert_reservation_conn(&conn, &bad).is_err());
        let mut bad = reservation("res-1", "nope");
        bad.status = "nope".into();
        assert!(upsert_reservation_conn(&conn, &bad).is_err());
    }
}
