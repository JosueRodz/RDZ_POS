use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use tauri::State;

use crate::db::DbState;
use crate::models::{InvoiceLink, SaleRecord};

use crate::commands::sales::{get_sale_conn, line_payload};
use crate::commands::kv::{kv_get_conn, kv_set_conn};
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
    insert_invoice_link_conn(&tx, link)?;
    tx.commit().map_err(|e| e.to_string())
}

/// Insert + enqueue one invoice link inside the caller's transaction so the
/// daily close stays atomic with the invoice and closeout writes.
pub fn insert_invoice_link_conn(conn: &Connection, link: &InvoiceLink) -> Result<(), String> {
    conn.execute(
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
    // doc id is the saleId; keep the idempotency key globally unique in the outbox
    conn.execute(
        "DELETE FROM outbox WHERE entity_type = 'posInvoiceLinks' AND entity_id = ?1 AND status = 'pending'",
        params![link.sale_id],
    )
    .map_err(|e| e.to_string())?;
    let link_key = format!("posInvoiceLinks:{}", link.sale_id);
    enqueue_conn(conn, "posInvoiceLinks", &link.sale_id, link_key.as_str(), &link_payload(link))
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

pub fn invoice_date_key(created_at: &str) -> String {
    let digits = created_at.chars().filter(|c| c.is_ascii_digit()).collect::<String>();
    if digits.len() >= 8 {
        digits[..8].to_string()
    } else {
        "00000000".to_string()
    }
}

pub fn next_invoice_seq_conn(conn: &Connection, date_key: &str) -> Result<i64, String> {
    let kv_key = format!("invoice_sequence:{}", date_key);
    let current = kv_get_conn(conn, kv_key.as_str())?;
    let current_value = match current {
        None => 0,
        Some(value) => value.trim().parse::<i64>().map_err(|_| format!("invalid invoice sequence {}", date_key))?,
    };
    let next = current_value + 1;
    let next_value = next.to_string();
    kv_set_conn(conn, kv_key.as_str(), next_value.as_str())?;
    Ok(next)
}

pub fn cents_to_decimal(cents: i64) -> f64 {
    cents as f64 / 100.0
}

pub fn invoice_firestore_payload(
    sale: &SaleRecord,
    invoice_id: &str,
    created_at: &str,
) -> Value {
    let tax_cents: i64 = sale.taxes.iter().map(|tax| tax.amount_cents).sum();
    let tax_rate = if sale.subtotal_cents != 0 {
        tax_cents as f64 / sale.subtotal_cents as f64 * 100.0
    } else {
        0.0
    };
    json!({
        "id": invoice_id,
        "companyId": sale.company_id,
        "userId": sale.user_id,
        "staffId": sale.staff_id,
        "terminalId": sale.terminal_id,
        "locationId": sale.location_id,
        "status": "paid",
        "paymentType": sale.payment_type,
        "tabId": sale.tab_id,
        "saleId": sale.id,
        "saleIds": [sale.id],
        "subtotal": cents_to_decimal(sale.subtotal_cents),
        "taxAmount": cents_to_decimal(tax_cents),
        "taxRate": tax_rate,
        "taxes": sale.taxes.iter().map(|tax| json!({
            "name": tax.name,
            "percentage": tax.percentage,
            "amount": cents_to_decimal(tax.amount_cents),
        })).collect::<Vec<_>>(),
        "tip": cents_to_decimal(sale.tip_cents),
        "total": cents_to_decimal(sale.total_cents),
        "lines": sale.items.iter().map(|item| line_payload(item)).collect::<Vec<_>>(),
        "createdAt": created_at,
        "updatedAt": created_at,
        "paidAt": created_at,
    })
}

pub fn create_invoice_for_sale_conn(
    conn: &Connection,
    sale_id: &str,
    created_at: &str,
) -> Result<InvoiceLink, String> {
    let existing: Option<InvoiceLink> = get_invoice_link_conn(conn, sale_id)?;
    if existing.is_some() {
        return Ok(existing.unwrap());
    }

    let sale = get_sale_conn(conn, sale_id)?.ok_or(format!("sale {} not found", sale_id))?;
    let date_key = invoice_date_key(sale.created_at.as_str());
    let seq = next_invoice_seq_conn(conn, date_key.as_str())?;
    let invoice_id = format!("INV{}-{:04}", date_key, seq);

    let invoice_payload = invoice_firestore_payload(&sale, invoice_id.as_str(), created_at);
    let link = InvoiceLink {
        sale_id: sale.id.clone(),
        invoice_id: invoice_id.clone(),
        company_id: sale.company_id.clone(),
        user_id: sale.user_id.clone(),
        terminal_id: sale.terminal_id.clone(),
        location_id: sale.location_id.clone(),
        created_at: created_at.into(),
    };

    let link_payload_value = link_payload(&link);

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
    tx.execute(
        "DELETE FROM outbox WHERE entity_type = 'posInvoiceLinks' AND entity_id = ?1 AND status = 'pending'",
        params![link.sale_id],
    )
    .map_err(|e| e.to_string())?;
    enqueue_conn(
        &tx,
        "invoices",
        invoice_id.as_str(),
        invoice_id.as_str(),
        &invoice_payload,
    )?;
    let link_key = format!("posInvoiceLinks:{}", link.sale_id);
    enqueue_conn(
        &tx,
        "posInvoiceLinks",
        link.sale_id.as_str(),
        link_key.as_str(),
        &link_payload_value,
    )?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(link)
}

#[tauri::command]
pub fn invoice_sale(
    state: State<'_, DbState>,
    sale_id: String,
    created_at: String,
) -> Result<InvoiceLink, String> {
    let conn = super::lock_conn(&state)?;
    create_invoice_for_sale_conn(&conn, sale_id.as_str(), created_at.as_str())
}

#[tauri::command]
pub fn next_invoice_sequence(
    state: State<'_, DbState>,
    created_at: String,
) -> Result<i64, String> {
    let conn = super::lock_conn(&state)?;
    let date_key = invoice_date_key(created_at.as_str());
    next_invoice_seq_conn(&conn, date_key.as_str())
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

/// All sale ids already linked to an invoice (local ledger). Used by the close
/// flow to compute the still-unlinked subset for a supplemental invoice.
#[tauri::command]
pub fn list_invoiced_sale_ids(state: State<'_, DbState>) -> Result<Vec<String>, String> {
    let conn = super::lock_conn(&state)?;
    let mut stmt = conn
        .prepare("SELECT sale_id FROM invoice_links")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::outbox::pending_conn;
    use crate::db::test_conn;
    use crate::commands::sales::create_sale_conn;
    use crate::models::{CartLine, TaxLine};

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

    #[test]
    fn invoice_sequence_increments_per_day() {
        let conn = test_conn();
        assert_eq!(next_invoice_seq_conn(&conn, "20261030").unwrap(), 1);
        assert_eq!(next_invoice_seq_conn(&conn, "20261030").unwrap(), 2);
    }

    fn test_sale(id: &str) -> SaleRecord {
        SaleRecord {
            id: id.into(),
            company_id: "comp-1".into(),
            user_id: "user-1".into(),
            staff_id: "staff-1".into(),
            terminal_id: "term-1".into(),
            location_id: "loc-1".into(),
            items: vec![CartLine {
                id: "line-1".into(),
                catalog_item_id: "item-1".into(),
                name: "Burger".into(),
                unit_price_cents: 1000,
                quantity: 2,
                taxable: true,
                modifiers: vec![],
                note: None, fired: false,
            }],
            subtotal_cents: 2300,
            taxes: vec![TaxLine { name: "IVU Estatal".into(), percentage: 10.5, amount_cents: 242 }],
            tip_cents: 300,
            total_cents: 2865,
            payment_type: "cash".into(),
            tab_id: None,
            created_at: "2026-10-30T12:00:00.000Z".into(),
        }
    }

    #[test]
    fn invoice_for_sale_creates_document_and_link_once() {
        let conn = test_conn();
        create_sale_conn(&conn, &test_sale("sale-1")).unwrap();

        let first = create_invoice_for_sale_conn(&conn, "sale-1", "2026-10-30T21:00:00.000Z").unwrap();
        assert_eq!(first.invoice_id, "INV20261030-0001");
        assert_eq!(first.sale_id, "sale-1");

        let second = create_invoice_for_sale_conn(&conn, "sale-1", "2026-10-30T22:00:00.000Z").unwrap();
        assert_eq!(second.invoice_id, first.invoice_id);

        let entries = pending_conn(&conn, 20).unwrap();
        let invoice_count = entries.iter().filter(|entry| entry.entity_type == "invoices").count();
        let link_count = entries.iter().filter(|entry| entry.entity_type == "posInvoiceLinks").count();
        assert_eq!(invoice_count, 1);
        assert_eq!(link_count, 1);
    }

    #[test]
    fn invoice_sale_requires_existing_sale() {
        let conn = test_conn();
        let err = create_invoice_for_sale_conn(&conn, "missing-sale", "2026-10-30T21:00:00.000Z").unwrap_err();
        assert!(err.contains("not found"));
    }
}
