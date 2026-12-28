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
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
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
            commands::tabs::get_tab,
            commands::tabs::void_tab,
            commands::tabs::cancel_tab,
            commands::tabs::move_tab_line,
            commands::tabs::merge_tabs,
            commands::closeouts::create_closeout,
            commands::closeouts::list_closeouts,
            commands::closeouts::close_day,
            commands::closeouts::server_now_ms,
            commands::files::save_text_file,
            commands::files::read_text_file,
            commands::catalog::upsert_catalog_item,
            commands::catalog::set_catalog_status,
            commands::catalog::set_manual_86,
            commands::catalog::list_catalog,
            commands::staff::upsert_staff,
            commands::staff::set_staff_pin,
            commands::staff::apply_staff_roster,
            commands::staff::list_staff,
            commands::staff::delete_staff,
            commands::staff::purge_dev_staff,
            commands::staff::verify_pin,
            commands::devdata::wipe_dev_data,
            commands::devdata::wipe_business_data,
            commands::devdata::has_dev_data,
            commands::invoice_links::put_invoice_link,
            commands::invoice_links::get_invoice_link,
            commands::invoice_links::list_invoiced_sale_ids,
            commands::invoice_links::invoice_sale,
            commands::invoice_links::next_invoice_sequence,
            commands::outbox::outbox_pending,
            commands::outbox::outbox_mark_synced,
            commands::outbox::outbox_mark_failed,
            commands::outbox::outbox_summary,
            commands::outbox::outbox_requeue_failed,
            commands::categories::upsert_category,
            commands::categories::list_categories,
            commands::categories::delete_category,
            commands::inventory::upsert_inventory_item,
            commands::inventory::list_inventory,
            commands::inventory::adjust_stock,
            commands::inventory::list_stock_movements,
            commands::inventory::inventory_valuation,
            commands::inventory::create_inventory_count,
            commands::inventory::list_inventory_counts,
            commands::inventory::list_catalog_stock_links,
            commands::inventory::set_catalog_stock_link,
            commands::recipes::get_recipe,
            commands::recipes::list_recipes,
            commands::recipes::set_recipe,
            commands::inventory::post_count_expenses,
            commands::reservations::upsert_reservation,
            commands::reservations::list_reservations,
            commands::settings::save_settings,
            commands::settings::save_company_profile,
            commands::settings::cache_company_profile,
            commands::snapshot::export_snapshot,
            commands::snapshot::import_snapshot,
            commands::printing::enqueue_print_job,
            commands::printing::list_print_jobs,
            commands::printing::print_claim_next,
            commands::printing::reprint_print_job,
            commands::printing::cancel_print_job,
            commands::printing::get_printer_config,
            commands::printing::save_printer_config,
            commands::printing::save_receipt_logo,
            commands::printing::remove_receipt_logo,
            commands::printing::get_receipt_logo,
            commands::pending_receivings::list_pending_receivings,
            commands::pending_receivings::get_pending_receiving,
            commands::pending_receivings::upsert_pending_receiving,
            commands::pending_receivings::confirm_pending_receiving,
            commands::pending_receivings::reject_pending_receiving,
            commands::pending_receivings::reverse_pending_receiving,
            commands::pending_receivings::check_duplicate_receiving,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
