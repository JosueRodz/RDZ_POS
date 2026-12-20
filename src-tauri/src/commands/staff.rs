use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;
use sha2::{Digest, Sha256};
use tauri::State;

use crate::db::{now_ms, DbState};
use crate::models::{StaffRecord, StaffUpsert};

use super::outbox::requeue_conn;

/// Marker for staff synced from the posStaff roster without a local PIN yet.
/// verify_pin_hash() can never match it (empty hash segment).
pub const UNSET_PIN: &str = "unset$";

/// PIN hashing: salted SHA-256, stored as "salt$hash". Threat model is a
/// locally-stored low-entropy PIN on a locked-down register; the roster is
/// synced from posStaff, so hashes never leave the company scope.
pub fn hash_pin(pin: &str, salt: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(salt.as_bytes());
    hasher.update(pin.as_bytes());
    format!("{salt}${}", hex::encode(hasher.finalize()))
}

pub fn verify_pin_hash(pin: &str, stored: &str) -> bool {
    let Some((salt, hash)) = stored.split_once('$') else {
        return false;
    };
    let candidate = hash_pin(pin, salt);
    let Some(candidate_hash) = candidate.split_once('$').map(|(_, h)| h) else {
        return false;
    };
    // constant-time-ish comparison over fixed-length hex digests
    candidate_hash.len() == hash.len()
        && candidate_hash
            .bytes()
            .zip(hash.bytes())
            .fold(0u8, |acc, (a, b)| acc | (a ^ b))
            == 0
}

pub fn upsert_staff_conn(conn: &Connection, input: &StaffUpsert) -> Result<StaffRecord, String> {
    let id = match &input.id {
        Some(id) if !id.is_empty() => id.clone(),
        _ => uuid::Uuid::new_v4().to_string(),
    };

    let existing_hash: Option<String> = conn
        .query_row("SELECT pin_hash FROM staff WHERE id = ?1", params![id], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?;

    let pin_hash = match (&input.pin, &existing_hash) {
        (Some(pin), _) if pin.len() >= 4 => {
            let salt = uuid::Uuid::new_v4().to_string();
            hash_pin(pin, &salt)
        }
        (Some(_), _) => return Err("PIN must be at least 4 digits".into()),
        (None, Some(existing)) => existing.clone(),
        // roster sync creates staff before any local PIN exists
        (None, None) => UNSET_PIN.to_string(),
    };

    conn.execute(
        "INSERT INTO staff (id, name, pin_hash, role, active, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           pin_hash = excluded.pin_hash,
           role = excluded.role,
           active = excluded.active,
           updated_at = excluded.updated_at",
        params![id, input.name, pin_hash, input.role, input.active as i64, now_ms()],
    )
    .map_err(|e| e.to_string())?;

    Ok(StaffRecord {
        id,
        name: input.name.clone(),
        role: input.role.clone(),
        active: input.active,
        pin_set: pin_hash != UNSET_PIN,
    })
}

pub fn staff_payload(record: &StaffRecord) -> serde_json::Value {
    json!({
        "id": record.id,
        "name": record.name,
        "role": record.role,
        "active": record.active,
        "updatedAt": now_ms(),
    })
}

fn active_managers_excluding(conn: &Connection, id: &str) -> Result<i64, String> {
    conn.query_row(
        "SELECT COUNT(*) FROM staff WHERE role = 'manager' AND active = 1 AND id <> ?1",
        params![id],
        |r| r.get(0),
    )
    .map_err(|e| e.to_string())
}

/// Manager-driven save: updates the local row and enqueues the roster change.
/// Enforces that at least one active manager remains.
pub fn save_staff_conn(conn: &Connection, input: &StaffUpsert) -> Result<StaffRecord, String> {
    let target_id = input.id.clone().unwrap_or_default();
    if !target_id.is_empty() {
        let existing: Option<(String, bool)> = conn
            .query_row(
                "SELECT role, active FROM staff WHERE id = ?1",
                params![target_id],
                |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0)),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if let Some((role, active)) = existing {
            let was_active_manager = role == "manager" && active;
            let becomes_active_manager = input.role == "manager" && input.active;
            if was_active_manager
                && !becomes_active_manager
                && active_managers_excluding(conn, &target_id)? == 0
            {
                return Err("At least one active manager is required".into());
            }
        }
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let record = upsert_staff_conn(&tx, input)?;
    requeue_conn(&tx, "posStaff", &record.id, &staff_payload(&record))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(record)
}

/// First-login PIN setup. PINs stay local and never enter the outbox.
pub fn set_staff_pin_conn(conn: &Connection, staff_id: &str, pin: &str) -> Result<StaffRecord, String> {
    if pin.len() < 4 {
        return Err("PIN must be at least 4 digits".into());
    }
    if pin.len() > 8 {
        return Err("PIN must be at most 8 digits".into());
    }
    let salt = uuid::Uuid::new_v4().to_string();
    let pin_hash = hash_pin(pin, &salt);
    let changed = conn
        .execute(
            "UPDATE staff SET pin_hash = ?1, updated_at = ?2 WHERE id = ?3",
            params![pin_hash, now_ms(), staff_id],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err("Staff member not found".into());
    }
    conn.query_row(
        "SELECT id, name, role, active, pin_hash FROM staff WHERE id = ?1",
        params![staff_id],
        |row| {
            Ok(StaffRecord {
                id: row.get(0)?,
                name: row.get(1)?,
                role: row.get(2)?,
                active: row.get::<_, i64>(3)? != 0,
                pin_set: row.get::<_, String>(4)? != UNSET_PIN,
            })
        },
    )
    .map_err(|e| e.to_string())
}

/// Roster bootstrap: apply cloud staff locally without echoing to the outbox.
pub fn apply_staff_roster_conn(conn: &Connection, roster: &[StaffUpsert]) -> Result<usize, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    for member in roster {
        upsert_staff_conn(&tx, member)?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(roster.len())
}

pub fn list_staff_conn(conn: &Connection) -> Result<Vec<StaffRecord>, String> {
    let mut stmt = conn
        .prepare("SELECT id, name, role, active, pin_hash FROM staff ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(StaffRecord {
                id: row.get(0)?,
                name: row.get(1)?,
                role: row.get(2)?,
                active: row.get::<_, i64>(3)? != 0,
                pin_set: row.get::<_, String>(4)? != UNSET_PIN,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?)
}

pub fn verify_pin_conn(conn: &Connection, staff_id: &str, pin: &str) -> Result<bool, String> {
    let row: Option<(String, bool)> = conn
        .query_row(
            "SELECT pin_hash, active FROM staff WHERE id = ?1",
            params![staff_id],
            |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some((stored, active)) = row else {
        return Ok(false);
    };
    Ok(active && verify_pin_hash(pin, &stored))
}

#[tauri::command]
pub fn upsert_staff(state: State<'_, DbState>, staff: StaffUpsert) -> Result<StaffRecord, String> {
    let conn = super::lock_conn(&state)?;
    save_staff_conn(&conn, &staff)
}

#[tauri::command]
pub fn set_staff_pin(
    state: State<'_, DbState>,
    staff_id: String,
    pin: String,
) -> Result<StaffRecord, String> {
    let conn = super::lock_conn(&state)?;
    set_staff_pin_conn(&conn, &staff_id, &pin)
}

#[tauri::command]
pub fn apply_staff_roster(
    state: State<'_, DbState>,
    roster: Vec<StaffUpsert>,
) -> Result<usize, String> {
    let conn = super::lock_conn(&state)?;
    apply_staff_roster_conn(&conn, &roster)
}

/// Local-only staff deletion (no outbox tombstone by design): the row is
/// removed on this terminal. Past sales keep their staffId; name resolution
/// falls back gracefully. Guards: cannot delete yourself or the last active
/// manager.
pub fn delete_staff_conn(conn: &Connection, id: &str, current_staff_id: &str) -> Result<(), String> {
    if id.trim().is_empty() {
        return Err("Staff id is required".into());
    }
    if id == current_staff_id {
        return Err("You cannot delete your own staff record".into());
    }
    let existing: Option<(String, bool)> = conn
        .query_row(
            "SELECT role, active FROM staff WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some((role, active)) = existing else {
        return Err("Staff member not found".into());
    };
    if role == "manager" && active && active_managers_excluding(conn, id)? == 0 {
        return Err("At least one active manager is required".into());
    }
    conn.execute("DELETE FROM staff WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Remove the legacy seeded demo staff (dev-manager/dev-cashier) unconditionally.
/// Called on first real sign-in; guards in delete_staff_conn would otherwise
/// block removing the seeded manager when the real roster has no manager yet.
pub fn purge_dev_staff_conn(conn: &Connection) -> Result<usize, String> {
    conn.execute(
        "DELETE FROM staff WHERE id IN ('dev-manager', 'dev-cashier')",
        [],
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn purge_dev_staff(state: State<'_, DbState>) -> Result<usize, String> {
    let conn = super::lock_conn(&state)?;
    purge_dev_staff_conn(&conn)
}

#[tauri::command]
pub fn delete_staff(state: State<'_, DbState>, id: String, current_staff_id: String) -> Result<(), String> {
    let conn = super::lock_conn(&state)?;
    delete_staff_conn(&conn, &id, &current_staff_id)
}

#[tauri::command]
pub fn list_staff(state: State<'_, DbState>) -> Result<Vec<StaffRecord>, String> {
    let conn = super::lock_conn(&state)?;
    list_staff_conn(&conn)
}

#[tauri::command]
pub fn verify_pin(state: State<'_, DbState>, staff_id: String, pin: String) -> Result<bool, String> {
    let conn = super::lock_conn(&state)?;
    verify_pin_conn(&conn, &staff_id, &pin)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_conn;

    fn upsert(conn: &Connection, name: &str, pin: Option<&str>) -> StaffRecord {
        upsert_staff_conn(
            conn,
            &StaffUpsert {
                id: None,
                name: name.into(),
                pin: pin.map(|p| p.to_string()),
                role: "cashier".into(),
                active: true,
            },
        )
        .unwrap()
    }

    #[test]
    fn pin_verify_roundtrip() {
        let conn = test_conn();
        let staff = upsert(&conn, "Ana", Some("1234"));
        assert!(verify_pin_conn(&conn, &staff.id, "1234").unwrap());
        assert!(!verify_pin_conn(&conn, &staff.id, "9999").unwrap());
        assert!(!verify_pin_conn(&conn, "ghost", "1234").unwrap());
    }

    #[test]
    fn pin_update_keeps_identity() {
        let conn = test_conn();
        let staff = upsert(&conn, "Ana", Some("1234"));
        upsert_staff_conn(
            &conn,
            &StaffUpsert {
                id: Some(staff.id.clone()),
                name: "Ana".into(),
                pin: Some("4321".into()),
                role: "manager".into(),
                active: true,
            },
        )
        .unwrap();
        assert!(!verify_pin_conn(&conn, &staff.id, "1234").unwrap());
        assert!(verify_pin_conn(&conn, &staff.id, "4321").unwrap());
    }

    #[test]
    fn pin_rules_enforced() {
        let conn = test_conn();
        let short = upsert_staff_conn(
            &conn,
            &StaffUpsert {
                id: None,
                name: "Bob".into(),
                pin: Some("12".into()),
                role: "cashier".into(),
                active: true,
            },
        );
        assert!(short.is_err());
    }

    #[test]
    fn roster_sync_without_pin_creates_unset_staff() {
        let conn = test_conn();
        let staff = upsert_staff_conn(
            &conn,
            &StaffUpsert {
                id: Some("staff-remote-1".into()),
                name: "Bob".into(),
                pin: None,
                role: "cashier".into(),
                active: true,
            },
        )
        .unwrap();
        assert!(!staff.pin_set);
        assert!(!verify_pin_conn(&conn, "staff-remote-1", "1234").unwrap());

        // manager sets a local PIN later
        upsert_staff_conn(
            &conn,
            &StaffUpsert {
                id: Some("staff-remote-1".into()),
                name: "Bob".into(),
                pin: Some("4321".into()),
                role: "cashier".into(),
                active: true,
            },
        )
        .unwrap();
        assert!(verify_pin_conn(&conn, "staff-remote-1", "4321").unwrap());
        let listed = list_staff_conn(&conn).unwrap();
        assert!(listed[0].pin_set);
    }

    #[test]
    fn roster_upsert_preserves_local_pin() {
        let conn = test_conn();
        upsert_staff_conn(
            &conn,
            &StaffUpsert {
                id: Some("s1".into()),
                name: "Ana".into(),
                pin: Some("1234".into()),
                role: "cashier".into(),
                active: true,
            },
        )
        .unwrap();
        // roster re-sync without pin must not wipe the local PIN
        upsert_staff_conn(
            &conn,
            &StaffUpsert {
                id: Some("s1".into()),
                name: "Ana M.".into(),
                pin: None,
                role: "manager".into(),
                active: true,
            },
        )
        .unwrap();
        assert!(verify_pin_conn(&conn, "s1", "1234").unwrap());
        let listed = list_staff_conn(&conn).unwrap();
        assert_eq!(listed[0].name, "Ana M.");
        assert_eq!(listed[0].role, "manager");
    }

    #[test]
    fn inactive_staff_cannot_verify() {
        let conn = test_conn();
        let staff = upsert(&conn, "Ana", Some("1234"));
        conn.execute(
            "UPDATE staff SET active = 0 WHERE id = ?1",
            params![staff.id],
        )
        .unwrap();
        assert!(!verify_pin_conn(&conn, &staff.id, "1234").unwrap());
    }

    #[test]
    fn manager_save_enqueues_but_roster_does_not() {
        let conn = test_conn();
        save_staff_conn(
            &conn,
            &StaffUpsert {
                id: Some("s1".into()),
                name: "Ana".into(),
                pin: None,
                role: "manager".into(),
                active: true,
            },
        )
        .unwrap();
        assert_eq!(super::super::outbox::pending_conn(&conn, 10).unwrap().len(), 1);

        conn.execute("DELETE FROM outbox", []).unwrap();
        apply_staff_roster_conn(
            &conn,
            &[StaffUpsert {
                id: Some("s2".into()),
                name: "Beto".into(),
                pin: None,
                role: "cashier".into(),
                active: true,
            }],
        )
        .unwrap();
        assert!(super::super::outbox::pending_conn(&conn, 10).unwrap().is_empty());
    }

    #[test]
    fn last_active_manager_cannot_be_demoted_or_deactivated() {
        let conn = test_conn();
        save_staff_conn(
            &conn,
            &StaffUpsert {
                id: Some("m1".into()),
                name: "Ana".into(),
                pin: None,
                role: "manager".into(),
                active: true,
            },
        )
        .unwrap();

        let demote = save_staff_conn(
            &conn,
            &StaffUpsert {
                id: Some("m1".into()),
                name: "Ana".into(),
                pin: None,
                role: "cashier".into(),
                active: true,
            },
        );
        assert!(demote.is_err());

        let deactivate = save_staff_conn(
            &conn,
            &StaffUpsert {
                id: Some("m1".into()),
                name: "Ana".into(),
                pin: None,
                role: "manager".into(),
                active: false,
            },
        );
        assert!(deactivate.is_err());
    }

    #[test]
    fn set_pin_is_local_only() {
        let conn = test_conn();
        let staff = upsert(&conn, "Ana", None);
        assert!(!staff.pin_set);
        conn.execute("DELETE FROM outbox", []).unwrap();
        let updated = set_staff_pin_conn(&conn, &staff.id, "4321").unwrap();
        assert!(updated.pin_set);
        assert!(verify_pin_conn(&conn, &staff.id, "4321").unwrap());
        assert!(super::super::outbox::pending_conn(&conn, 10).unwrap().is_empty());
    }

    #[test]
    fn delete_staff_guards_self_and_last_manager() {
        let conn = test_conn();
        let mgr = save_staff_conn(
            &conn,
            &StaffUpsert { id: Some("m1".into()), name: "Ana".into(), pin: Some("1234".into()), role: "manager".into(), active: true },
        )
        .unwrap();
        let cash = upsert(&conn, "Beto", Some("2345"));
        // cannot delete self
        assert!(delete_staff_conn(&conn, &mgr.id, &mgr.id).is_err());
        // cannot delete last active manager
        assert!(delete_staff_conn(&conn, &mgr.id, &cash.id).is_err());
        // delete cashier works and is local-only (no outbox)
        conn.execute("DELETE FROM outbox", []).unwrap();
        delete_staff_conn(&conn, &cash.id, &mgr.id).unwrap();
        assert!(!list_staff_conn(&conn).unwrap().iter().any(|s| s.id == cash.id));
        assert!(super::super::outbox::pending_conn(&conn, 10).unwrap().is_empty());
        // unknown id errors
        assert!(delete_staff_conn(&conn, "nope", &mgr.id).is_err());
    }

    #[test]
    fn list_never_exposes_hashes() {
        let conn = test_conn();
        upsert(&conn, "Ana", Some("1234"));
        let json = serde_json::to_string(&list_staff_conn(&conn).unwrap()).unwrap();
        assert!(!json.contains('$'));
        assert!(!json.contains("pinHash"));
    }
}
