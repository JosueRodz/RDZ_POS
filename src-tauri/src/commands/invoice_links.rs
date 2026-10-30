use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;
use tauri::State;

use crate::db::DbState;
use crate::models::InvoiceLink;

use super::outbox::enqueue_conn;

pub fn link_payload(link: &InvoiceLink) -> serde_json::Value {
    json!({
        "saleId": link.sale_id,
        "invoiceId": link.invoice_id,
        "companyId": link.company_id,
        "userId": link.user_id,
        "terminalId": link.terminal_id,
        "locationId": link.location_id,
        "createdAt": link.created_at,
    })
}

/// Exactly-once invoicing guard: one invoice per sale (integration doc §4).
/// Returns Err if the sale is already linked to a different invoice.
pub fn put_invoice_link_conn(conn: &Connection, link: &InvoiceLink) -> Result<(), String> {
    let existing: Option<String> = conn
        .query_row(
            "SELECT invoice_id FROM invoice_links WHERE sale_id = ?1",
            params![link.sale_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match existing {
        Some(invoice_id) if invoice_id != link.invoice_id => {
            return Err(format!(
                "sale {} is already invoiced as {}",
                link.sale_id, invoice_id
            ))
        }
        Some(_) => return Ok(()), // same link re-submitted: idempotent no-op
        None => {}
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO invoice_links
           (sale_id, invoice_id, company_id, user_id, terminal_id, location_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            link.sale_id,
            link.invoice_id,
            link.company_id,
            link.user_id,
            link.terminal_id,
            link.location_id,
            link.created_at,
        ],
    )
    .map_err(|e| e.to_string())?;
    // doc id is the saleId, so a stable idempotency key is safe here
    tx.execute(
        "DELETE FROM outbox WHERE entity_type = 'posInvoiceLinks' AND entity_id = ?1 AND status = 'pending'",
        params![link.sale_id],
    )
    .map_err(|e| e.to_string())?;
    enqueue_conn(&tx, "posInvoiceLinks", &link.sale_id, &link.sale_id, &link_payload(link))?;
    tx.commit().map_err(|e| e.to_string())
}

pub fn get_invoice_link_conn(conn: &Connection, sale_id: &str) -> Result<Option<InvoiceLink>, String> {
    conn.query_row(
        "SELECT sale_id, invoice_id, company_id, user_id, terminal_id, location_id, created_at
         FROM invoice_links WHERE sale_id = ?1",
        params![sale_id],
        |row| {
            Ok(InvoiceLink {
                sale_id: row.get(0)?,
                invoice_id: row.get(1)?,
                company_id: row.get(2)?,
                user_id: row.get(3)?,
                terminal_id: row.get(4)?,
                location_id: row.get(5)?,
                created_at: row.get(6)?,
            })
        },
    )
    .optional()
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn put_invoice_link(state: State<'_, DbState>, link: InvoiceLink) -> Result<InvoiceLink, String> {
    let conn = super::lock_conn(&state)?;
    put_invoice_link_conn(&conn, &link)?;
    Ok(link)
}

#[tauri::command]
pub fn get_invoice_link(
    state: State<'_, DbState>,
    sale_id: String,
) -> Result<Option<InvoiceLink>, String> {
    let conn = super::lock_conn(&state)?;
    get_invoice_link_conn(&conn, &sale_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::outbox::pending_conn;
    use crate::db::test_conn;

    fn test_link(sale_id: &str, invoice_id: &str) -> InvoiceLink {
        InvoiceLink {
            sale_id: sale_id.into(),
            invoice_id: invoice_id.into(),
            company_id: "comp-1".into(),
            user_id: "user-1".into(),
            terminal_id: "term-1".into(),
            location_id: "loc-1".into(),
            created_at: "2026-10-30T21:00:00.000Z".into(),
        }
    }

    #[test]
    fn link_roundtrip_and_outbox() {
        let conn = test_conn();
        put_invoice_link_conn(&conn, &test_link("sale-1", "INV20261030-1234")).unwrap();
        let loaded = get_invoice_link_conn(&conn, "sale-1").unwrap().unwrap();
        assert_eq!(loaded.invoice_id, "INV20261030-1234");
        let entries = pending_conn(&conn, 10).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].entity_type, "posInvoiceLinks");
    }

    #[test]
    fn same_link_resubmit_is_noop() {
        let conn = test_conn();
        put_invoice_link_conn(&conn, &test_link("sale-1", "INV1")).unwrap();
        put_invoice_link_conn(&conn, &test_link("sale-1", "INV1")).unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM outbox", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn double_invoicing_a_sale_is_rejected() {
        let conn = test_conn();
        put_invoice_link_conn(&conn, &test_link("sale-1", "INV1")).unwrap();
        let err = put_invoice_link_conn(&conn, &test_link("sale-1", "INV2")).unwrap_err();
        assert!(err.contains("already invoiced"));
        let loaded = get_invoice_link_conn(&conn, "sale-1").unwrap().unwrap();
        assert_eq!(loaded.invoice_id, "INV1");
    }
}
