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

const V2_SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS categories (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  name_es    TEXT,
  sort       INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory_items (
  id            TEXT PRIMARY KEY,
  sku           TEXT,
  name          TEXT NOT NULL,
  name_es       TEXT,
  category_id   TEXT,
  unit          TEXT NOT NULL DEFAULT 'pcs',
  quantity      REAL NOT NULL DEFAULT 0,
  min_threshold REAL NOT NULL DEFAULT 0,
  active        INTEGER NOT NULL DEFAULT 1,
  updated_at    INTEGER NOT NULL,
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inventory_category ON inventory_items(category_id);

CREATE TABLE IF NOT EXISTS stock_movements (
  id         TEXT PRIMARY KEY,
  item_id    TEXT NOT NULL REFERENCES inventory_items(id),
  kind       TEXT NOT NULL,
  quantity   REAL NOT NULL,
  unit       TEXT NOT NULL,
  reason     TEXT NOT NULL,
  note       TEXT,
  staff_id   TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stock_movements_item ON stock_movements(item_id, created_at);

CREATE TABLE IF NOT EXISTS reservations (
  id           TEXT PRIMARY KEY,
  table_number INTEGER NOT NULL,
  guest_name   TEXT NOT NULL,
  party_size   INTEGER NOT NULL,
  reserved_at  TEXT NOT NULL,
  notes        TEXT,
  status       TEXT NOT NULL DEFAULT 'booked',
  created_by   TEXT,
  updated_by   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reservations_table ON reservations(table_number, reserved_at);
CREATE INDEX IF NOT EXISTS idx_reservations_status ON reservations(status);

ALTER TABLE tabs ADD COLUMN table_number INTEGER;
ALTER TABLE tabs ADD COLUMN tab_type TEXT NOT NULL DEFAULT 'dine_in';
ALTER TABLE tabs ADD COLUMN guest_name TEXT;
ALTER TABLE tabs ADD COLUMN guest_count INTEGER;

UPDATE tabs
   SET table_number = CAST(TRIM(SUBSTR(label, 6)) AS INTEGER)
 WHERE table_number IS NULL
   AND label LIKE 'Table %'
   AND CAST(TRIM(SUBSTR(label, 6)) AS INTEGER) BETWEEN 1 AND 50;

UPDATE tabs
   SET guest_name = customer_name
 WHERE guest_name IS NULL
   AND customer_name IS NOT NULL;

UPDATE tabs SET tab_type = 'dine_in' WHERE tab_type IS NULL OR tab_type = '';
"#;

const V3_SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS print_jobs (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL,
  text          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending',
  attempts      INTEGER NOT NULL DEFAULT 0,
  next_retry_at INTEGER,
  last_error    TEXT,
  ref_id        TEXT,
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_print_jobs_pending ON print_jobs(status, next_retry_at);
"#;

const V4_SCHEMA: &str = r#"
ALTER TABLE inventory_items ADD COLUMN unit_cost_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_movements ADD COLUMN unit_cost_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_movements ADD COLUMN vendor TEXT;
ALTER TABLE stock_movements ADD COLUMN expense_category TEXT;
"#;

const V5_SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS inventory_counts (
  id                   TEXT PRIMARY KEY,
  period_start         TEXT NOT NULL,
  period_end           TEXT NOT NULL,
  opening_value_cents  INTEGER NOT NULL DEFAULT 0,
  purchases_value_cents INTEGER NOT NULL DEFAULT 0,
  waste_value_cents    INTEGER NOT NULL DEFAULT 0,
  closing_value_cents  INTEGER NOT NULL DEFAULT 0,
  cogs_cents           INTEGER NOT NULL DEFAULT 0,
  counted_json         TEXT NOT NULL DEFAULT '[]',
  staff_id             TEXT,
  expense_id           TEXT,
  created_at           INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inventory_counts_end ON inventory_counts(period_end);
"#;

const V6_SCHEMA: &str = r#"
ALTER TABLE catalog_items DROP COLUMN name_es;
ALTER TABLE catalog_modifiers DROP COLUMN name_es;
ALTER TABLE categories DROP COLUMN name_es;
ALTER TABLE inventory_items DROP COLUMN name_es;
"#;

const V7_SCHEMA: &str = r#"
ALTER TABLE inventory_items ADD COLUMN par_level REAL NOT NULL DEFAULT 0;
ALTER TABLE inventory_items ADD COLUMN purchase_unit TEXT;
ALTER TABLE inventory_items ADD COLUMN purchase_to_stock REAL;
ALTER TABLE inventory_items ADD COLUMN usage_unit TEXT;
ALTER TABLE inventory_items ADD COLUMN supplier TEXT;
CREATE TABLE IF NOT EXISTS catalog_stock_links (
  catalog_item_id TEXT PRIMARY KEY,
  stock_item_id TEXT NOT NULL REFERENCES inventory_items(id),
  qty           REAL NOT NULL DEFAULT 1,
  updated_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_catalog_stock_links_stock ON catalog_stock_links(stock_item_id);
"#;

const V8_SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS recipes (
  catalog_item_id TEXT PRIMARY KEY,
  lines_json      TEXT NOT NULL DEFAULT '[]',
  updated_at       INTEGER NOT NULL
);
ALTER TABLE catalog_items ADD COLUMN manual_86 INTEGER NOT NULL DEFAULT 0;
"#;

const V9_SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS pending_receivings (
  id                    TEXT PRIMARY KEY,
  company_id            TEXT NOT NULL,
  location_id           TEXT NOT NULL,
  supplier_name         TEXT NOT NULL,
  custom_vendor_id      TEXT,
  invoice_number        TEXT,
  invoice_date          TEXT,
  status                TEXT NOT NULL DEFAULT 'pending',
  lines_json            TEXT NOT NULL DEFAULT '[]',
  subtotal_cents        INTEGER NOT NULL DEFAULT 0,
  tax_cents             INTEGER NOT NULL DEFAULT 0,
  grand_total_cents     INTEGER NOT NULL DEFAULT 0,
  fingerprint           TEXT NOT NULL,
  submitted_by_key_id   TEXT,
  submitted_by_key_name TEXT,
  submitted_at          INTEGER NOT NULL,
  confirmed_by          TEXT,
  confirmed_at          INTEGER,
  expense_id            TEXT,
  movement_ids_json     TEXT NOT NULL DEFAULT '[]',
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pending_receivings_status ON pending_receivings(status, fingerprint);
CREATE INDEX IF NOT EXISTS idx_pending_receivings_company ON pending_receivings(company_id, location_id);
CREATE INDEX IF NOT EXISTS idx_pending_receivings_submitted ON pending_receivings(submitted_at);

ALTER TABLE inventory_items ADD COLUMN supplier_aliases_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE stock_movements ADD COLUMN expense_id TEXT;
ALTER TABLE stock_movements ADD COLUMN pending_receiving_id TEXT;
CREATE INDEX IF NOT EXISTS idx_stock_movements_expense ON stock_movements(expense_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_pending ON stock_movements(pending_receiving_id);
"#;

const V10_SCHEMA: &str = r#"
ALTER TABLE sales ADD COLUMN order_discount_json TEXT;
ALTER TABLE sale_items ADD COLUMN discount_json TEXT;
ALTER TABLE tabs ADD COLUMN order_discount_json TEXT;
"#;

const V11_SCHEMA: &str = r#"
ALTER TABLE reversals ADD COLUMN subtotal_cents INTEGER;
ALTER TABLE reversals ADD COLUMN tax_cents INTEGER;
ALTER TABLE reversals ADD COLUMN tip_cents INTEGER;
ALTER TABLE reversals ADD COLUMN note TEXT;
"#;

const V12_SCHEMA: &str = r#"
ALTER TABLE tabs ADD COLUMN merged_into_tab_id TEXT;
"#;

const MIGRATIONS: &[&str] = &[V1_SCHEMA, V2_SCHEMA, V3_SCHEMA, V4_SCHEMA, V5_SCHEMA, V6_SCHEMA, V7_SCHEMA, V8_SCHEMA, V9_SCHEMA, V10_SCHEMA, V11_SCHEMA, V12_SCHEMA];

pub fn run_migrations(conn: &Connection) -> Result<(), String> {
    let version: i64 = conn
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|e| e.to_string())?;
    if version as usize == MIGRATIONS.len() {
        let _ = conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;");
        return Ok(());
    }
    for (i, sql) in MIGRATIONS.iter().enumerate() {
        let target = (i + 1) as i64;
        if version >= target {
            continue;
        }
        conn.execute_batch(sql).map_err(|e| e.to_string())?;
        conn.pragma_update(None, "user_version", target)
            .map_err(|e| e.to_string())?;
    }
    if version == 0 {
        let _ = conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;");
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
                   'tabs','reversals','closeouts','invoice_links','outbox',
                   'categories','inventory_items','stock_movements','reservations',
                   'print_jobs','inventory_counts','catalog_stock_links','recipes',
                   'pending_receivings')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 20);
        let version: i64 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(version, 12);
    }

    #[test]
    fn v2_migration_preserves_and_upgrades_tabs() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(V1_SCHEMA).unwrap();
        conn.pragma_update(None, "user_version", 1).unwrap();
        conn.execute(
            "INSERT INTO tabs
               (id, label, customer_name, status, lines_json, company_id, user_id,
                staff_id, terminal_id, location_id, opened_at)
             VALUES ('tab-1','Table 7','Marta','open','[]','c','u','s','t','l','2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();

        run_migrations(&conn).unwrap();

        let (number, kind, guest): (i64, String, String) = conn
            .query_row(
                "SELECT table_number, tab_type, guest_name FROM tabs WHERE id = 'tab-1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(number, 7);
        assert_eq!(kind, "dine_in");
        assert_eq!(guest, "Marta");
    }

    #[test]
    fn migrations_are_idempotent() {
        let conn = open_in_memory().unwrap();
        run_migrations(&conn).unwrap();
        run_migrations(&conn).unwrap();
    }
}
