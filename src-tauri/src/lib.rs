mod commands;
mod db;
mod models;
mod printing;

use db::DbState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let conn = db::open_db(&dir.join("rdzpos.sqlite3"))
                .map_err(|e| -> Box<dyn std::error::Error> { e.into() })?;
            app.manage(DbState(std::sync::Mutex::new(conn)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::kv::kv_get,
            commands::kv::kv_set,
            commands::kv::kv_delete,
            commands::sales::create_sale,
            commands::sales::get_sale,
            commands::sales::list_sales,
            commands::reversals::create_reversal,
            commands::reversals::list_reversals,
            commands::tabs::upsert_tab,
            commands::tabs::list_tabs,
            commands::closeouts::create_closeout,
            commands::closeouts::list_closeouts,
            commands::closeouts::server_now_ms,
            commands::catalog::upsert_catalog_item,
            commands::catalog::set_catalog_status,
            commands::catalog::list_catalog,
            commands::staff::upsert_staff,
            commands::staff::list_staff,
            commands::staff::verify_pin,
            commands::invoice_links::put_invoice_link,
            commands::invoice_links::get_invoice_link,
            commands::outbox::outbox_pending,
            commands::outbox::outbox_mark_synced,
            commands::outbox::outbox_mark_failed,
            commands::outbox::outbox_summary,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
