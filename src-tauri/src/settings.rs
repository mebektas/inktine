use serde::de::DeserializeOwned;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::security::{
    atomic_write_file, read_bounded_utf8, resolve_vault_meta_file, sha256_hex, MAX_SETTINGS_BYTES,
    VAULT_META_DIR,
};
use crate::state::{
    sanitize_keybindings, AppSettings, KeybindingsMap, VaultBookmarks, VaultLayout, VaultSettings,
    VaultTheme,
};
use crate::watcher::SelfWriteRegistry;

const APP_SETTINGS_FILE: &str = "settings.json";
const KEYBINDINGS_FILE: &str = "keybindings.json";
const VAULT_SETTINGS_FILE: &str = "settings.json";
const VAULT_THEME_FILE: &str = "theme.json";
const VAULT_LAYOUT_FILE: &str = "layout.json";
const VAULT_BOOKMARKS_FILE: &str = "bookmarks.json";

fn app_config_file(app: &AppHandle, file_name: &str) -> Result<PathBuf, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {e}"))?;
    Ok(config_dir.join(file_name))
}

/// Read a JSON file from the app config dir. Missing, symlinked or malformed files
/// fall back to defaults so a broken config never blocks startup.
fn read_config_json<T: DeserializeOwned + Default>(path: &Path) -> Result<T, String> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_file() {
                return Ok(T::default());
            }
            let raw = read_bounded_utf8(path, MAX_SETTINGS_BYTES)?;
            Ok(serde_json::from_str::<T>(&raw).unwrap_or_default())
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(err) => Err(format!("Failed to inspect config file: {err}")),
    }
}

fn write_config_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create app config directory: {e}"))?;
    }
    let json = serde_json::to_vec_pretty(value)
        .map_err(|e| format!("Failed to serialize config: {e}"))?;
    atomic_write_file(path, &json)
}

/// Read `.inktine/<file>` as untrusted data. Missing files yield defaults; malformed JSON
/// either falls back to defaults or returns an error depending on `fallback_on_malformed`.
fn read_vault_json<T: DeserializeOwned + Default>(
    vault_root: &Path,
    file_name: &str,
    fallback_on_malformed: bool,
) -> Result<T, String> {
    let path = resolve_vault_meta_file(vault_root, file_name)?;
    match fs::symlink_metadata(&path) {
        Ok(_) => {
            let raw = read_bounded_utf8(&path, MAX_SETTINGS_BYTES)?;
            if fallback_on_malformed {
                Ok(serde_json::from_str::<T>(&raw).unwrap_or_default())
            } else {
                serde_json::from_str::<T>(&raw).map_err(|e| format!("Invalid {file_name}: {e}"))
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(err) => Err(format!("Failed to inspect {file_name}: {err}")),
    }
}

fn write_vault_json<T: Serialize>(
    vault_root: &Path,
    file_name: &str,
    value: &T,
    self_writes: Option<&SelfWriteRegistry>,
) -> Result<(), String> {
    let meta_dir = vault_root.join(VAULT_META_DIR);
    match fs::symlink_metadata(&meta_dir) {
        Ok(_) => {}
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            fs::create_dir(&meta_dir)
                .map_err(|e| format!("Failed to create .inktine directory: {e}"))?;
        }
        Err(err) => return Err(format!("Failed to inspect .inktine directory: {err}")),
    }
    // Re-validates `.inktine` (no symlink, inside vault) before writing.
    let path = resolve_vault_meta_file(vault_root, file_name)?;
    let json = serde_json::to_vec_pretty(value)
        .map_err(|e| format!("Failed to serialize {file_name}: {e}"))?;
    if let Some(registry) = self_writes {
        registry.record(path.clone(), sha256_hex(&json));
    }
    atomic_write_file(&path, &json)
}

pub fn load_app_settings_from(path: &Path) -> Result<AppSettings, String> {
    Ok(read_config_json::<AppSettings>(path)?.sanitized())
}

pub fn save_app_settings_to(path: &Path, settings: &AppSettings) -> Result<AppSettings, String> {
    let sanitized = settings.clone().sanitized();
    write_config_json(path, &sanitized)?;
    Ok(sanitized)
}

pub fn load_app_settings(app: &AppHandle) -> Result<AppSettings, String> {
    let mut settings = load_app_settings_from(&app_config_file(app, APP_SETTINGS_FILE)?)?;
    // Backward-compatible migration: if `settings.json` has no keybindings yet,
    // inherit any legacy overrides from `keybindings.json`.
    if settings.keybindings.is_empty()
        && let Ok(legacy) = load_keybindings(app)
        && !legacy.is_empty()
    {
        settings.keybindings = legacy;
    }
    Ok(settings)
}

pub fn save_app_settings(app: &AppHandle, settings: &AppSettings) -> Result<AppSettings, String> {
    save_app_settings_to(&app_config_file(app, APP_SETTINGS_FILE)?, settings)
}

pub fn load_keybindings_from(path: &Path) -> Result<KeybindingsMap, String> {
    Ok(sanitize_keybindings(read_config_json::<KeybindingsMap>(path)?))
}

#[cfg(test)]
pub fn save_keybindings_to(path: &Path, bindings: &KeybindingsMap) -> Result<KeybindingsMap, String> {
    let sanitized = sanitize_keybindings(bindings.clone());
    write_config_json(path, &sanitized)?;
    Ok(sanitized)
}

pub fn load_keybindings(app: &AppHandle) -> Result<KeybindingsMap, String> {
    load_keybindings_from(&app_config_file(app, KEYBINDINGS_FILE)?)
}

pub fn load_vault_settings(vault_root: &Path) -> Result<VaultSettings, String> {
    Ok(read_vault_json::<VaultSettings>(vault_root, VAULT_SETTINGS_FILE, false)?.sanitized())
}

pub fn save_vault_settings(vault_root: &Path, settings: &VaultSettings) -> Result<VaultSettings, String> {
    let sanitized = settings.clone().sanitized();
    write_vault_json(vault_root, VAULT_SETTINGS_FILE, &sanitized, None)?;
    Ok(sanitized)
}

pub fn load_vault_theme(vault_root: &Path) -> Result<VaultTheme, String> {
    Ok(read_vault_json::<VaultTheme>(vault_root, VAULT_THEME_FILE, false)?.sanitized())
}

pub fn save_vault_theme(vault_root: &Path, theme: &VaultTheme) -> Result<VaultTheme, String> {
    let sanitized = theme.clone().sanitized();
    write_vault_json(vault_root, VAULT_THEME_FILE, &sanitized, None)?;
    Ok(sanitized)
}

/// Load `.inktine/layout.json`. Missing or malformed JSON safely falls back to the default layout,
/// while symlinked `.inktine` or `layout.json` entries are still rejected.
pub fn load_vault_layout(vault_root: &Path) -> Result<VaultLayout, String> {
    Ok(read_vault_json::<VaultLayout>(vault_root, VAULT_LAYOUT_FILE, true)?.sanitized())
}

pub fn save_vault_layout(vault_root: &Path, layout: &VaultLayout) -> Result<VaultLayout, String> {
    let sanitized = layout.clone().sanitized();
    write_vault_json(vault_root, VAULT_LAYOUT_FILE, &sanitized, None)?;
    Ok(sanitized)
}

/// Load `.inktine/bookmarks.json`, pruning any stale paths no longer present on disk.
/// Missing or malformed JSON safely falls back to an empty list; symlinked `.inktine` or
/// `bookmarks.json` files are rejected.
pub fn load_vault_bookmarks(vault_root: &Path) -> Result<VaultBookmarks, String> {
    let mut bookmarks =
        read_vault_json::<VaultBookmarks>(vault_root, VAULT_BOOKMARKS_FILE, true)?.sanitized();
    bookmarks.prune_missing_on_disk(vault_root);
    Ok(bookmarks)
}

pub fn save_vault_bookmarks(
    vault_root: &Path,
    bookmarks: &VaultBookmarks,
    self_writes: Option<&SelfWriteRegistry>,
) -> Result<VaultBookmarks, String> {
    let sanitized = bookmarks.clone().sanitized();
    write_vault_json(vault_root, VAULT_BOOKMARKS_FILE, &sanitized, self_writes)?;
    Ok(sanitized)
}

fn mutate_vault_bookmarks(
    vault_root: &Path,
    self_writes: Option<&SelfWriteRegistry>,
    mutate: impl FnOnce(&mut VaultBookmarks) -> bool,
) -> Result<bool, String> {
    let path = resolve_vault_meta_file(vault_root, VAULT_BOOKMARKS_FILE)?;
    if matches!(
        fs::symlink_metadata(&path),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound
    ) {
        return Ok(false);
    }
    let raw = read_bounded_utf8(&path, MAX_SETTINGS_BYTES)?;
    let mut bookmarks = serde_json::from_str::<VaultBookmarks>(&raw)
        .unwrap_or_default()
        .sanitized();
    if !mutate(&mut bookmarks) {
        return Ok(false);
    }
    save_vault_bookmarks(vault_root, &bookmarks, self_writes)?;
    Ok(true)
}

pub fn remap_vault_bookmarks(
    vault_root: &Path,
    from_path: &str,
    to_path: &str,
    self_writes: Option<&SelfWriteRegistry>,
) -> Result<bool, String> {
    mutate_vault_bookmarks(vault_root, self_writes, |bookmarks| {
        bookmarks.remap_path(from_path, to_path)
    })
}

pub fn prune_vault_bookmarks(
    vault_root: &Path,
    deleted_path: &str,
    self_writes: Option<&SelfWriteRegistry>,
) -> Result<bool, String> {
    mutate_vault_bookmarks(vault_root, self_writes, |bookmarks| {
        bookmarks.prune_deleted_prefix(deleted_path)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::{ThemeMode, MAX_EDITOR_FONT_SIZE};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("inktine-settings-test-{label}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::canonicalize(dir).unwrap()
    }

    #[test]
    fn vault_theme_round_trips_and_sanitizes() {
        let root = make_temp_dir("theme");
        assert_eq!(load_vault_theme(&root).unwrap(), VaultTheme::default());

        let theme = VaultTheme {
            mode: ThemeMode::System,
            use_custom_accent: true,
            accent_color: String::from("#FF6B35"),
            editor_font_size: 100,
            enabled_snippets: vec![String::from("wide.css"), String::from("wide.css")],
            ..VaultTheme::default()
        };
        let saved = save_vault_theme(&root, &theme).unwrap();
        assert_eq!(saved.accent_color, "#ff6b35");
        assert_eq!(saved.editor_font_size, MAX_EDITOR_FONT_SIZE);
        assert_eq!(saved.enabled_snippets, vec!["wide.css"]);

        let loaded = load_vault_theme(&root).unwrap();
        assert_eq!(loaded, saved);
        assert!(root.join(VAULT_META_DIR).join(VAULT_THEME_FILE).is_file());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn vault_theme_file_is_sanitized_on_load() {
        use crate::state::DEFAULT_ACCENT_COLOR;
        let root = make_temp_dir("theme-untrusted");
        fs::create_dir_all(root.join(VAULT_META_DIR)).unwrap();
        fs::write(
            root.join(VAULT_META_DIR).join(VAULT_THEME_FILE),
            r#"{ "accentColor": "javascript:alert(1)", "enabledSnippets": ["../../etc/passwd", "ok.css"] }"#,
        )
        .unwrap();
        let loaded = load_vault_theme(&root).unwrap();
        assert_eq!(loaded.accent_color, DEFAULT_ACCENT_COLOR);
        assert_eq!(loaded.enabled_snippets, vec!["ok.css"]);

        fs::write(root.join(VAULT_META_DIR).join(VAULT_THEME_FILE), "{ not json").unwrap();
        assert!(load_vault_theme(&root).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn vault_theme_refuses_symlinked_meta_dir() {
        let root = make_temp_dir("theme-symlink");
        let outside = make_temp_dir("theme-outside");
        std::os::unix::fs::symlink(&outside, root.join(VAULT_META_DIR)).unwrap();

        assert!(save_vault_theme(&root, &VaultTheme::default()).is_err());
        assert!(load_vault_theme(&root).is_err());
        assert!(!outside.join(VAULT_THEME_FILE).exists());

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn keybindings_round_trip_with_sanitization() {
        let dir = make_temp_dir("keybindings");
        let path = dir.join("config").join(KEYBINDINGS_FILE);
        assert!(load_keybindings_from(&path).unwrap().is_empty());

        let mut bindings = KeybindingsMap::new();
        bindings.insert(String::from("view.toggleSidebar"), String::from("Mod+Shift+KeyE"));
        bindings.insert(String::from("file.save"), String::from("Mod+KeyS"));
        bindings.insert(String::from("broken"), String::new());

        let saved = save_keybindings_to(&path, &bindings).unwrap();
        assert_eq!(saved.len(), 2);

        let raw = fs::read_to_string(&path).unwrap();
        assert!(raw.find("file.save").unwrap() < raw.find("view.toggleSidebar").unwrap());
        assert_eq!(load_keybindings_from(&path).unwrap(), saved);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn app_settings_round_trip_and_malformed_fallback() {
        let dir = make_temp_dir("app-settings");
        let path = dir.join(APP_SETTINGS_FILE);

        let settings = AppSettings {
            last_vault_path: Some(String::from("/vault")),
            zoom_level: 1.257,
            right_panel_open: true,
            ..AppSettings::default()
        };
        let saved = save_app_settings_to(&path, &settings).unwrap();
        assert_eq!(saved.zoom_level, 1.26);
        assert_eq!(load_app_settings_from(&path).unwrap(), saved);

        fs::write(&path, "garbage").unwrap();
        assert_eq!(load_app_settings_from(&path).unwrap(), AppSettings::default());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn vault_layout_round_trips_and_recovers_from_malformed_json() {
        use crate::state::{PersistedLayoutNode, PersistedPaneTab, SplitDirection};

        let root = make_temp_dir("layout");
        assert_eq!(load_vault_layout(&root).unwrap(), VaultLayout::default());

        let layout = VaultLayout {
            version: 1,
            focused_pane_id: String::from("pane-2"),
            root: PersistedLayoutNode::Split {
                id: String::from("split-1"),
                direction: SplitDirection::Horizontal,
                sizes: vec![1.0, 2.0],
                children: vec![
                    PersistedLayoutNode::Leaf {
                        id: String::from("pane-1"),
                        tabs: vec![PersistedPaneTab {
                            id: String::from("t1"),
                            view_type: String::from("markdown"),
                            resource_id: String::from("a.md"),
                            title: String::from("a.md"),
                            pinned: true,
                        }],
                        active_tab_id: Some(String::from("t1")),
                    },
                    PersistedLayoutNode::Leaf {
                        id: String::from("pane-2"),
                        tabs: vec![PersistedPaneTab {
                            id: String::from("t2"),
                            view_type: String::from("markdown"),
                            resource_id: String::from("b.md"),
                            title: String::from("b.md"),
                            pinned: false,
                        }],
                        active_tab_id: Some(String::from("t2")),
                    },
                ],
            },
        };

        let saved = save_vault_layout(&root, &layout).unwrap();
        let loaded = load_vault_layout(&root).unwrap();
        assert_eq!(loaded, saved);
        assert!(root.join(VAULT_META_DIR).join(VAULT_LAYOUT_FILE).is_file());

        fs::write(root.join(VAULT_META_DIR).join(VAULT_LAYOUT_FILE), "{ broken").unwrap();
        assert_eq!(load_vault_layout(&root).unwrap(), VaultLayout::default());

        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn vault_layout_refuses_symlinked_meta_dir() {
        let root = make_temp_dir("layout-symlink");
        let outside = make_temp_dir("layout-outside");
        std::os::unix::fs::symlink(&outside, root.join(VAULT_META_DIR)).unwrap();

        assert!(save_vault_layout(&root, &VaultLayout::default()).is_err());
        assert!(load_vault_layout(&root).is_err());
        assert!(!outside.join(VAULT_LAYOUT_FILE).exists());

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn vault_bookmarks_round_trip_prune_missing_and_sync_moves() {
        use crate::state::BookmarkItem;

        let root = make_temp_dir("bookmarks");
        fs::create_dir_all(root.join("docs")).unwrap();
        fs::write(root.join("docs/a.md"), "a").unwrap();
        fs::write(root.join("keep.md"), "k").unwrap();

        let saved = save_vault_bookmarks(
            &root,
            &VaultBookmarks {
                version: 2,
                items: vec![
                    BookmarkItem::Group {
                        id: String::from("grp-work"),
                        title: String::from("Work"),
                        items: vec![
                            BookmarkItem::File {
                                relative_path: String::from("docs/a.md"),
                                title: Some(String::from("Spec")),
                            },
                            BookmarkItem::File {
                                relative_path: String::from("missing.md"),
                                title: None,
                            },
                        ],
                    },
                    BookmarkItem::Folder {
                        relative_path: String::from("docs"),
                        title: None,
                    },
                    BookmarkItem::File {
                        relative_path: String::from("keep.md"),
                        title: None,
                    },
                ],
            },
            None,
        )
        .unwrap();
        assert_eq!(saved.items.len(), 3);

        // `load_vault_bookmarks` prunes entries missing on disk while preserving groups.
        let loaded = load_vault_bookmarks(&root).unwrap();
        assert_eq!(loaded.items.len(), 3);
        match &loaded.items[0] {
            BookmarkItem::Group { id, title, items } => {
                assert_eq!(id, "grp-work");
                assert_eq!(title, "Work");
                assert_eq!(items.len(), 1);
                assert_eq!(
                    items[0],
                    BookmarkItem::File {
                        relative_path: String::from("docs/a.md"),
                        title: Some(String::from("Spec")),
                    }
                );
            }
            other => panic!("expected group, got {other:?}"),
        }

        // Remap folder prefix recursively inside groups and at root.
        fs::rename(root.join("docs"), root.join("archive")).unwrap();
        assert!(remap_vault_bookmarks(&root, "docs", "archive", None).unwrap());
        let remapped = load_vault_bookmarks(&root).unwrap();
        match &remapped.items[0] {
            BookmarkItem::Group { items, .. } => {
                assert_eq!(
                    items[0],
                    BookmarkItem::File {
                        relative_path: String::from("archive/a.md"),
                        title: Some(String::from("Spec")),
                    }
                );
            }
            other => panic!("expected group, got {other:?}"),
        }
        assert_eq!(
            remapped.items[1],
            BookmarkItem::Folder {
                relative_path: String::from("archive"),
                title: None,
            }
        );

        // Prune deleted folder recursively; empty user group must stay intact.
        fs::remove_dir_all(root.join("archive")).unwrap();
        assert!(prune_vault_bookmarks(&root, "archive", None).unwrap());
        let pruned = load_vault_bookmarks(&root).unwrap();
        assert_eq!(pruned.items.len(), 2);
        match &pruned.items[0] {
            BookmarkItem::Group { id, items, .. } => {
                assert_eq!(id, "grp-work");
                assert!(items.is_empty());
            }
            other => panic!("expected empty group preserved, got {other:?}"),
        }
        assert_eq!(
            pruned.items[1],
            BookmarkItem::File {
                relative_path: String::from("keep.md"),
                title: None,
            }
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn vault_bookmarks_loads_v1_flat_format_and_caps_depth() {
        use crate::state::BookmarkItem;

        let root = make_temp_dir("bookmarks-v1");
        fs::create_dir_all(root.join(VAULT_META_DIR)).unwrap();
        fs::create_dir_all(root.join("docs")).unwrap();
        fs::write(root.join("docs/hello.md"), "hi").unwrap();

        let v1_json = r#"{
            "version": 1,
            "items": [
                { "relativePath": "docs/hello.md", "kind": "file" },
                { "relativePath": "docs", "kind": "folder" }
            ]
        }"#;
        fs::write(root.join(VAULT_META_DIR).join(VAULT_BOOKMARKS_FILE), v1_json).unwrap();

        let loaded = load_vault_bookmarks(&root).unwrap();
        assert_eq!(loaded.version, 2);
        assert_eq!(loaded.items.len(), 2);
        assert_eq!(
            loaded.items[0],
            BookmarkItem::File {
                relative_path: String::from("docs/hello.md"),
                title: None,
            }
        );
        assert_eq!(
            loaded.items[1],
            BookmarkItem::Folder {
                relative_path: String::from("docs"),
                title: None,
            }
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn vault_bookmarks_refuses_symlinked_meta_dir() {
        let root = make_temp_dir("bookmarks-symlink");
        let outside = make_temp_dir("bookmarks-outside");
        std::os::unix::fs::symlink(&outside, root.join(VAULT_META_DIR)).unwrap();

        assert!(save_vault_bookmarks(&root, &VaultBookmarks::default(), None).is_err());
        assert!(load_vault_bookmarks(&root).is_err());
        assert!(!outside.join(VAULT_BOOKMARKS_FILE).exists());

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn vault_theme_supports_new_dark_and_light_surfaces_and_legacy_fallback() {
        use crate::state::{DarkSurface, LightSurface, ThemeMode};

        let root = make_temp_dir("theme-surfaces");
        fs::create_dir_all(root.join(VAULT_META_DIR)).unwrap();

        // Legacy theme.json without lightSurface defaults cleanly to Paper.
        let legacy = r##"{"mode":"dark","darkSurface":"nord","useCustomAccent":false,"accentColor":"#3b82f6","editorFontSize":15,"enabledSnippets":[]}"##;
        fs::write(root.join(VAULT_META_DIR).join(VAULT_THEME_FILE), legacy).unwrap();
        let loaded_legacy = load_vault_theme(&root).unwrap();
        assert_eq!(loaded_legacy.dark_surface, DarkSurface::Nord);
        assert_eq!(loaded_legacy.light_surface, LightSurface::Paper);

        // Round-trip new dark & light surfaces.
        for dark_surface in [DarkSurface::Nord, DarkSurface::Gruvbox, DarkSurface::Forest] {
            let theme = VaultTheme {
                mode: ThemeMode::System,
                dark_surface,
                light_surface: LightSurface::Sepia,
                ..VaultTheme::default()
            };
            let saved = save_vault_theme(&root, &theme).unwrap();
            let loaded = load_vault_theme(&root).unwrap();
            assert_eq!(loaded, saved);
            assert_eq!(loaded.dark_surface, dark_surface);
            assert_eq!(loaded.light_surface, LightSurface::Sepia);
        }

        let _ = fs::remove_dir_all(&root);
    }
}
