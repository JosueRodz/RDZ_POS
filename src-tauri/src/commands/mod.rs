pub mod catalog;
pub mod closeouts;
pub mod invoice_links;
pub mod kv;
pub mod outbox;
pub mod reversals;
pub mod sales;
pub mod staff;
pub mod tabs;

use std::sync::MutexGuard;

use rusqlite::Connection;

use crate::db::DbState;

pub fn lock_conn(state: &DbState) -> Result<MutexGuard<'_, Connection>, String> {
    state.0.lock().map_err(|e| e.to_string())
}
