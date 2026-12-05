mod commands;
mod security;
mod settings;
mod state;

use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::get_app_state,
            commands::pick_and_open_vault,
            commands::close_vault,
            commands::list_vault_tree,
            commands::read_note,
            commands::write_note,
            commands::create_note,
            commands::create_folder,
            commands::rename_entry,
            commands::delete_entry,
            commands::read_vault_settings,
            commands::write_vault_settings,
            commands::read_app_settings,
            commands::write_app_settings,
            commands::set_window_zoom,
            commands::read_keybindings,
            commands::write_keybindings,
            commands::read_vault_theme,
            commands::write_vault_theme,
            commands::read_vault_layout,
            commands::write_vault_layout,
            commands::list_css_snippets,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
