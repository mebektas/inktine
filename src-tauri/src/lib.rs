mod commands;
mod inksync;
mod security;
mod settings;
mod spotlight;
mod state;
mod vault_index;
mod watcher;

use state::{
    AppState, OsDragStatePayload, OsFileDropPayload, MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH,
};
use tauri::{DragDropEvent, Emitter, LogicalSize, Manager, Size, WindowEvent};

fn restore_main_window_state(app: &tauri::App) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Ok(saved) = settings::load_app_settings(app.handle()) else {
        return;
    };

    if let (Some(mut width), Some(mut height)) = (saved.window_width, saved.window_height) {
        if let Ok(Some(monitor)) = window.current_monitor() {
            let scale = monitor.scale_factor();
            let factor = if scale.is_finite() && scale > 0.0 {
                scale
            } else {
                1.0
            };
            let mon_w = (f64::from(monitor.size().width) / factor).floor() as u32;
            let mon_h = (f64::from(monitor.size().height) / factor).floor() as u32;
            if mon_w >= MIN_WINDOW_WIDTH {
                width = width.min(mon_w);
            }
            if mon_h >= MIN_WINDOW_HEIGHT {
                height = height.min(mon_h);
            }
        }
        let app_state = app.state::<AppState>();
        app_state.record_normal_window_size(width, height);
        let _ = window.set_size(Size::Logical(LogicalSize::new(
            f64::from(width),
            f64::from(height),
        )));
    } else if let Some((w, h)) = commands::logical_window_size(&window) {
        let app_state = app.state::<AppState>();
        app_state.record_normal_window_size(w, h);
    }

    if saved.window_maximized {
        let _ = window.maximize();
    }
}

#[cfg(target_os = "linux")]
fn configure_linux_prgname() {
    // Must run before GTK/Tao initializes so Wayland xdg_toplevel `app_id`
    // consistently resolves to `inktine` (matching `inktine.desktop`) across dev, AppImage, and .deb.
    gtk::glib::set_prgname(Some("inktine"));
    gtk::glib::set_application_name("inktine");
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    configure_linux_prgname();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .setup(|app| {
            #[cfg(target_os = "linux")]
            gtk::Window::set_default_icon_name("inktine");
            restore_main_window_state(app);
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::Resized(_) => {
                if let Some(webview) = window.app_handle().get_webview_window(window.label())
                    && !webview.is_maximized().unwrap_or(false)
                    && !webview.is_minimized().unwrap_or(false)
                    && let Some((w, h)) = commands::logical_window_size(&webview)
                {
                    let app_state = window.app_handle().state::<AppState>();
                    app_state.record_normal_window_size(w, h);
                }
            }
            WindowEvent::Destroyed => {
                let app_state = window.app_handle().state::<AppState>();
                app_state.stop_watcher();
            }
            WindowEvent::DragDrop(drag_event) => match drag_event {
                DragDropEvent::Enter { position, .. } | DragDropEvent::Over { position } => {
                    let _ = window.emit(
                        "inktine://os-drag-state",
                        OsDragStatePayload {
                            active: true,
                            x: position.x,
                            y: position.y,
                        },
                    );
                }
                DragDropEvent::Leave => {
                    let _ = window.emit(
                        "inktine://os-drag-state",
                        OsDragStatePayload {
                            active: false,
                            x: 0.0,
                            y: 0.0,
                        },
                    );
                }
                DragDropEvent::Drop { paths, position } => {
                    let _ = window.emit(
                        "inktine://os-drag-state",
                        OsDragStatePayload {
                            active: false,
                            x: position.x,
                            y: position.y,
                        },
                    );
                    if !paths.is_empty() {
                        let app_state = window.app_handle().state::<AppState>();
                        let drop_id = app_state.register_os_drop(paths.clone());
                        let _ = window.emit(
                            "inktine://os-file-drop",
                            OsFileDropPayload {
                                drop_id,
                                x: position.x,
                                y: position.y,
                                file_count: paths.len(),
                            },
                        );
                    }
                }
                _ => {}
            },
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_app_state,
            commands::create_and_open_vault,
            commands::pick_and_open_vault,
            commands::open_recent_vault,
            commands::remove_recent_vault,
            commands::close_vault,
            commands::list_vault_tree,
            commands::read_note,
            commands::write_note,
            commands::recreate_note,
            commands::save_attachment,
            commands::consume_dropped_attachments,
            commands::import_clipboard_files,
            commands::read_binary_file,
            commands::open_attachments_folder,
            commands::scan_unused_attachments,
            commands::trash_unused_attachments,
            commands::create_note,
            commands::create_folder,
            commands::rename_entry,
            commands::move_entry,
            commands::trash_entry,
            commands::restore_trashed_entry,
            commands::delete_entry_permanently,
            commands::duplicate_note,
            commands::merge_notes,
            commands::reveal_in_file_manager,
            commands::get_entry_absolute_path,
            commands::open_external_url,
            commands::check_for_updates,
            commands::read_vault_settings,
            commands::write_vault_settings,
            commands::read_app_settings,
            commands::write_app_settings,
            commands::set_window_zoom,
            commands::save_window_state,
            commands::read_vault_theme,
            commands::write_vault_theme,
            commands::read_vault_layout,
            commands::write_vault_layout,
            commands::load_bookmarks,
            commands::save_bookmarks,
            commands::list_css_snippets,
            commands::list_system_fonts,
            commands::scan_vault_spotlight_index,
            commands::scan_spotlight_file_tags,
            commands::search_vault,
            commands::get_note_backlinks,
            commands::get_vault_tags,
            commands::get_wikilink_candidates,
            commands::get_vault_graph,
            commands::rewrite_wikilinks_for_move,
            commands::get_inksync_status,
            commands::setup_and_sync_inksync,
            commands::sync_now_inksync,
            commands::update_inksync_preferences,
            commands::forget_inksync_passphrase,
            commands::disconnect_inksync,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
