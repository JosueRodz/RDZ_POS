use rusqlite::Connection;

const V1_SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS kv (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS staff (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  pin_hash   TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'cashier',
  active     INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS catalog_items (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  name_es     TEXT,
  price_cents INTEGER NOT NULL,
  taxable     INTEGER NOT NULL DEFAULT 1,
  category_id TEXT,
  station     TEXT,
  status      TEXT NOT NULL DEFAULT 'active',
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS catalog_modifiers (
  id          TEXT PRIMARY KEY,
  item_id     TEXT NOT NULL REFERENCES catalog_items(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  name_es     TEXT,
  price_cents INTEGER NOT NULL DEFAULT 0,
  sort        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_catalog_modifiers_item ON catalog_modifiers(item_id);

CREATE TABLE IF NOT EXISTS sales (
  id              TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  company_id      TEXT NOT NULL,
  user_id         TEXT NOT NULL,
  staff_id        TEXT NOT NULL,
  terminal_id     TEXT NOT NULL,
  location_id     TEXT NOT NULL,
  subtotal_cents  INTEGER NOT NULL,
  tax_cents       INTEGER NOT NULL,
  tip_cents       INTEGER NOT NULL,
  total_cents     INTEGER NOT NULL,
  payment_type    TEXT NOT NULL,
  tab_id          TEXT,
  taxes_json      TEXT NOT NULL DEFAULT '[]',
  created_at      TEXT NOT NULL,
  synced          INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(created_at);

CREATE TABLE IF NOT EXISTS sale_items (
  id               TEXT PRIMARY KEY,
  sale_id          TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  catalog_item_id  TEXT NOT NULL,
  name             TEXT NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  quantity         INTEGER NOT NULL,
  taxable          INTEGER NOT NULL,
  modifiers_json   TEXT NOT NULL DEFAULT '[]',
  note             TEXT
);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);

CREATE TABLE IF NOT EXISTS tabs (
  id            TEXT PRIMARY KEY,
  label         TEXT NOT NULL,
  customer_name TEXT,
  status        TEXT NOT NULL DEFAULT 'open',
  lines_json    TEXT NOT NULL DEFAULT '[]',
  sale_id       TEXT,
  company_id    TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  staff_id      TEXT NOT NULL,
  terminal_id   TEXT NOT NULL,
  location_id   TEXT NOT NULL,
  opened_at     TEXT NOT NULL,
  closed_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_tabs_status ON tabs(status);

CREATE TABLE IF NOT EXISTS reversals (
  id           TEXT PRIMARY KEY,
  sale_id      TEXT,
  type         TEXT NOT NULL,
  reason       TEXT,
  amount_cents INTEGER NOT NULL,
  company_id   TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  staff_id     TEXT NOT NULL,
  terminal_id  TEXT NOT NULL,
  location_id  TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  synced       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_reversals_created ON reversals(created_at);

CREATE TABLE IF NOT EXISTS closeouts (
  id               TEXT PRIMARY KEY,
  business_date    TEXT NOT NULL,
  cash_count_cents INTEGER NOT NULL,
  totals_json      TEXT NOT NULL DEFAULT '{}',
  sales_count      INTEGER NOT NULL DEFAULT 0,
  reversals_count  INTEGER NOT NULL DEFAULT 0,
  company_id       TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  staff_id         TEXT NOT NULL,
  terminal_id      TEXT NOT NULL,
  location_id      TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  synced           INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS invoice_links (
  sale_id     TEXT PRIMARY KEY,
  invoice_id  TEXT NOT NULL,
  company_id  TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  terminal_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS outbox (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type     TEXT NOT NULL,
  entity_id       TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  payload         TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending',
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_retry_at   INTEGER,
  last_error      TEXT,
  created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_outbox_pending ON outbox(status, next_retry_at);
"#;

const MIGRATIONS: &[&str] = &[V1_SCHEMA];

pub fn run_migrations(conn: &Connection) -> Result<(), String> {
    let version: i64 = conn
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|e| e.to_string())?;
    for (i, sql) in MIGRATIONS.iter().enumerate() {
        let target = (i + 1) as i64;
        if version >= target {
            continue;
        }
        conn.execute_batch(sql).map_err(|e| e.to_string())?;
        conn.pragma_update(None, "user_version", target)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{open_in_memory, test_conn};

    #[test]
    fn migrations_create_all_tables() {
        let conn = test_conn();
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN (
                   'kv','staff','catalog_items','catalog_modifiers','sales','sale_items',
                   'tabs','reversals','closeouts','invoice_links','outbox')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 11);
        let version: i64 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(version, 1);
    }

    #[test]
    fn migrations_are_idempotent() {
        let conn = open_in_memory().unwrap();
        run_migrations(&conn).unwrap();
        run_migrations(&conn).unwrap();
    }
}
