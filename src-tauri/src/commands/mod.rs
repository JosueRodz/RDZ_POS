pub mod catalog;
pub mod devdata;
pub mod categories;
pub mod closeouts;
pub mod files;
pub mod inventory;
pub mod invoice_links;
pub mod kv;
pub mod outbox;
pub mod pending_receivings;
pub mod printing;
pub mod recipes;
pub mod reservations;
pub mod reversals;
pub mod settings;
pub mod sales;
pub mod snapshot;
pub mod staff;
pub mod tabs;

use std::sync::MutexGuard;

use rusqlite::Connection;

use crate::db::DbState;

pub fn lock_conn(state: &DbState) -> Result<MutexGuard<'_, Connection>, String> {
    state.0.lock().map_err(|e| e.to_string())
}
