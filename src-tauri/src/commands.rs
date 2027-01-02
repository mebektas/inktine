use std::cmp::Reverse;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::inksync::{
    self, InksyncPreferencesPatch, InksyncRunResult, InksyncSetupRequest, InksyncStatus,
};
use crate::security::{
    atomic_write_file, file_modified_ms, metadata_modified_ms, parse_safe_relative_components,
    read_bounded_bytes, read_bounded_utf8, read_vault_css_snippets, resolve_existing_path,
    resolve_new_path, sha256_hex, strip_windows_verbatim_prefix, ATTACHMENTS_DIR,
    MAX_ATTACHMENT_BYTES, MAX_NOTE_BYTES, MAX_TREE_DEPTH, VAULT_META_DIR,
};
use crate::settings::{
    load_app_settings, load_vault_bookmarks, load_vault_layout, load_vault_settings,
    load_vault_theme, prune_vault_bookmarks, remap_vault_bookmarks, save_app_settings,
    save_vault_bookmarks, save_vault_layout, save_vault_settings, save_vault_theme,
};
use crate::spotlight::{
    scan_spotlight_file_tags_in_vault, scan_vault_spotlight_index_in_vault, VaultSpotlightIndex,
};
use crate::state::{
    recent_vault_id, sanitize_font_family, sanitize_zoom, AppSettings, AppState,
    ConsumeDroppedAttachmentsResult, CssSnippet, NodeKind, NoteFileContent, SortOrder,
    TrashUnusedAttachmentsResult, TrashedEntryInfo, TreeNode, UnusedAttachmentInfo,
    UnusedAttachmentsReport, UpdateCheckResult, VaultBookmarks, VaultInfo, VaultLayout,
    VaultSettings, VaultTheme, WriteNoteResult,
};
use crate::vault_index::{
    NoteBacklinksResponse, TagCountEntry, VaultGraphData, VaultSearchQuery, VaultSearchResponse,
    WikilinkCandidate, WikilinkRewriteResult,
};
use crate::watcher::{is_excluded_folder_segment, SelfWriteRegistry, VaultWatcherHandle};

fn vault_name_from_path(path: &Path) -> String {
    path.file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| String::from("Vault"))
}

fn require_vault_root(state: &State<'_, AppState>) -> Result<PathBuf, String> {
    let guard = state.lock_vault_root()?;
    guard
        .clone()
        .ok_or_else(|| String::from("No vault is currently open"))
}

fn canonicalize_vault_dir(path: &Path) -> Result<PathBuf, String> {
    let meta = fs::metadata(path).map_err(|e| format!("Invalid vault directory: {e}"))?;
    if !meta.is_dir() {
        return Err(String::from("Selected vault path is not a directory"));
    }
    fs::canonicalize(path).map_err(|e| format!("Failed to resolve vault directory: {e}"))
}

fn start_vault_watcher(app: &AppHandle, state: &AppState, vault_root: &Path) {
    state.stop_watcher();
    let settings = load_vault_settings(vault_root).unwrap_or_default();
    let handle = VaultWatcherHandle::start(
        app.clone(),
        vault_root.to_path_buf(),
        settings,
        Arc::clone(&state.self_writes),
        Arc::clone(&state.vault_index),
    )
    .ok();
    state.set_watcher(handle);
}

fn format_rel_path(segments: &[String]) -> String {
    segments.join("/")
}

static RENAME_TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

fn update_last_vault_path_with<L, S>(
    load: L,
    save: S,
    path: Option<String>,
) -> Result<(), String>
where
    L: FnOnce() -> Result<AppSettings, String>,
    S: FnOnce(&AppSettings) -> Result<AppSettings, String>,
{
    let mut settings = load()?;
    if let Some(ref opened) = path {
        settings.record_recent_vault(opened.clone());
    }
    settings.last_vault_path = path;
    save(&settings).map(|_| ())
}

fn merge_app_settings_with<L, S>(
    load: L,
    save: S,
    settings: AppSettings,
) -> Result<AppSettings, String>
where
    L: FnOnce() -> Result<AppSettings, String>,
    S: FnOnce(&AppSettings) -> Result<AppSettings, String>,
{
    let current = load()?;
    let next = AppSettings {
        last_vault_path: current.last_vault_path,
        recent_vault_paths: current.recent_vault_paths,
        recent_vaults: Vec::new(),
        window_width: current.window_width,
        window_height: current.window_height,
        window_maximized: current.window_maximized,
        ..settings
    };
    Ok(save(&next)?.for_frontend())
}

fn persist_window_state_with<L, S>(
    load: L,
    save: S,
    normal_size: Option<(u32, u32)>,
    maximized: Option<bool>,
) -> Result<(), String>
where
    L: FnOnce() -> Result<AppSettings, String>,
    S: FnOnce(&AppSettings) -> Result<AppSettings, String>,
{
    let mut settings = load()?;
    if let Some((w, h)) = normal_size {
        settings.window_width = Some(w);
        settings.window_height = Some(h);
    }
    if let Some(is_max) = maximized {
        settings.window_maximized = is_max;
    }
    save(&settings).map(|_| ())
}

pub fn logical_window_size(window: &WebviewWindow) -> Option<(u32, u32)> {
    let size = window.inner_size().ok()?;
    if size.width == 0 || size.height == 0 {
        return None;
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    let factor = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    let logical_w = (f64::from(size.width) / factor).round().max(1.0) as u32;
    let logical_h = (f64::from(size.height) / factor).round().max(1.0) as u32;
    Some((logical_w, logical_h))
}

/// Update only `last_vault_path`, preserving every other global setting on disk.
/// Propagates real I/O errors from `load_app_settings` so existing settings are never wiped.
fn persist_last_vault_path(
    app: &AppHandle,
    state: &State<'_, AppState>,
    path: Option<String>,
) -> Result<(), String> {
    let _io = state.lock_settings_io()?;
    update_last_vault_path_with(
        || load_app_settings(app),
        |next| save_app_settings(app, next),
        path,
    )
}

fn node_kind_rank(kind: NodeKind) -> u8 {
    match kind {
        NodeKind::Folder => 0,
        NodeKind::File => 1,
    }
}

fn sort_tree_nodes(nodes: &mut [TreeNode], sort_order: SortOrder) {
    match sort_order {
        SortOrder::NameAsc => nodes.sort_by_cached_key(|n| {
            (node_kind_rank(n.kind), n.name.to_lowercase(), n.name.clone())
        }),
        SortOrder::NameDesc => nodes.sort_by_cached_key(|n| {
            (
                node_kind_rank(n.kind),
                Reverse(n.name.to_lowercase()),
                Reverse(n.name.clone()),
            )
        }),
        SortOrder::ModifiedDesc => nodes.sort_by_cached_key(|n| {
            (
                node_kind_rank(n.kind),
                Reverse(n.modified_ms.unwrap_or(0)),
                n.name.to_lowercase(),
                n.name.clone(),
            )
        }),
        SortOrder::ModifiedAsc => nodes.sort_by_cached_key(|n| {
            (
                node_kind_rank(n.kind),
                n.modified_ms.unwrap_or(0),
                n.name.to_lowercase(),
                n.name.clone(),
            )
        }),
    }
}

fn collect_tree(
    dir: &Path,
    prefix_segments: &[String],
    depth: usize,
    sort_order: SortOrder,
    show_hidden_files: bool,
    show_attachments_folder: bool,
    excluded_folders: &[String],
) -> Result<Vec<TreeNode>, String> {
    if depth >= MAX_TREE_DEPTH {
        return Ok(Vec::new());
    }

    let entries = fs::read_dir(dir).map_err(|e| format!("Failed to read directory: {e}"))?;
    let mut nodes = Vec::new();

    for entry_res in entries {
        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => continue,
        };

        let file_type = match entry.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };

        // Never traverse or expose symlinks
        if file_type.is_symlink() {
            continue;
        }

        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            continue;
        };

        // Always hide internal `.inktine` at vault root and atomic temp files at any depth.
        if (depth == 0 && name.eq_ignore_ascii_case(VAULT_META_DIR))
            || name.starts_with(".inktine-tmp-")
        {
            continue;
        }

        if !show_hidden_files && name.starts_with('.') {
            continue;
        }

        if depth == 0
            && !show_attachments_folder
            && file_type.is_dir()
            && name.eq_ignore_ascii_case(ATTACHMENTS_DIR)
        {
            continue;
        }

        let mut segments = prefix_segments.to_vec();
        segments.push(name.to_owned());
        let relative_path = format_rel_path(&segments);
        let modified_ms = entry.metadata().ok().and_then(|m| metadata_modified_ms(&m));

        if file_type.is_dir() {
            if is_excluded_folder_segment(name, &relative_path, excluded_folders) {
                continue;
            }
            // A single unreadable subdirectory should not fail the entire vault tree.
            let children = collect_tree(
                &entry.path(),
                &segments,
                depth + 1,
                sort_order,
                show_hidden_files,
                show_attachments_folder,
                excluded_folders,
            )
            .unwrap_or_default();
            nodes.push(TreeNode {
                name: name.to_owned(),
                relative_path,
                kind: NodeKind::Folder,
                modified_ms,
                children: Some(children),
            });
        } else if file_type.is_file() {
            nodes.push(TreeNode {
                name: name.to_owned(),
                relative_path,
                kind: NodeKind::File,
                modified_ms,
                children: None,
            });
        }
    }

    sort_tree_nodes(&mut nodes, sort_order);
    Ok(nodes)
}

/// Recursively walks `dir` verifying depth bounds and absence of symlinks.
/// When `delete` is false, acts as a read-only pre-scan preventing partial deletions.
fn walk_dir_for_removal(dir: &Path, depth: usize, delete: bool) -> Result<(), String> {
    if depth >= MAX_TREE_DEPTH {
        return Err(String::from("Directory nesting exceeds maximum allowed depth"));
    }

    let meta = fs::symlink_metadata(dir)
        .map_err(|e| format!("Failed to inspect directory: {e}"))?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err(String::from("Refusing to delete non-directory or symbolic link"));
    }

    let entries = fs::read_dir(dir).map_err(|e| format!("Failed to read directory: {e}"))?;
    for entry_res in entries {
        let entry = entry_res.map_err(|e| format!("Failed to read directory entry: {e}"))?;
        let path = entry.path();
        let entry_meta = fs::symlink_metadata(&path)
            .map_err(|e| format!("Failed to inspect entry metadata: {e}"))?;

        if entry_meta.file_type().is_symlink() {
            return Err(String::from("Refusing to delete directory containing symbolic links"));
        }

        if entry_meta.is_dir() {
            walk_dir_for_removal(&path, depth + 1, delete)?;
        } else if entry_meta.is_file() {
            if delete {
                fs::remove_file(&path).map_err(|e| format!("Failed to delete file: {e}"))?;
            }
        } else {
            return Err(String::from("Refusing to delete directory containing unsupported entries"));
        }
    }

    if delete {
        fs::remove_dir(dir).map_err(|e| format!("Failed to remove directory: {e}"))?;
    }

    Ok(())
}

fn validate_dir_for_removal(dir: &Path, depth: usize) -> Result<(), String> {
    walk_dir_for_removal(dir, depth, false)
}

fn remove_dir_safe(dir: &Path, depth: usize) -> Result<(), String> {
    walk_dir_for_removal(dir, depth, false)?;
    walk_dir_for_removal(dir, depth, true)
}

fn activate_vault(
    app: &AppHandle,
    state: &AppState,
    canonical: PathBuf,
) -> Result<VaultInfo, String> {
    let info = VaultInfo {
        name: vault_name_from_path(&canonical),
    };
    state.self_writes.clear();
    if let Ok(mut idx) = state.vault_index.lock() {
        idx.clear();
    }
    start_vault_watcher(app, state, &canonical);
    let mut guard = state.lock_vault_root()?;
    *guard = Some(canonical);
    Ok(info)
}

fn deactivate_vault(state: &AppState) -> Result<(), String> {
    state.stop_watcher();
    state.self_writes.clear();
    if let Ok(mut idx) = state.vault_index.lock() {
        idx.clear();
    }
    let mut guard = state.lock_vault_root()?;
    *guard = None;
    Ok(())
}

#[tauri::command]
pub fn get_app_state(app: AppHandle, state: State<'_, AppState>) -> Result<Option<VaultInfo>, String> {
    let settings = load_app_settings(&app).unwrap_or_default();
    let Some(last_path) = settings.last_vault_path else {
        deactivate_vault(&state)?;
        return Ok(None);
    };

    let Ok(canonical) = canonicalize_vault_dir(Path::new(&last_path)) else {
        deactivate_vault(&state)?;
        return Ok(None);
    };

    let canonical_str = canonical.to_string_lossy().into_owned();
    if settings.recent_vault_paths.first().map(String::as_str) != Some(canonical_str.as_str()) {
        let _ = persist_last_vault_path(&app, &state, Some(canonical_str));
    }

    Ok(Some(activate_vault(&app, &state, canonical)?))
}

fn validate_vault_folder_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(String::from("Vault name cannot be empty"));
    }
    if trimmed.chars().count() > 120 {
        return Err(String::from("Vault name is too long"));
    }
    if trimmed == "." || trimmed == ".." || trimmed.eq_ignore_ascii_case(VAULT_META_DIR) {
        return Err(String::from("Vault name is reserved"));
    }
    if trimmed.starts_with('.') {
        return Err(String::from("Vault name cannot start with a period"));
    }
    if trimmed.ends_with('.') {
        return Err(String::from("Vault name cannot end with a period"));
    }
    if trimmed.chars().any(|ch| {
        ch.is_control()
            || matches!(
                ch,
                '/' | '\\' | '<' | '>' | ':' | '"' | '|' | '?' | '*'
            )
    }) {
        return Err(String::from("Vault name contains invalid characters"));
    }

    let upper = trimmed.to_ascii_uppercase();
    let base = upper.split('.').next().unwrap_or("");
    if matches!(
        base,
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    ) {
        return Err(String::from("Vault name is reserved by the operating system"));
    }

    Ok(trimmed.to_owned())
}

fn create_vault_dir_in_parent(parent: &Path, vault_name: &str) -> Result<PathBuf, String> {
    let clean_name = validate_vault_folder_name(vault_name)?;
    let canonical_parent = canonicalize_vault_dir(parent)?;
    let target_dir = canonical_parent.join(&clean_name);

    if target_dir.parent() != Some(canonical_parent.as_path()) {
        return Err(String::from("Vault path escapes selected directory"));
    }

    if fs::symlink_metadata(&target_dir).is_ok() {
        return Err(format!(
            "A folder or file named \"{clean_name}\" already exists there"
        ));
    }

    fs::create_dir(&target_dir)
        .map_err(|e| format!("Failed to create vault folder: {e}"))?;

    let created_meta = fs::symlink_metadata(&target_dir)
        .map_err(|e| format!("Failed to verify created vault folder: {e}"))?;
    if created_meta.file_type().is_symlink() || !created_meta.is_dir() {
        return Err(String::from("Created vault target is not a regular directory"));
    }

    let canonical = canonicalize_vault_dir(&target_dir)?;
    if !canonical.starts_with(&canonical_parent) || canonical == canonical_parent {
        return Err(String::from("Created vault escapes selected directory"));
    }
    Ok(canonical)
}

#[tauri::command]
pub async fn create_and_open_vault(
    app: AppHandle,
    state: State<'_, AppState>,
    vault_name: String,
) -> Result<Option<VaultInfo>, String> {
    let clean_name = validate_vault_folder_name(&vault_name)?;

    let (tx, mut rx) = tauri::async_runtime::channel(1);
    app.dialog()
        .file()
        .set_title("Choose Location for New Vault")
        .pick_folder(move |folder| {
            let _ = tx.try_send(folder);
        });

    let Some(selected) = rx.recv().await.flatten() else {
        return Ok(None);
    };

    let parent_path = selected
        .into_path()
        .map_err(|e| format!("Selected folder is not accessible on local filesystem: {e}"))?;
    let canonical = create_vault_dir_in_parent(&parent_path, &clean_name)?;

    persist_last_vault_path(
        &app,
        &state,
        Some(canonical.to_string_lossy().into_owned()),
    )?;

    Ok(Some(activate_vault(&app, &state, canonical)?))
}

#[tauri::command]
pub async fn pick_and_open_vault(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<VaultInfo>, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    app.dialog()
        .file()
        .set_title("Open Vault Folder")
        .pick_folder(move |folder| {
            let _ = tx.try_send(folder);
        });

    let Some(selected) = rx.recv().await.flatten() else {
        return Ok(None);
    };

    let selected_path = selected
        .into_path()
        .map_err(|e| format!("Selected path is not accessible on local filesystem: {e}"))?;
    let canonical = canonicalize_vault_dir(&selected_path)?;

    persist_last_vault_path(
        &app,
        &state,
        Some(canonical.to_string_lossy().into_owned()),
    )?;

    Ok(Some(activate_vault(&app, &state, canonical)?))
}

#[tauri::command]
pub fn close_vault(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    persist_last_vault_path(&app, &state, None)?;
    deactivate_vault(&state)
}

#[tauri::command]
pub fn open_recent_vault(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<VaultInfo, String> {
    let matched_path = {
        let _io = state.lock_settings_io()?;
        let settings = load_app_settings(&app)?;
        settings
            .recent_vault_paths
            .into_iter()
            .find(|path| recent_vault_id(path) == id)
            .ok_or_else(|| String::from("Recent vault entry not found"))?
    };

    let canonical = match canonicalize_vault_dir(Path::new(&matched_path)) {
        Ok(dir) => dir,
        Err(_) => {
            if let Ok(_io) = state.lock_settings_io()
                && let Ok(mut settings) = load_app_settings(&app)
                && settings.remove_recent_vault_by_id(&id)
            {
                let _ = save_app_settings(&app, &settings);
            }
            return Err(String::from("Recent vault folder no longer exists"));
        }
    };

    persist_last_vault_path(
        &app,
        &state,
        Some(canonical.to_string_lossy().into_owned()),
    )?;

    activate_vault(&app, &state, canonical)
}

#[tauri::command]
pub fn remove_recent_vault(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<AppSettings, String> {
    let _io = state.lock_settings_io()?;
    let mut settings = load_app_settings(&app)?;
    if settings.remove_recent_vault_by_id(&id) {
        return Ok(save_app_settings(&app, &settings)?.for_frontend());
    }
    Ok(settings.for_frontend())
}

#[tauri::command]
pub fn read_app_settings(app: AppHandle) -> Result<AppSettings, String> {
    Ok(load_app_settings(&app).unwrap_or_default().for_frontend())
}

#[tauri::command]
pub fn write_app_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    let _io = state.lock_settings_io()?;
    merge_app_settings_with(
        || load_app_settings(&app),
        |next| save_app_settings(&app, next),
        settings,
    )
}

#[tauri::command]
pub fn set_window_zoom(window: WebviewWindow, zoom: f64) -> Result<f64, String> {
    if !zoom.is_finite() {
        return Err(String::from("Zoom level must be a finite number"));
    }
    let clamped = sanitize_zoom(zoom);
    window
        .set_zoom(clamped)
        .map_err(|e| format!("Failed to set zoom: {e}"))?;
    Ok(clamped)
}

#[tauri::command]
pub fn save_window_state(
    app: AppHandle,
    state: State<'_, AppState>,
    window: WebviewWindow,
) -> Result<(), String> {
    let maximized = window.is_maximized().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    let normal_size = if !maximized && !minimized {
        if let Some((w, h)) = logical_window_size(&window) {
            state.record_normal_window_size(w, h);
            Some((w, h))
        } else {
            state.get_normal_window_size()
        }
    } else {
        state.get_normal_window_size()
    };

    let _io = state.lock_settings_io()?;
    persist_window_state_with(
        || load_app_settings(&app),
        |next| save_app_settings(&app, next),
        normal_size,
        (!minimized).then_some(maximized),
    )
}

#[tauri::command]
pub fn read_vault_theme(state: State<'_, AppState>) -> Result<VaultTheme, String> {
    let vault_root = require_vault_root(&state)?;
    load_vault_theme(&vault_root)
}

#[tauri::command]
pub fn write_vault_theme(
    state: State<'_, AppState>,
    theme: VaultTheme,
) -> Result<VaultTheme, String> {
    let vault_root = require_vault_root(&state)?;
    save_vault_theme(&vault_root, &theme)
}

#[tauri::command]
pub fn read_vault_layout(state: State<'_, AppState>) -> Result<VaultLayout, String> {
    let vault_root = require_vault_root(&state)?;
    load_vault_layout(&vault_root)
}

#[tauri::command]
pub fn write_vault_layout(
    state: State<'_, AppState>,
    layout: VaultLayout,
) -> Result<VaultLayout, String> {
    let vault_root = require_vault_root(&state)?;
    save_vault_layout(&vault_root, &layout)
}

const MAX_SYSTEM_FONTS: usize = 400;

const FALLBACK_SYSTEM_FONTS: &[&str] = &[
    "DejaVu Sans",
    "Fira Code",
    "Georgia",
    "IBM Plex Sans",
    "Inter",
    "JetBrains Mono",
    "Liberation Sans",
    "Merriweather",
    "Noto Sans",
    "Roboto",
    "Segoe UI",
    "Ubuntu",
];

fn parse_font_family_lines(raw: &str) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut fonts = Vec::new();
    for line in raw.lines() {
        for part in line.split(',') {
            let clean = sanitize_font_family(part);
            if clean.is_empty() {
                continue;
            }
            let key = clean.to_ascii_lowercase();
            if seen.insert(key) {
                fonts.push(clean);
            }
        }
    }
    fonts.sort_by_key(|a| a.to_ascii_lowercase());
    fonts.truncate(MAX_SYSTEM_FONTS);
    fonts
}

#[cfg(target_os = "windows")]
fn configure_hidden_windows_command(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

fn discover_system_fonts() -> Vec<String> {
    let raw_output: Option<String> = {
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            Command::new("fc-list")
                .args([":", "family"])
                .stdin(Stdio::null())
                .output()
                .ok()
                .filter(|out| out.status.success())
                .and_then(|out| String::from_utf8(out.stdout).ok())
        }
        #[cfg(target_os = "macos")]
        {
            Command::new("osascript")
                .args([
                    "-l",
                    "JavaScript",
                    "-e",
                    r#"ObjC.import("AppKit"); $.NSFontManager.sharedFontManager.availableFontFamilies.js.map(function(f){return ObjC.unwrap(f);}).join("\n");"#,
                ])
                .stdin(Stdio::null())
                .output()
                .ok()
                .filter(|out| out.status.success())
                .and_then(|out| String::from_utf8(out.stdout).ok())
        }
        #[cfg(target_os = "windows")]
        {
            let mut cmd = Command::new("powershell");
            cmd.args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.Name }",
            ])
            .stdin(Stdio::null());
            configure_hidden_windows_command(&mut cmd);
            cmd.output()
                .ok()
                .filter(|out| out.status.success())
                .and_then(|out| String::from_utf8(out.stdout).ok())
        }
    };

    if let Some(text) = raw_output {
        let parsed = parse_font_family_lines(&text);
        if !parsed.is_empty() {
            return parsed;
        }
    }
    FALLBACK_SYSTEM_FONTS
        .iter()
        .map(|s| (*s).to_owned())
        .collect()
}

#[tauri::command]
pub async fn list_css_snippets(state: State<'_, AppState>) -> Result<Vec<CssSnippet>, String> {
    let vault_root = require_vault_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || read_vault_css_snippets(&vault_root))
        .await
        .map_err(|e| format!("Snippet listing task failed: {e}"))?
}

#[tauri::command]
pub async fn list_system_fonts() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(discover_system_fonts)
        .await
        .map_err(|e| format!("Font listing task failed: {e}"))
}

#[tauri::command]
pub async fn list_vault_tree(state: State<'_, AppState>) -> Result<Vec<TreeNode>, String> {
    let vault_root = require_vault_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let vault_settings = load_vault_settings(&vault_root).unwrap_or_default();
        collect_tree(
            &vault_root,
            &[],
            0,
            vault_settings.sort_order,
            vault_settings.show_hidden_files,
            vault_settings.show_attachments_folder,
            &vault_settings.excluded_folders,
        )
    })
    .await
    .map_err(|e| format!("Failed to list vault tree: {e}"))?
}

#[tauri::command]
pub async fn read_note(
    state: State<'_, AppState>,
    relative_path: String,
) -> Result<NoteFileContent, String> {
    let vault_root = require_vault_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let target = resolve_existing_path(&vault_root, &relative_path)?;
        let content = read_bounded_utf8(&target, MAX_NOTE_BYTES)?;
        let hash = sha256_hex(content.as_bytes());
        let modified_ms = file_modified_ms(&target);
        Ok(NoteFileContent {
            content,
            hash,
            modified_ms,
        })
    })
    .await
    .map_err(|e| format!("Failed to read note: {e}"))?
}

fn commit_note_write(
    target: &Path,
    content: &str,
    self_writes: Option<&SelfWriteRegistry>,
) -> Result<WriteNoteResult, String> {
    let next_hash = sha256_hex(content.as_bytes());
    if let Some(registry) = self_writes {
        registry.record(target.to_path_buf(), next_hash.clone());
    }
    atomic_write_file(target, content.as_bytes())?;
    Ok(WriteNoteResult {
        hash: next_hash,
        modified_ms: file_modified_ms(target),
        conflict: false,
    })
}

fn write_note_in_vault(
    vault_root: &Path,
    relative_path: &str,
    content: &str,
    expected_hash: Option<&str>,
    self_writes: Option<&SelfWriteRegistry>,
) -> Result<WriteNoteResult, String> {
    if content.len() as u64 > MAX_NOTE_BYTES {
        return Err(format!(
            "Note content exceeds maximum allowed size ({MAX_NOTE_BYTES} bytes)"
        ));
    }
    let target = resolve_existing_path(vault_root, relative_path)?;

    if let Some(expected) = expected_hash {
        let current_bytes = read_bounded_bytes(&target, MAX_NOTE_BYTES)?;
        let current_hash = sha256_hex(&current_bytes);
        if current_hash != expected {
            return Ok(WriteNoteResult {
                hash: current_hash,
                modified_ms: file_modified_ms(&target),
                conflict: true,
            });
        }
    }

    commit_note_write(&target, content, self_writes)
}

#[tauri::command]
pub async fn write_note(
    state: State<'_, AppState>,
    relative_path: String,
    content: String,
    expected_hash: Option<String>,
) -> Result<WriteNoteResult, String> {
    let vault_root = require_vault_root(&state)?;
    let self_writes = Arc::clone(&state.self_writes);
    let vault_index = Arc::clone(&state.vault_index);
    tauri::async_runtime::spawn_blocking(move || {
        let result = write_note_in_vault(
            &vault_root,
            &relative_path,
            &content,
            expected_hash.as_deref(),
            Some(&self_writes),
        )?;
        if !result.conflict
            && let Ok(mut idx) = vault_index.lock()
        {
            idx.upsert_content(&vault_root, &relative_path, content, result.modified_ms);
        }
        Ok(result)
    })
    .await
    .map_err(|e| format!("Failed to write note: {e}"))?
}

fn recreate_note_in_vault(
    vault_root: &Path,
    relative_path: &str,
    content: &str,
    self_writes: Option<&SelfWriteRegistry>,
) -> Result<WriteNoteResult, String> {
    if content.len() as u64 > MAX_NOTE_BYTES {
        return Err(format!(
            "Note content exceeds maximum allowed size ({MAX_NOTE_BYTES} bytes)"
        ));
    }
    let target = match resolve_existing_path(vault_root, relative_path) {
        Ok(existing) => existing,
        Err(_) => {
            let new_target = resolve_new_path(vault_root, relative_path)?;
            let parent = new_target
                .parent()
                .ok_or_else(|| String::from("Invalid parent directory"))?;
            let parent_meta = fs::symlink_metadata(parent)
                .map_err(|e| format!("Parent directory does not exist: {e}"))?;
            if parent_meta.file_type().is_symlink() || !parent_meta.is_dir() {
                return Err(String::from("Parent is not a valid directory"));
            }
            new_target
        }
    };

    commit_note_write(&target, content, self_writes)
}

#[tauri::command]
pub async fn recreate_note(
    state: State<'_, AppState>,
    relative_path: String,
    content: String,
) -> Result<WriteNoteResult, String> {
    let vault_root = require_vault_root(&state)?;
    let self_writes = Arc::clone(&state.self_writes);
    let vault_index = Arc::clone(&state.vault_index);
    tauri::async_runtime::spawn_blocking(move || {
        let result =
            recreate_note_in_vault(&vault_root, &relative_path, &content, Some(&self_writes))?;
        if let Ok(mut idx) = vault_index.lock() {
            idx.upsert_content(&vault_root, &relative_path, content, result.modified_ms);
        }
        Ok(result)
    })
    .await
    .map_err(|e| format!("Failed to recreate note: {e}"))?
}

const ALLOWED_ATTACHMENT_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif", "pdf",
];
const MAX_ATTACHMENT_STEM_CHARS: usize = 80;

fn sanitize_attachment_filename(raw_name: &str) -> Result<(String, String), String> {
    let base = raw_name
        .trim()
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim();
    let Some((raw_stem, raw_ext)) = base.rsplit_once('.') else {
        return Err(String::from("Attachment must have a supported file extension"));
    };
    let ext = raw_ext.trim().to_ascii_lowercase();
    if !ALLOWED_ATTACHMENT_EXTS.contains(&ext.as_str()) {
        return Err(format!("Unsupported attachment file type: .{ext}"));
    }

    let mut clean_stem = String::new();
    let mut prev_dash = false;
    for ch in raw_stem.trim().chars() {
        if clean_stem.chars().count() >= MAX_ATTACHMENT_STEM_CHARS {
            break;
        }
        let allowed = ch.is_alphanumeric() || matches!(ch, '-' | '_' | ' ');
        if allowed {
            clean_stem.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            clean_stem.push('-');
            prev_dash = true;
        }
    }
    let clean_stem = clean_stem
        .trim_matches(|c: char| c == ' ' || c == '-' || c == '.')
        .to_owned();
    let stem = if clean_stem.is_empty() {
        String::from("attachment")
    } else {
        clean_stem
    };

    // Validate through the standard relative path validator to catch reserved OS names.
    let candidate = format!("{ATTACHMENTS_DIR}/{stem}.{ext}");
    if parse_safe_relative_components(&candidate).is_err() {
        return Ok((String::from("attachment"), ext));
    }

    Ok((stem, ext))
}

fn ensure_attachments_dir(vault_root: &Path) -> Result<PathBuf, String> {
    let dir = vault_root.join(ATTACHMENTS_DIR);
    match fs::symlink_metadata(&dir) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err(String::from(
                    "attachments path must be a regular directory inside the vault",
                ));
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            fs::create_dir(&dir)
                .map_err(|e| format!("Failed to create attachments directory: {e}"))?;
        }
        Err(err) => {
            return Err(format!("Failed to inspect attachments directory: {err}"));
        }
    }
    let canonical = fs::canonicalize(&dir)
        .map_err(|e| format!("Failed to resolve attachments directory: {e}"))?;
    if !canonical.starts_with(vault_root) || canonical == vault_root {
        return Err(String::from("attachments directory escapes vault boundary"));
    }
    Ok(canonical)
}

fn save_attachment_in_vault(
    vault_root: &Path,
    file_name: &str,
    data: &[u8],
    self_writes: Option<&SelfWriteRegistry>,
) -> Result<String, String> {
    if data.is_empty() {
        return Err(String::from("Attachment data cannot be empty"));
    }
    if data.len() as u64 > MAX_ATTACHMENT_BYTES {
        return Err(format!(
            "Attachment exceeds maximum allowed size ({} MB)",
            MAX_ATTACHMENT_BYTES / (1024 * 1024)
        ));
    }

    let (stem, ext) = sanitize_attachment_filename(file_name)?;
    let attachments_dir = ensure_attachments_dir(vault_root)?;

    let mut chosen_name: Option<String> = None;
    for suffix in 0..1000u32 {
        let candidate_name = if suffix == 0 {
            format!("{stem}.{ext}")
        } else {
            format!("{stem}-{suffix}.{ext}")
        };
        let candidate_path = attachments_dir.join(&candidate_name);
        match fs::symlink_metadata(&candidate_path) {
            Ok(_) => continue,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                chosen_name = Some(candidate_name);
                break;
            }
            Err(err) => {
                return Err(format!("Failed to inspect attachment destination: {err}"));
            }
        }
    }

    let final_name =
        chosen_name.ok_or_else(|| String::from("Could not allocate a unique attachment name"))?;
    let rel_path = format!("{ATTACHMENTS_DIR}/{final_name}");
    let target = resolve_new_path(vault_root, &rel_path)?;

    if let Some(registry) = self_writes {
        registry.record(target.clone(), sha256_hex(data));
    }
    atomic_write_file(&target, data)?;
    Ok(rel_path)
}

fn read_binary_file_in_vault(vault_root: &Path, relative_path: &str) -> Result<Vec<u8>, String> {
    let target = resolve_existing_path(vault_root, relative_path)?;
    let ext = target
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !ALLOWED_ATTACHMENT_EXTS.contains(&ext.as_str()) {
        return Err(format!("Unsupported binary preview file type: .{ext}"));
    }
    read_bounded_bytes(&target, MAX_ATTACHMENT_BYTES)
}

const MAX_DROPPED_FILES_PER_BATCH: usize = 20;

fn import_dropped_attachments_in_vault(
    vault_root: &Path,
    paths: &[PathBuf],
    self_writes: Option<&SelfWriteRegistry>,
) -> ConsumeDroppedAttachmentsResult {
    let mut result = ConsumeDroppedAttachmentsResult::default();
    if paths.len() > MAX_DROPPED_FILES_PER_BATCH {
        result.errors.push(format!(
            "Only the first {MAX_DROPPED_FILES_PER_BATCH} dropped files were processed."
        ));
    }

    for source_path in paths.iter().take(MAX_DROPPED_FILES_PER_BATCH) {
        let display_name = source_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("attachment");

        let meta = match fs::symlink_metadata(source_path) {
            Ok(m) => m,
            Err(err) => {
                result
                    .errors
                    .push(format!("Could not read {display_name}: {err}"));
                continue;
            }
        };

        if meta.file_type().is_symlink() || !meta.is_file() {
            result
                .errors
                .push(format!("Skipped non-file entry: {display_name}"));
            continue;
        }

        if let Err(err) = sanitize_attachment_filename(display_name) {
            result.errors.push(err);
            continue;
        }

        let bytes = match read_bounded_bytes(source_path, MAX_ATTACHMENT_BYTES) {
            Ok(b) => b,
            Err(err) => {
                result.errors.push(format!("{display_name}: {err}"));
                continue;
            }
        };

        match save_attachment_in_vault(vault_root, display_name, &bytes, self_writes) {
            Ok(rel_path) => result.saved_paths.push(rel_path),
            Err(err) => result.errors.push(err),
        }
    }

    result
}

#[cfg(target_os = "linux")]
fn parse_file_uris_to_paths(raw_lines: &[String]) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    for line in raw_lines {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let Some(rest) = trimmed
            .strip_prefix("file://localhost")
            .or_else(|| trimmed.strip_prefix("file://"))
        else {
            continue;
        };
        let decoded = percent_decode_lossy(rest);
        if decoded.is_empty() {
            continue;
        }
        let candidate = PathBuf::from(decoded);
        if candidate.is_absolute() {
            paths.push(candidate);
        }
    }
    paths
}

#[cfg(target_os = "linux")]
fn read_os_clipboard_file_paths(app: &AppHandle) -> Vec<PathBuf> {
    use gtk::gdk;
    use std::sync::mpsc;

    let (tx, rx) = mpsc::channel::<Vec<PathBuf>>();
    let scheduled = app.run_on_main_thread(move || {
        let mut raw_lines: Vec<String> = Vec::new();
        if let Some(display) = gdk::Display::default()
            && let Some(clipboard) = gtk::Clipboard::default(&display)
        {
            for uri in clipboard.wait_for_uris() {
                raw_lines.push(uri.to_string());
            }
            if raw_lines.is_empty() {
                let gnome_atom = gdk::Atom::intern("x-special/gnome-copied-files");
                if let Some(sel) = clipboard.wait_for_contents(&gnome_atom) {
                    let bytes = sel.data();
                    if let Ok(text) = std::str::from_utf8(&bytes) {
                        for line in text.lines() {
                            raw_lines.push(line.to_owned());
                        }
                    }
                }
            }
        }
        let _ = tx.send(parse_file_uris_to_paths(&raw_lines));
    });

    if scheduled.is_err() {
        return Vec::new();
    }
    rx.recv_timeout(std::time::Duration::from_secs(2))
        .unwrap_or_default()
}

#[cfg(any(target_os = "windows", target_os = "macos", test))]
fn parse_clipboard_plain_paths(raw: &str) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let candidate = PathBuf::from(trimmed);
        if candidate.is_absolute() {
            paths.push(candidate);
        }
    }
    paths
}

#[cfg(target_os = "macos")]
fn read_os_clipboard_file_paths(_app: &AppHandle) -> Vec<PathBuf> {
    let script = r#"ObjC.import("AppKit"); const pb = $.NSPasteboard.generalPasteboard; const classes = $.NSArray.arrayWithObject($.NSURL); const urls = pb.readObjectsForClassesOptions(classes, $()); const out = []; if (urls) { for (let i = 0; i < urls.count; i++) { const u = urls.objectAtIndex(i); if (u.isFileURL && u.path) out.push(ObjC.unwrap(u.path)); } } out.join("\n");"#;
    let Ok(out) = Command::new("osascript")
        .args(["-l", "JavaScript", "-e", script])
        .stdin(Stdio::null())
        .output()
    else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    String::from_utf8(out.stdout)
        .map(|text| parse_clipboard_plain_paths(&text))
        .unwrap_or_default()
}

#[cfg(target_os = "windows")]
fn read_os_clipboard_file_paths(_app: &AppHandle) -> Vec<PathBuf> {
    let mut cmd = Command::new("powershell");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-STA",
        "-Command",
        "Add-Type -AssemblyName System.Windows.Forms; if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) { [System.Windows.Forms.Clipboard]::GetFileDropList() }",
    ])
    .stdin(Stdio::null());
    configure_hidden_windows_command(&mut cmd);
    let Ok(out) = cmd.output() else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    String::from_utf8(out.stdout)
        .map(|text| parse_clipboard_plain_paths(&text))
        .unwrap_or_default()
}

#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
fn read_os_clipboard_file_paths(_app: &AppHandle) -> Vec<PathBuf> {
    Vec::new()
}

#[tauri::command]
pub async fn import_clipboard_files(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ConsumeDroppedAttachmentsResult, String> {
    let vault_root = require_vault_root(&state)?;
    let self_writes = Arc::clone(&state.self_writes);
    tauri::async_runtime::spawn_blocking(move || {
        let paths = read_os_clipboard_file_paths(&app);
        if paths.is_empty() {
            return ConsumeDroppedAttachmentsResult::default();
        }
        import_dropped_attachments_in_vault(&vault_root, &paths, Some(self_writes.as_ref()))
    })
    .await
    .map_err(|e| format!("Clipboard import task failed: {e}"))
}

#[tauri::command]
pub async fn consume_dropped_attachments(
    state: State<'_, AppState>,
    drop_id: String,
) -> Result<ConsumeDroppedAttachmentsResult, String> {
    let vault_root = require_vault_root(&state)?;
    let paths = state
        .take_os_drop(&drop_id)
        .ok_or_else(|| String::from("Dropped file payload expired or was already handled"))?;
    let self_writes = Arc::clone(&state.self_writes);
    tauri::async_runtime::spawn_blocking(move || {
        import_dropped_attachments_in_vault(&vault_root, &paths, Some(self_writes.as_ref()))
    })
    .await
    .map_err(|e| format!("Attachment drop task failed: {e}"))
}

#[tauri::command]
pub async fn save_attachment(
    state: State<'_, AppState>,
    file_name: String,
    data: Vec<u8>,
) -> Result<String, String> {
    let vault_root = require_vault_root(&state)?;
    let self_writes = Arc::clone(&state.self_writes);
    tauri::async_runtime::spawn_blocking(move || {
        save_attachment_in_vault(&vault_root, &file_name, &data, Some(self_writes.as_ref()))
    })
    .await
    .map_err(|e| format!("Attachment save task failed: {e}"))?
}

#[tauri::command]
pub async fn read_binary_file(
    state: State<'_, AppState>,
    relative_path: String,
) -> Result<tauri::ipc::Response, String> {
    let vault_root = require_vault_root(&state)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        read_binary_file_in_vault(&vault_root, &relative_path)
    })
    .await
    .map_err(|e| format!("Binary read task failed: {e}"))??;
    Ok(tauri::ipc::Response::new(bytes))
}

fn percent_decode_lossy(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            )
        {
            out.push(((hi << 4) | lo) as u8);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn collect_attachment_files_recursive(
    dir: &Path,
    prefix: &[String],
    depth: usize,
    out: &mut Vec<UnusedAttachmentInfo>,
) {
    if depth >= MAX_TREE_DEPTH {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry_res in entries {
        let Ok(entry) = entry_res else { continue };
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            continue;
        };
        if name.starts_with(".inktine-tmp-") {
            continue;
        }
        let mut segs = prefix.to_vec();
        segs.push(name.to_owned());
        if ft.is_dir() {
            collect_attachment_files_recursive(&entry.path(), &segs, depth + 1, out);
        } else if ft.is_file() {
            let byte_length = entry.metadata().map(|m| m.len()).unwrap_or(0);
            out.push(UnusedAttachmentInfo {
                relative_path: segs.join("/"),
                byte_length,
            });
        }
    }
}

fn collect_note_texts_recursive(
    dir: &Path,
    depth: usize,
    raw_texts: &mut Vec<String>,
    decoded_texts: &mut Vec<String>,
) {
    if depth >= MAX_TREE_DEPTH {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry_res in entries {
        let Ok(entry) = entry_res else { continue };
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            continue;
        };
        if ft.is_dir() {
            if depth == 0
                && (name.eq_ignore_ascii_case(VAULT_META_DIR)
                    || name.eq_ignore_ascii_case(ATTACHMENTS_DIR)
                    || name == ".git")
            {
                continue;
            }
            if name == ".git" {
                continue;
            }
            collect_note_texts_recursive(&entry.path(), depth + 1, raw_texts, decoded_texts);
        } else if ft.is_file() {
            let lower = name.to_ascii_lowercase();
            let is_text_note = lower.ends_with(".md")
                || lower.ends_with(".markdown")
                || lower.ends_with(".txt");
            if !is_text_note {
                continue;
            }
            if let Ok(content) = read_bounded_utf8(&entry.path(), MAX_NOTE_BYTES) {
                let decoded = if content.contains('%') {
                    percent_decode_lossy(&content)
                } else {
                    String::new()
                };
                raw_texts.push(content);
                if !decoded.is_empty() {
                    decoded_texts.push(decoded);
                }
            }
        }
    }
}

fn is_attachment_older_than_grace(
    vault_root: &Path,
    relative_path: &str,
    min_age_minutes: Option<u32>,
    now: std::time::SystemTime,
) -> bool {
    let Some(minutes) = min_age_minutes else {
        return true;
    };
    if minutes == 0 {
        return true;
    }
    let min_age = std::time::Duration::from_secs(u64::from(minutes) * 60);
    let Ok(target) = resolve_existing_path(vault_root, relative_path) else {
        return false;
    };
    let Ok(meta) = fs::symlink_metadata(&target) else {
        return false;
    };
    let ts = meta.modified().or_else(|_| meta.created());
    let Ok(file_time) = ts else {
        return false;
    };
    match now.duration_since(file_time) {
        Ok(age) => age >= min_age,
        Err(_) => false,
    }
}

fn scan_unused_attachments_in_vault(
    vault_root: &Path,
    min_age_minutes: Option<u32>,
) -> Result<UnusedAttachmentsReport, String> {
    let dir = vault_root.join(ATTACHMENTS_DIR);
    match fs::symlink_metadata(&dir) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err(String::from(
                    "attachments path must be a regular directory inside the vault",
                ));
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return Ok(UnusedAttachmentsReport::default());
        }
        Err(err) => {
            return Err(format!("Failed to inspect attachments directory: {err}"));
        }
    }

    let mut all_attachments = Vec::new();
    let root_prefix = vec![String::from(ATTACHMENTS_DIR)];
    collect_attachment_files_recursive(&dir, &root_prefix, 1, &mut all_attachments);
    if all_attachments.is_empty() {
        return Ok(UnusedAttachmentsReport::default());
    }

    let mut raw_texts = Vec::new();
    let mut decoded_texts = Vec::new();
    collect_note_texts_recursive(vault_root, 0, &mut raw_texts, &mut decoded_texts);

    let now = std::time::SystemTime::now();
    let mut unused = Vec::new();
    let mut total_bytes: u64 = 0;

    for item in all_attachments {
        let base_name = item
            .relative_path
            .rsplit('/')
            .next()
            .unwrap_or(&item.relative_path);
        let sub_path = item
            .relative_path
            .strip_prefix(&format!("{ATTACHMENTS_DIR}/"))
            .unwrap_or(base_name);

        let is_referenced = raw_texts
            .iter()
            .chain(decoded_texts.iter())
            .any(|text| text.contains(sub_path) || text.contains(base_name));

        if !is_referenced
            && is_attachment_older_than_grace(vault_root, &item.relative_path, min_age_minutes, now)
        {
            total_bytes = total_bytes.saturating_add(item.byte_length);
            unused.push(item);
        }
    }

    unused.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    Ok(UnusedAttachmentsReport {
        files: unused,
        total_bytes,
    })
}

fn trash_unused_attachments_in_vault(
    vault_root: &Path,
    min_age_minutes: Option<u32>,
) -> Result<TrashUnusedAttachmentsResult, String> {
    let report = scan_unused_attachments_in_vault(vault_root, min_age_minutes)?;
    let mut trashed_count = 0usize;
    let mut freed_bytes = 0u64;
    let mut failed_count = 0usize;

    for item in report.files {
        match resolve_existing_path(vault_root, &item.relative_path)
            .and_then(|target| trash::delete(&target).map_err(|e| format!("{e}")))
        {
            Ok(()) => {
                trashed_count += 1;
                freed_bytes = freed_bytes.saturating_add(item.byte_length);
            }
            Err(_) => {
                failed_count += 1;
            }
        }
    }

    Ok(TrashUnusedAttachmentsResult {
        trashed_count,
        freed_bytes,
        failed_count,
    })
}

#[tauri::command]
pub async fn open_attachments_folder(state: State<'_, AppState>) -> Result<(), String> {
    let vault_root = require_vault_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let dir = ensure_attachments_dir(&vault_root)?;
        open_path_in_file_manager(&dir)
    })
    .await
    .map_err(|e| format!("Failed to open attachments folder: {e}"))?
}

#[tauri::command]
pub async fn scan_unused_attachments(
    state: State<'_, AppState>,
    min_age_minutes: Option<u32>,
) -> Result<UnusedAttachmentsReport, String> {
    let vault_root = require_vault_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        scan_unused_attachments_in_vault(&vault_root, min_age_minutes)
    })
    .await
    .map_err(|e| format!("Failed to scan unused attachments: {e}"))?
}

#[tauri::command]
pub async fn trash_unused_attachments(
    state: State<'_, AppState>,
    min_age_minutes: Option<u32>,
) -> Result<TrashUnusedAttachmentsResult, String> {
    let vault_root = require_vault_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        trash_unused_attachments_in_vault(&vault_root, min_age_minutes)
    })
    .await
    .map_err(|e| format!("Failed to clean unused attachments: {e}"))?
}

#[tauri::command]
pub fn create_note(state: State<'_, AppState>, relative_path: String) -> Result<TreeNode, String> {
    let vault_root = require_vault_root(&state)?;
    let segments = parse_safe_relative_components(&relative_path)?;
    let target = resolve_new_path(&vault_root, &relative_path)?;

    let parent = target
        .parent()
        .ok_or_else(|| String::from("Invalid parent directory"))?;
    let parent_meta = fs::symlink_metadata(parent)
        .map_err(|e| format!("Parent directory does not exist: {e}"))?;
    if parent_meta.file_type().is_symlink() || !parent_meta.is_dir() {
        return Err(String::from("Parent is not a valid directory"));
    }

    state.self_writes.record(target.clone(), sha256_hex(b""));
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|e| format!("Failed to create note: {e}"))?;

    let name = segments
        .last()
        .cloned()
        .ok_or_else(|| String::from("Invalid note name"))?;

    let modified_ms = fs::symlink_metadata(&target)
        .ok()
        .and_then(|m| metadata_modified_ms(&m));

    let created_rel = format_rel_path(&segments);
    if let Ok(mut idx) = state.vault_index.lock() {
        idx.upsert_content(&vault_root, &created_rel, String::new(), modified_ms);
    }

    Ok(TreeNode {
        name,
        relative_path: created_rel,
        kind: NodeKind::File,
        modified_ms,
        children: None,
    })
}

#[tauri::command]
pub fn create_folder(state: State<'_, AppState>, relative_path: String) -> Result<TreeNode, String> {
    let vault_root = require_vault_root(&state)?;
    let segments = parse_safe_relative_components(&relative_path)?;
    let target = resolve_new_path(&vault_root, &relative_path)?;

    let parent = target
        .parent()
        .ok_or_else(|| String::from("Invalid parent directory"))?;
    let parent_meta = fs::symlink_metadata(parent)
        .map_err(|e| format!("Parent directory does not exist: {e}"))?;
    if parent_meta.file_type().is_symlink() || !parent_meta.is_dir() {
        return Err(String::from("Parent is not a valid directory"));
    }

    fs::create_dir(&target).map_err(|e| format!("Failed to create folder: {e}"))?;

    let name = segments
        .last()
        .cloned()
        .ok_or_else(|| String::from("Invalid folder name"))?;
    let modified_ms = fs::symlink_metadata(&target)
        .ok()
        .and_then(|m| metadata_modified_ms(&m));

    Ok(TreeNode {
        name,
        relative_path: format_rel_path(&segments),
        kind: NodeKind::Folder,
        modified_ms,
        children: Some(Vec::new()),
    })
}

fn is_same_dir_case_only_rename(
    src: &Path,
    dst_parent: &Path,
    dst: &Path,
    dst_meta: &fs::Metadata,
) -> Result<bool, String> {
    if dst_meta.file_type().is_symlink() || src.parent() != Some(dst_parent) {
        return Ok(false);
    }
    let Some(src_name) = src.file_name().and_then(|n| n.to_str()) else {
        return Ok(false);
    };
    let Some(dst_name) = dst.file_name().and_then(|n| n.to_str()) else {
        return Ok(false);
    };
    if src_name == dst_name || src_name.to_lowercase() != dst_name.to_lowercase() {
        return Ok(false);
    }

    // On macOS/Windows case-insensitive filesystems, canonicalizing the new spelling
    // resolves back to the existing on-disk path (`src`).
    if fs::canonicalize(dst).ok().as_deref() == Some(src) {
        return Ok(true);
    }

    // Fallback for case-insensitive Unix filesystems whose `canonicalize`
    // preserves the requested spelling instead of the stored entry casing.
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let src_meta = fs::symlink_metadata(src)
            .map_err(|e| format!("Failed to inspect source entry: {e}"))?;
        if src_meta.dev() == dst_meta.dev()
            && src_meta.ino() == dst_meta.ino()
            && (src_meta.is_dir() || src_meta.nlink() == 1)
        {
            return Ok(true);
        }
    }

    Ok(false)
}

fn rename_via_temp(src: &Path, dst: &Path, parent: &Path) -> Result<(), String> {
    let pid = std::process::id();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);

    let mut tmp_path: Option<PathBuf> = None;
    for _ in 0..16 {
        let seq = RENAME_TMP_COUNTER.fetch_add(1, AtomicOrdering::Relaxed);
        let candidate = parent.join(format!(".inktine-tmp-rename-{pid}-{nanos}-{seq}"));
        if matches!(
            fs::symlink_metadata(&candidate),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound
        ) {
            tmp_path = Some(candidate);
            break;
        }
    }
    let tmp = tmp_path.ok_or_else(|| String::from("Failed to allocate temporary rename path"))?;

    fs::rename(src, &tmp).map_err(|e| format!("Failed to stage rename: {e}"))?;
    if let Err(err) = fs::rename(&tmp, dst) {
        let _ = fs::rename(&tmp, src);
        return Err(format!("Failed to finalize rename: {err}"));
    }
    Ok(())
}

fn rename_entry_in_vault(
    vault_root: &Path,
    from_relative_path: &str,
    to_relative_path: &str,
) -> Result<String, String> {
    let from_segments = parse_safe_relative_components(from_relative_path)?;
    let to_segments = parse_safe_relative_components(to_relative_path)?;
    let src = resolve_existing_path(vault_root, from_relative_path)?;

    if to_segments.len() > from_segments.len()
        && to_segments[..from_segments.len()] == from_segments[..]
    {
        return Err(String::from("Cannot move a directory into itself"));
    }

    let (to_name, to_parent_segments) = to_segments
        .split_last()
        .ok_or_else(|| String::from("Invalid destination path"))?;

    let dst_parent = if to_parent_segments.is_empty() {
        vault_root.to_path_buf()
    } else {
        resolve_existing_path(vault_root, &format_rel_path(to_parent_segments))?
    };

    let parent_meta = fs::symlink_metadata(&dst_parent)
        .map_err(|e| format!("Destination parent does not exist: {e}"))?;
    if parent_meta.file_type().is_symlink() || !parent_meta.is_dir() {
        return Err(String::from("Destination parent is not a valid directory"));
    }

    let dst = dst_parent.join(to_name);
    if !dst.starts_with(vault_root) || dst == vault_root {
        return Err(String::from("Target escapes vault boundary"));
    }
    if dst == src {
        return Err(String::from("Source and destination paths are identical"));
    }
    if dst.starts_with(&src) {
        return Err(String::from("Cannot move a directory into itself"));
    }

    let case_only_same_entry = match fs::symlink_metadata(&dst) {
        Ok(dst_meta) => {
            if is_same_dir_case_only_rename(&src, &dst_parent, &dst, &dst_meta)? {
                true
            } else {
                return Err(String::from("Target already exists"));
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => false,
        Err(err) => return Err(format!("Failed to inspect destination: {err}")),
    };

    if case_only_same_entry {
        rename_via_temp(&src, &dst, &dst_parent)?;
    } else {
        fs::rename(&src, &dst).map_err(|e| format!("Failed to rename entry: {e}"))?;
    }

    Ok(format_rel_path(&to_segments))
}

#[tauri::command]
pub async fn rename_entry(
    state: State<'_, AppState>,
    from_relative_path: String,
    to_relative_path: String,
) -> Result<String, String> {
    let vault_root = require_vault_root(&state)?;
    let self_writes = Arc::clone(&state.self_writes);
    let vault_index = Arc::clone(&state.vault_index);
    tauri::async_runtime::spawn_blocking(move || {
        let settings = load_vault_settings(&vault_root).unwrap_or_default();
        if let Ok(mut idx) = vault_index.lock() {
            idx.ensure_initialized(&vault_root, &settings);
        }
        let renamed = rename_entry_in_vault(&vault_root, &from_relative_path, &to_relative_path)?;
        let _ = remap_vault_bookmarks(
            &vault_root,
            &from_relative_path,
            &renamed,
            Some(self_writes.as_ref()),
        );
        Ok(renamed)
    })
    .await
    .map_err(|e| format!("Rename task failed: {e}"))?
}

fn move_entry_in_vault(
    vault_root: &Path,
    source_rel_path: &str,
    target_dir_rel_path: &str,
) -> Result<String, String> {
    let source_segments = parse_safe_relative_components(source_rel_path)?;
    let source_name = source_segments
        .last()
        .cloned()
        .ok_or_else(|| String::from("Invalid source path"))?;

    let target_trimmed = target_dir_rel_path.trim();
    let mut to_segments = if target_trimmed.is_empty() {
        Vec::new()
    } else {
        parse_safe_relative_components(target_trimmed)?
    };
    to_segments.push(source_name);
    let to_rel_path = format_rel_path(&to_segments);

    rename_entry_in_vault(vault_root, source_rel_path, &to_rel_path).map_err(|err| {
        if err == "Source and destination paths are identical" {
            String::from("Entry is already in the target folder")
        } else {
            err
        }
    })
}

#[tauri::command]
pub async fn move_entry(
    state: State<'_, AppState>,
    source_rel_path: String,
    target_dir_rel_path: String,
) -> Result<String, String> {
    let vault_root = require_vault_root(&state)?;
    let self_writes = Arc::clone(&state.self_writes);
    let vault_index = Arc::clone(&state.vault_index);
    tauri::async_runtime::spawn_blocking(move || {
        let settings = load_vault_settings(&vault_root).unwrap_or_default();
        if let Ok(mut idx) = vault_index.lock() {
            idx.ensure_initialized(&vault_root, &settings);
        }
        let moved = move_entry_in_vault(&vault_root, &source_rel_path, &target_dir_rel_path)?;
        let _ = remap_vault_bookmarks(
            &vault_root,
            &source_rel_path,
            &moved,
            Some(self_writes.as_ref()),
        );
        Ok(moved)
    })
    .await
    .map_err(|e| format!("Move task failed: {e}"))?
}

fn delete_entry_permanently_in_vault(vault_root: &Path, rel_path: &str) -> Result<(), String> {
    let trimmed = rel_path.trim();
    if trimmed.is_empty() || trimmed == "." {
        return Err(String::from("Cannot delete vault root"));
    }

    let target = resolve_existing_path(vault_root, rel_path)?;
    if target == vault_root {
        return Err(String::from("Cannot delete vault root"));
    }

    let meta = fs::symlink_metadata(&target)
        .map_err(|e| format!("Failed to inspect target: {e}"))?;
    if meta.file_type().is_symlink() {
        return Err(String::from("Cannot delete symbolic links"));
    }

    if meta.is_dir() {
        remove_dir_safe(&target, 0)
    } else if meta.is_file() {
        fs::remove_file(&target).map_err(|e| format!("Failed to delete file: {e}"))
    } else {
        Err(String::from("Unsupported filesystem entry"))
    }
}

fn trash_entry_in_vault_with<F>(
    vault_root: &Path,
    rel_path: &str,
    trash_fn: F,
) -> Result<(), String>
where
    F: FnOnce(&Path) -> Result<(), String>,
{
    let trimmed = rel_path.trim();
    if trimmed.is_empty() || trimmed == "." {
        return Err(String::from("Cannot delete vault root"));
    }

    let target = resolve_existing_path(vault_root, rel_path)?;
    if target == vault_root {
        return Err(String::from("Cannot delete vault root"));
    }

    let meta = fs::symlink_metadata(&target)
        .map_err(|e| format!("Failed to inspect target: {e}"))?;
    if meta.file_type().is_symlink() {
        return Err(String::from("Cannot move symbolic links to trash"));
    }

    if meta.is_dir() {
        validate_dir_for_removal(&target, 0)?;
    } else if !meta.is_file() {
        return Err(String::from("Unsupported filesystem entry"));
    }

    trash_fn(&target)
}

fn unix_now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| i64::try_from(d.as_secs()).ok())
        .unwrap_or(0)
}

fn os_trash_delete(path: &Path) -> Result<(), String> {
    trash::delete(path).map_err(|err| format!("Could not move item to system trash: {err}"))
}

#[cfg(any(
    target_os = "windows",
    all(
        unix,
        not(target_os = "macos"),
        not(target_os = "ios"),
        not(target_os = "android")
    )
))]
fn os_trash_restore(expected_original_path: &Path, deleted_at_sec: i64) -> Result<(), String> {
    let items = trash::os_limited::list()
        .map_err(|err| format!("Could not list system trash entries: {err}"))?;
    let best = items
        .into_iter()
        .filter(|item| item.original_path() == expected_original_path)
        .min_by_key(|item| item.time_deleted.abs_diff(deleted_at_sec))
        .ok_or_else(|| String::from("Trashed item could not be found in system trash"))?;
    trash::os_limited::restore_all([best])
        .map_err(|err| format!("Could not restore item from system trash: {err}"))
}

#[cfg(not(any(
    target_os = "windows",
    all(
        unix,
        not(target_os = "macos"),
        not(target_os = "ios"),
        not(target_os = "android")
    )
)))]
fn os_trash_restore(_expected_original_path: &Path, _deleted_at_sec: i64) -> Result<(), String> {
    Err(String::from(
        "Restoring items from system trash is not supported on this platform",
    ))
}

fn record_restored_self_writes(
    vault_root: &Path,
    target: &Path,
    self_writes: Option<&SelfWriteRegistry>,
    depth: usize,
) {
    let Some(registry) = self_writes else {
        return;
    };
    if depth > MAX_TREE_DEPTH {
        return;
    }
    let Ok(meta) = fs::symlink_metadata(target) else {
        return;
    };
    if meta.file_type().is_symlink() {
        return;
    }
    if meta.is_file() {
        if let Ok(bytes) = read_bounded_bytes(target, MAX_NOTE_BYTES) {
            registry.record(target.to_path_buf(), sha256_hex(&bytes));
        }
    } else if meta.is_dir()
        && let Ok(entries) = fs::read_dir(target)
    {
        for entry in entries.flatten() {
            let child = entry.path();
            if child.starts_with(vault_root) {
                record_restored_self_writes(vault_root, &child, self_writes, depth + 1);
            }
        }
    }
}

fn restore_trashed_entry_in_vault_with<F>(
    vault_root: &Path,
    rel_path: &str,
    deleted_at_sec: i64,
    self_writes: Option<&SelfWriteRegistry>,
    restore_fn: F,
) -> Result<String, String>
where
    F: FnOnce(&Path, i64) -> Result<(), String>,
{
    let segments = parse_safe_relative_components(rel_path)?;
    let normalized = format_rel_path(&segments);
    let target = resolve_new_path(vault_root, &normalized).map_err(|err| {
        if err == "Target already exists" {
            format!("Cannot restore \"{normalized}\": a file or folder already exists at that path")
        } else {
            err
        }
    })?;

    restore_fn(&target, deleted_at_sec)?;

    let restored_meta = fs::symlink_metadata(&target)
        .map_err(|e| format!("Restored item could not be verified: {e}"))?;
    if restored_meta.file_type().is_symlink() {
        let _ = fs::remove_file(&target);
        return Err(String::from("Refused to restore a symbolic link into the vault"));
    }
    let canonical = fs::canonicalize(&target)
        .map_err(|e| format!("Failed to verify restored path: {e}"))?;
    if !canonical.starts_with(vault_root) || canonical == vault_root {
        return Err(String::from("Restored item escapes vault boundary"));
    }

    record_restored_self_writes(vault_root, &canonical, self_writes, 0);
    Ok(normalized)
}

#[tauri::command]
pub async fn trash_entry(
    state: State<'_, AppState>,
    rel_path: String,
) -> Result<TrashedEntryInfo, String> {
    let vault_root = require_vault_root(&state)?;
    let self_writes = Arc::clone(&state.self_writes);
    let vault_index = Arc::clone(&state.vault_index);
    tauri::async_runtime::spawn_blocking(move || {
        let normalized = format_rel_path(&parse_safe_relative_components(&rel_path)?);
        let deleted_at_sec = unix_now_secs();
        trash_entry_in_vault_with(&vault_root, &normalized, os_trash_delete)?;
        let _ = prune_vault_bookmarks(&vault_root, &normalized, Some(self_writes.as_ref()));
        if let Ok(mut idx) = vault_index.lock() {
            idx.remove_prefix(&vault_root, &normalized);
        }
        Ok(TrashedEntryInfo {
            relative_path: normalized,
            deleted_at_sec,
        })
    })
    .await
    .map_err(|e| format!("Trash task failed: {e}"))?
}

#[tauri::command]
pub async fn restore_trashed_entry(
    state: State<'_, AppState>,
    rel_path: String,
    deleted_at_sec: i64,
) -> Result<String, String> {
    let vault_root = require_vault_root(&state)?;
    let self_writes = Arc::clone(&state.self_writes);
    let vault_index = Arc::clone(&state.vault_index);
    tauri::async_runtime::spawn_blocking(move || {
        let restored = restore_trashed_entry_in_vault_with(
            &vault_root,
            &rel_path,
            deleted_at_sec,
            Some(self_writes.as_ref()),
            os_trash_restore,
        )?;
        let settings = load_vault_settings(&vault_root).unwrap_or_default();
        if let Ok(mut idx) = vault_index.lock() {
            idx.rebuild(&vault_root, &settings);
        }
        Ok(restored)
    })
    .await
    .map_err(|e| format!("Restore trash task failed: {e}"))?
}

#[tauri::command]
pub async fn delete_entry_permanently(
    state: State<'_, AppState>,
    rel_path: String,
) -> Result<(), String> {
    let vault_root = require_vault_root(&state)?;
    let self_writes = Arc::clone(&state.self_writes);
    let vault_index = Arc::clone(&state.vault_index);
    tauri::async_runtime::spawn_blocking(move || {
        delete_entry_permanently_in_vault(&vault_root, &rel_path)?;
        let _ = prune_vault_bookmarks(&vault_root, &rel_path, Some(self_writes.as_ref()));
        if let Ok(mut idx) = vault_index.lock() {
            idx.remove_prefix(&vault_root, &rel_path);
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Permanent delete task failed: {e}"))?
}

fn split_file_stem_ext(file_name: &str) -> (&str, &str) {
    match file_name.rfind('.') {
        Some(idx) if idx > 0 => (&file_name[..idx], &file_name[idx..]),
        _ => (file_name, ""),
    }
}

fn duplicate_note_in_vault(
    vault_root: &Path,
    rel_path: &str,
    self_writes: Option<&SelfWriteRegistry>,
) -> Result<String, String> {
    let segments = parse_safe_relative_components(rel_path)?;
    let src = resolve_existing_path(vault_root, rel_path)?;
    let src_meta = fs::symlink_metadata(&src)
        .map_err(|e| format!("Failed to inspect source note: {e}"))?;
    if src_meta.file_type().is_symlink() {
        return Err(String::from("Symbolic links are not allowed inside the vault"));
    }
    if !src_meta.is_file() {
        return Err(String::from("Only files can be duplicated"));
    }

    let content = read_bounded_bytes(&src, MAX_NOTE_BYTES)?;
    let content_hash = sha256_hex(&content);
    let (file_name, parent_segments) = segments
        .split_last()
        .ok_or_else(|| String::from("Invalid source path"))?;
    let (stem, ext) = split_file_stem_ext(file_name);

    for suffix in 1..=10_000u32 {
        let candidate_name = format!("{stem} {suffix}{ext}");
        let mut candidate_segments = parent_segments.to_vec();
        candidate_segments.push(candidate_name);
        let candidate_rel = format_rel_path(&candidate_segments);

        let candidate_abs = match resolve_new_path(vault_root, &candidate_rel) {
            Ok(path) => path,
            Err(err) if err == "Target already exists" => continue,
            Err(err) => return Err(err),
        };

        if let Some(registry) = self_writes {
            registry.record(candidate_abs.clone(), content_hash.clone());
        }

        let mut file = match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate_abs)
        {
            Ok(file) => file,
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(format!("Failed to create duplicate note: {err}")),
        };

        let write_result = (|| -> Result<(), String> {
            file.write_all(&content)
                .map_err(|e| format!("Failed to write duplicate note: {e}"))?;
            file.sync_all()
                .map_err(|e| format!("Failed to sync duplicate note: {e}"))?;
            Ok(())
        })();

        if let Err(err) = write_result {
            let _ = fs::remove_file(&candidate_abs);
            return Err(err);
        }

        return Ok(candidate_rel);
    }

    Err(String::from("Could not allocate a unique name for the duplicated note"))
}

#[tauri::command]
pub fn duplicate_note(state: State<'_, AppState>, rel_path: String) -> Result<String, String> {
    let vault_root = require_vault_root(&state)?;
    let duplicated = duplicate_note_in_vault(&vault_root, &rel_path, Some(&state.self_writes))?;
    let settings = load_vault_settings(&vault_root).unwrap_or_default();
    if let Ok(mut idx) = state.vault_index.lock() {
        idx.upsert_from_disk(&vault_root, &duplicated, &settings);
    }
    Ok(duplicated)
}

fn merge_notes_in_vault_with<F>(
    vault_root: &Path,
    source_rel_path: &str,
    target_rel_path: &str,
    self_writes: Option<&SelfWriteRegistry>,
    trash_fn: F,
) -> Result<(), String>
where
    F: FnOnce(&Path) -> Result<(), String>,
{
    let src = resolve_existing_path(vault_root, source_rel_path)?;
    let dst = resolve_existing_path(vault_root, target_rel_path)?;
    if src == dst {
        return Err(String::from("Cannot merge a note into itself"));
    }

    let src_meta = fs::symlink_metadata(&src)
        .map_err(|e| format!("Failed to inspect source note: {e}"))?;
    let dst_meta = fs::symlink_metadata(&dst)
        .map_err(|e| format!("Failed to inspect target note: {e}"))?;
    if src_meta.file_type().is_symlink() || dst_meta.file_type().is_symlink() {
        return Err(String::from("Symbolic links are not allowed inside the vault"));
    }
    if !src_meta.is_file() || !dst_meta.is_file() {
        return Err(String::from("Only regular files can be merged"));
    }

    let source_content = read_bounded_utf8(&src, MAX_NOTE_BYTES)?;
    let target_content = read_bounded_utf8(&dst, MAX_NOTE_BYTES)?;

    let merged = if target_content.is_empty() {
        source_content
    } else if source_content.is_empty() {
        target_content
    } else {
        format!("{target_content}\n\n{source_content}")
    };

    if merged.len() as u64 > MAX_NOTE_BYTES {
        return Err(format!(
            "Merged note exceeds maximum allowed size ({MAX_NOTE_BYTES} bytes)"
        ));
    }

    if let Some(registry) = self_writes {
        registry.record(dst.clone(), sha256_hex(merged.as_bytes()));
    }
    atomic_write_file(&dst, merged.as_bytes())?;
    trash_fn(&src).map_err(|err| {
        format!("Merged content was saved to target, but source note could not be moved to trash: {err}")
    })
}

#[tauri::command]
pub async fn merge_notes(
    state: State<'_, AppState>,
    source_rel_path: String,
    target_rel_path: String,
) -> Result<TrashedEntryInfo, String> {
    let vault_root = require_vault_root(&state)?;
    let self_writes = Arc::clone(&state.self_writes);
    let vault_index = Arc::clone(&state.vault_index);
    tauri::async_runtime::spawn_blocking(move || {
        let normalized_source = format_rel_path(&parse_safe_relative_components(&source_rel_path)?);
        let deleted_at_sec = unix_now_secs();
        merge_notes_in_vault_with(
            &vault_root,
            &normalized_source,
            &target_rel_path,
            Some(self_writes.as_ref()),
            os_trash_delete,
        )?;
        let _ = prune_vault_bookmarks(&vault_root, &normalized_source, Some(self_writes.as_ref()));
        let settings = load_vault_settings(&vault_root).unwrap_or_default();
        if let Ok(mut idx) = vault_index.lock() {
            idx.remove_prefix(&vault_root, &normalized_source);
            idx.upsert_from_disk(&vault_root, &target_rel_path, &settings);
        }
        Ok(TrashedEntryInfo {
            relative_path: normalized_source,
            deleted_at_sec,
        })
    })
    .await
    .map_err(|e| format!("Merge task failed: {e}"))?
}

fn resolve_reveal_target(vault_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    if rel_path.trim().is_empty() {
        return Ok(vault_root.to_path_buf());
    }
    resolve_existing_path(vault_root, rel_path)
}

#[cfg(all(unix, not(target_os = "macos")))]
fn percent_encode_unix_path_bytes(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() + 7);
    out.push_str("file://");
    for &b in bytes {
        let safe = b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'.' | b'_' | b'~');
        if safe {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(all(unix, not(target_os = "macos")))]
fn path_to_file_uri(path: &Path) -> String {
    use std::os::unix::ffi::OsStrExt;
    percent_encode_unix_path_bytes(path.as_os_str().as_bytes())
}

#[cfg(all(unix, not(target_os = "macos")))]
fn escape_gvariant_single_quoted(input: &str) -> String {
    input.replace('\\', "\\\\").replace('\'', "\\'")
}

#[cfg(all(unix, not(target_os = "macos")))]
fn try_reveal_via_dbus(target: &Path) -> bool {
    let uri = path_to_file_uri(target);
    let gvariant_arg = format!("['{}']", escape_gvariant_single_quoted(&uri));
    let gdbus_ok = Command::new("gdbus")
        .args([
            "call",
            "--session",
            "--timeout",
            "2",
            "--dest",
            "org.freedesktop.FileManager1",
            "--object-path",
            "/org/freedesktop/FileManager1",
            "--method",
            "org.freedesktop.FileManager1.ShowItems",
            &gvariant_arg,
            "",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success());
    if gdbus_ok {
        return true;
    }

    if !uri.contains(',') {
        let dbus_send_ok = Command::new("dbus-send")
            .args([
                "--session",
                "--print-reply",
                "--reply-timeout=1500",
                "--dest=org.freedesktop.FileManager1",
                "/org/freedesktop/FileManager1",
                "org.freedesktop.FileManager1.ShowItems",
                &format!("array:string:{uri}"),
                "string:",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success());
        if dbus_send_ok {
            return true;
        }
    }

    false
}

fn spawn_detached(cmd: &mut Command, label: &str) -> Result<(), String> {
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Failed to open {label}: {e}"))
}

fn open_path_in_file_manager(target: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(target)
        .map_err(|e| format!("Failed to inspect path for reveal: {e}"))?;
    if meta.file_type().is_symlink() {
        return Err(String::from("Symbolic links cannot be revealed"));
    }

    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("open");
        if meta.is_file() {
            cmd.arg("-R");
        }
        cmd.arg(target);
        spawn_detached(&mut cmd, "Finder")?;
    }

    #[cfg(target_os = "windows")]
    {
        let display_target =
            PathBuf::from(strip_windows_verbatim_prefix(&target.to_string_lossy()));
        let mut cmd = Command::new("explorer");
        if meta.is_file() {
            cmd.arg("/select,").arg(&display_target);
        } else {
            cmd.arg(&display_target);
        }
        spawn_detached(&mut cmd, "File Explorer")?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if try_reveal_via_dbus(target) {
            return Ok(());
        }
        let open_dir = if meta.is_dir() {
            target
        } else {
            target
                .parent()
                .ok_or_else(|| String::from("Target has no parent directory"))?
        };
        let mut cmd = Command::new("xdg-open");
        cmd.arg(open_dir);
        spawn_detached(&mut cmd, "file manager")?;
    }

    Ok(())
}

const MAX_EXTERNAL_URL_LEN: usize = 4096;

fn validate_external_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(String::from("URL cannot be empty"));
    }
    if trimmed.len() > MAX_EXTERNAL_URL_LEN {
        return Err(String::from("URL is too long"));
    }
    if trimmed.starts_with('-')
        || trimmed
            .chars()
            .any(|ch| ch.is_control() || ch.is_whitespace() || ch == '"')
    {
        return Err(String::from("URL contains invalid characters"));
    }

    let lower = trimmed.to_ascii_lowercase();
    let allowed = if let Some(rest) = lower.strip_prefix("https://") {
        !rest.is_empty() && !rest.starts_with('/')
    } else if let Some(rest) = lower.strip_prefix("http://") {
        !rest.is_empty() && !rest.starts_with('/')
    } else if let Some(rest) = lower.strip_prefix("mailto:") {
        !rest.is_empty()
    } else {
        false
    };

    if !allowed {
        return Err(String::from(
            "Only http://, https://, and mailto: links can be opened",
        ));
    }

    Ok(trimmed.to_owned())
}

fn open_url_in_os(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("open");
        cmd.arg(url);
        spawn_detached(&mut cmd, "URL")?;
    }

    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("rundll32");
        cmd.args(["url.dll,FileProtocolHandler", url]);
        spawn_detached(&mut cmd, "URL")?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let mut cmd = Command::new("xdg-open");
        cmd.arg(url);
        spawn_detached(&mut cmd, "URL")?;
    }

    Ok(())
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let clean = validate_external_url(&url)?;
    open_url_in_os(&clean)
}

const GITHUB_RELEASES_API_URL: &str =
    "https://api.github.com/repos/mebektas/inktine/releases/latest";
const GITHUB_RELEASES_URL_PREFIX: &str = "https://github.com/mebektas/inktine/releases/";
const GITHUB_RELEASES_FALLBACK_URL: &str = "https://github.com/mebektas/inktine/releases/latest";

fn format_display_version(raw: &str) -> String {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let parts: Vec<&str> = trimmed.split('.').collect();
    if parts.len() == 3 && parts[2] == "0" {
        format!("{}.{}", parts[0], parts[1])
    } else {
        trimmed.to_owned()
    }
}

fn parse_version_tuple(raw: &str) -> Option<(u64, u64, u64)> {
    let core = raw
        .trim()
        .trim_start_matches(['v', 'V'])
        .split(['-', '+'])
        .next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_version_tuple(current), parse_version_tuple(latest)) {
        (Some(cur), Some(lat)) => lat > cur,
        _ => false,
    }
}

fn parse_github_release_response(
    current_version: &str,
    body: &str,
) -> Result<UpdateCheckResult, String> {
    let parsed: serde_json::Value =
        serde_json::from_str(body).map_err(|e| format!("Invalid release metadata: {e}"))?;
    let tag_name = parsed
        .get("tag_name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| String::from("Release metadata missing tag_name"))?;
    let raw_url = parsed
        .get("html_url")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let release_url = if raw_url.starts_with(GITHUB_RELEASES_URL_PREFIX) {
        raw_url.to_owned()
    } else {
        String::from(GITHUB_RELEASES_FALLBACK_URL)
    };

    Ok(UpdateCheckResult {
        current_version: format_display_version(current_version),
        latest_version: format_display_version(tag_name),
        update_available: is_newer_version(current_version, tag_name),
        release_url,
    })
}

#[cfg(target_os = "windows")]
fn configure_hidden_curl(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(target_os = "windows"))]
fn configure_hidden_curl(_cmd: &mut Command) {}

fn fetch_latest_release_metadata() -> Result<UpdateCheckResult, String> {
    let mut cmd = Command::new("curl");
    cmd.args([
        "-fsSL",
        "--max-time",
        "8",
        "--max-filesize",
        "262144",
        "-H",
        "Accept: application/vnd.github+json",
        "-H",
        "User-Agent: inktine-updater",
        GITHUB_RELEASES_API_URL,
    ])
    .stdin(Stdio::null());
    configure_hidden_curl(&mut cmd);

    let output = cmd
        .output()
        .map_err(|_| String::from("Could not run curl to check for updates"))?;
    if !output.status.success() {
        return Err(String::from("Update check failed (offline or GitHub unreachable)"));
    }
    let body = String::from_utf8(output.stdout)
        .map_err(|_| String::from("Update response was not valid UTF-8"))?;
    parse_github_release_response(env!("CARGO_PKG_VERSION"), &body)
}

#[tauri::command]
pub async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    tauri::async_runtime::spawn_blocking(fetch_latest_release_metadata)
        .await
        .map_err(|e| format!("Update check task failed: {e}"))?
}

#[tauri::command]
pub async fn reveal_in_file_manager(
    state: State<'_, AppState>,
    rel_path: String,
) -> Result<(), String> {
    let vault_root = require_vault_root(&state)?;
    let target = resolve_reveal_target(&vault_root, &rel_path)?;
    tauri::async_runtime::spawn_blocking(move || open_path_in_file_manager(&target))
        .await
        .map_err(|e| format!("Reveal task failed: {e}"))?
}

fn get_entry_absolute_path_in_vault(vault_root: &Path, rel_path: &str) -> Result<String, String> {
    let target = resolve_existing_path(vault_root, rel_path)?;
    Ok(strip_windows_verbatim_prefix(&target.to_string_lossy()))
}

#[tauri::command]
pub fn get_entry_absolute_path(
    state: State<'_, AppState>,
    rel_path: String,
) -> Result<String, String> {
    let vault_root = require_vault_root(&state)?;
    get_entry_absolute_path_in_vault(&vault_root, &rel_path)
}

#[tauri::command]
pub fn read_vault_settings(state: State<'_, AppState>) -> Result<VaultSettings, String> {
    let vault_root = require_vault_root(&state)?;
    load_vault_settings(&vault_root)
}

#[tauri::command]
pub fn write_vault_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: VaultSettings,
) -> Result<VaultSettings, String> {
    let vault_root = require_vault_root(&state)?;
    let prev = load_vault_settings(&vault_root).unwrap_or_default();
    let saved = save_vault_settings(&vault_root, &settings)?;
    if saved.excluded_folders != prev.excluded_folders
        || saved.show_hidden_files != prev.show_hidden_files
    {
        if let Ok(mut idx) = state.vault_index.lock() {
            idx.clear();
        }
        start_vault_watcher(&app, &state, &vault_root);
    }
    Ok(saved)
}

#[tauri::command]
pub fn load_bookmarks(state: State<'_, AppState>) -> Result<VaultBookmarks, String> {
    let vault_root = require_vault_root(&state)?;
    load_vault_bookmarks(&vault_root)
}

#[tauri::command]
pub fn save_bookmarks(
    state: State<'_, AppState>,
    bookmarks: VaultBookmarks,
) -> Result<VaultBookmarks, String> {
    let vault_root = require_vault_root(&state)?;
    save_vault_bookmarks(&vault_root, &bookmarks, Some(&state.self_writes))
}

#[tauri::command]
pub async fn scan_vault_spotlight_index(
    state: State<'_, AppState>,
) -> Result<VaultSpotlightIndex, String> {
    let vault_root = require_vault_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let settings = load_vault_settings(&vault_root).unwrap_or_default();
        scan_vault_spotlight_index_in_vault(&vault_root, &settings)
    })
    .await
    .map_err(|e| format!("Failed to scan vault spotlight index: {e}"))
}

#[tauri::command]
pub async fn scan_spotlight_file_tags(
    state: State<'_, AppState>,
    relative_path: String,
) -> Result<Vec<String>, String> {
    let vault_root = require_vault_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        scan_spotlight_file_tags_in_vault(&vault_root, &relative_path)
    })
    .await
    .map_err(|e| format!("Failed to scan file tags: {e}"))?
}

#[tauri::command]
pub async fn search_vault(
    state: State<'_, AppState>,
    query: VaultSearchQuery,
) -> Result<VaultSearchResponse, String> {
    let vault_root = require_vault_root(&state)?;
    let vault_index = Arc::clone(&state.vault_index);
    tauri::async_runtime::spawn_blocking(move || {
        let settings = load_vault_settings(&vault_root).unwrap_or_default();
        let mut idx = vault_index
            .lock()
            .map_err(|_| String::from("Vault index lock poisoned"))?;
        idx.ensure_initialized(&vault_root, &settings);
        idx.search(&query)
    })
    .await
    .map_err(|e| format!("Search task failed: {e}"))?
}

#[tauri::command]
pub async fn get_note_backlinks(
    state: State<'_, AppState>,
    relative_path: String,
    include_unlinked: Option<bool>,
) -> Result<NoteBacklinksResponse, String> {
    let vault_root = require_vault_root(&state)?;
    let vault_index = Arc::clone(&state.vault_index);
    tauri::async_runtime::spawn_blocking(move || {
        let settings = load_vault_settings(&vault_root).unwrap_or_default();
        let mut idx = vault_index
            .lock()
            .map_err(|_| String::from("Vault index lock poisoned"))?;
        idx.ensure_initialized(&vault_root, &settings);
        Ok(idx.backlinks(&relative_path, include_unlinked.unwrap_or(false)))
    })
    .await
    .map_err(|e| format!("Backlinks task failed: {e}"))?
}

#[tauri::command]
pub async fn get_vault_tags(
    state: State<'_, AppState>,
) -> Result<Vec<TagCountEntry>, String> {
    let vault_root = require_vault_root(&state)?;
    let vault_index = Arc::clone(&state.vault_index);
    tauri::async_runtime::spawn_blocking(move || {
        let settings = load_vault_settings(&vault_root).unwrap_or_default();
        let mut idx = vault_index
            .lock()
            .map_err(|_| String::from("Vault index lock poisoned"))?;
        idx.ensure_initialized(&vault_root, &settings);
        Ok(idx.list_tags())
    })
    .await
    .map_err(|e| format!("Vault tags task failed: {e}"))?
}

#[tauri::command]
pub async fn get_wikilink_candidates(
    state: State<'_, AppState>,
) -> Result<Vec<WikilinkCandidate>, String> {
    let vault_root = require_vault_root(&state)?;
    let vault_index = Arc::clone(&state.vault_index);
    tauri::async_runtime::spawn_blocking(move || {
        let settings = load_vault_settings(&vault_root).unwrap_or_default();
        let mut idx = vault_index
            .lock()
            .map_err(|_| String::from("Vault index lock poisoned"))?;
        idx.ensure_initialized(&vault_root, &settings);
        Ok(idx.wikilink_candidates())
    })
    .await
    .map_err(|e| format!("Wikilink candidates task failed: {e}"))?
}

#[tauri::command]
pub async fn get_vault_graph(
    state: State<'_, AppState>,
    center_path: Option<String>,
    depth: Option<u8>,
    include_orphans: Option<bool>,
    tag_filter: Option<String>,
    query_filter: Option<String>,
) -> Result<VaultGraphData, String> {
    let vault_root = require_vault_root(&state)?;
    let vault_index = Arc::clone(&state.vault_index);
    tauri::async_runtime::spawn_blocking(move || {
        let settings = load_vault_settings(&vault_root).unwrap_or_default();
        let mut idx = vault_index
            .lock()
            .map_err(|_| String::from("Vault index lock poisoned"))?;
        idx.ensure_initialized(&vault_root, &settings);
        Ok(idx.graph(
            center_path.as_deref(),
            depth.unwrap_or(1),
            include_orphans.unwrap_or(true),
            tag_filter.as_deref(),
            query_filter.as_deref(),
        ))
    })
    .await
    .map_err(|e| format!("Vault graph task failed: {e}"))?
}

fn normalize_rewrite_wikilinks_paths(
    from_relative_path: &str,
    to_relative_path: &str,
) -> Result<(String, String), String> {
    let from_norm = format_rel_path(&parse_safe_relative_components(from_relative_path)?);
    let to_norm = format_rel_path(&parse_safe_relative_components(to_relative_path)?);
    Ok((from_norm, to_norm))
}

#[tauri::command]
pub async fn rewrite_wikilinks_for_move(
    state: State<'_, AppState>,
    from_relative_path: String,
    to_relative_path: String,
) -> Result<WikilinkRewriteResult, String> {
    let vault_root = require_vault_root(&state)?;
    let (from_norm, to_norm) =
        normalize_rewrite_wikilinks_paths(&from_relative_path, &to_relative_path)?;
    let self_writes = Arc::clone(&state.self_writes);
    let vault_index = Arc::clone(&state.vault_index);
    tauri::async_runtime::spawn_blocking(move || {
        let settings = load_vault_settings(&vault_root).unwrap_or_default();
        let mut idx = vault_index
            .lock()
            .map_err(|_| String::from("Vault index lock poisoned"))?;
        idx.ensure_initialized(&vault_root, &settings);
        idx.rewrite_wikilinks_for_move(
            &vault_root,
            &from_norm,
            &to_norm,
            Some(self_writes.as_ref()),
        )
    })
    .await
    .map_err(|e| format!("Wikilink rewrite task failed: {e}"))?
}

#[tauri::command]
pub async fn get_inksync_status(state: State<'_, AppState>) -> Result<InksyncStatus, String> {
    let vault_root = require_vault_root(&state)?;
    let secrets = Arc::clone(&state.inksync_secrets);
    tauri::async_runtime::spawn_blocking(move || inksync::get_inksync_status(&vault_root, &secrets))
        .await
        .map_err(|e| format!("Inksync status task failed: {e}"))?
}

#[tauri::command]
pub async fn setup_and_sync_inksync(
    app: AppHandle,
    state: State<'_, AppState>,
    request: InksyncSetupRequest,
) -> Result<InksyncRunResult, String> {
    let vault_root = require_vault_root(&state)?;
    let sync_lock = Arc::clone(&state.inksync_lock);
    let secrets = Arc::clone(&state.inksync_secrets);
    let self_writes = Arc::clone(&state.self_writes);
    let vault_index = Arc::clone(&state.vault_index);
    let vault_root_for_watcher = vault_root.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        let _guard = sync_lock
            .try_lock()
            .map_err(|_| String::from("Inksync is already running"))?;
        let res = inksync::setup_and_sync_inksync(&vault_root, request, &secrets, &self_writes)?;
        if (!res.pulled_files.is_empty() || !res.deleted_local_files.is_empty())
            && let Ok(mut idx) = vault_index.lock()
        {
            idx.clear();
        }
        Ok::<InksyncRunResult, String>(res)
    })
    .await
    .map_err(|e| format!("Inksync setup task failed: {e}"))??;

    if result.vault_settings_changed {
        start_vault_watcher(&app, &state, &vault_root_for_watcher);
    }

    Ok(result)
}

#[tauri::command]
pub async fn sync_now_inksync(
    app: AppHandle,
    state: State<'_, AppState>,
    passphrase: Option<String>,
    remember_passphrase: Option<bool>,
) -> Result<InksyncRunResult, String> {
    let vault_root = require_vault_root(&state)?;
    let sync_lock = Arc::clone(&state.inksync_lock);
    let secrets = Arc::clone(&state.inksync_secrets);
    let self_writes = Arc::clone(&state.self_writes);
    let vault_index = Arc::clone(&state.vault_index);
    let vault_root_for_watcher = vault_root.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        let _guard = sync_lock
            .try_lock()
            .map_err(|_| String::from("Inksync is already running"))?;
        let res = inksync::sync_now_inksync(
            &vault_root,
            passphrase,
            remember_passphrase,
            &secrets,
            &self_writes,
        )?;
        if (!res.pulled_files.is_empty() || !res.deleted_local_files.is_empty())
            && let Ok(mut idx) = vault_index.lock()
        {
            idx.clear();
        }
        Ok::<InksyncRunResult, String>(res)
    })
    .await
    .map_err(|e| format!("Inksync task failed: {e}"))??;

    if result.vault_settings_changed {
        start_vault_watcher(&app, &state, &vault_root_for_watcher);
    }

    Ok(result)
}

#[tauri::command]
pub async fn update_inksync_preferences(
    state: State<'_, AppState>,
    patch: InksyncPreferencesPatch,
) -> Result<InksyncStatus, String> {
    let vault_root = require_vault_root(&state)?;
    let secrets = Arc::clone(&state.inksync_secrets);
    tauri::async_runtime::spawn_blocking(move || {
        inksync::update_inksync_preferences(&vault_root, patch, &secrets)
    })
    .await
    .map_err(|e| format!("Inksync preferences update failed: {e}"))?
}

#[tauri::command]
pub async fn forget_inksync_passphrase(state: State<'_, AppState>) -> Result<InksyncStatus, String> {
    let vault_root = require_vault_root(&state)?;
    let secrets = Arc::clone(&state.inksync_secrets);
    tauri::async_runtime::spawn_blocking(move || {
        inksync::forget_inksync_passphrase(&vault_root, &secrets)
    })
    .await
    .map_err(|e| format!("Failed to forget Inksync passphrase: {e}"))?
}

#[tauri::command]
pub async fn disconnect_inksync(state: State<'_, AppState>) -> Result<InksyncStatus, String> {
    let vault_root = require_vault_root(&state)?;
    let sync_lock = Arc::clone(&state.inksync_lock);
    let secrets = Arc::clone(&state.inksync_secrets);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = sync_lock
            .try_lock()
            .map_err(|_| String::from("Wait for the active Inksync cycle to finish before disconnecting"))?;
        inksync::disconnect_inksync(&vault_root, &secrets)
    })
    .await
    .map_err(|e| format!("Failed to disconnect Inksync: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("inktine-cmd-test-{label}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::canonicalize(dir).unwrap()
    }

    #[test]
    fn create_vault_dir_in_parent_creates_folder_and_rejects_bad_or_existing_names() {
        let parent = make_temp_dir("create-vault");

        let created = create_vault_dir_in_parent(&parent, "  My New Vault  ").unwrap();
        assert!(created.is_dir());
        assert_eq!(
            created.file_name().and_then(|n| n.to_str()),
            Some("My New Vault")
        );

        // Duplicate name in same parent must fail without overwriting.
        let dup_err = create_vault_dir_in_parent(&parent, "My New Vault").unwrap_err();
        assert!(dup_err.contains("already exists"));

        // Invalid / traversal / reserved / dotfile names must be rejected.
        assert!(create_vault_dir_in_parent(&parent, "").is_err());
        assert!(create_vault_dir_in_parent(&parent, "../escape").is_err());
        assert!(create_vault_dir_in_parent(&parent, "a/b").is_err());
        assert!(create_vault_dir_in_parent(&parent, ".inktine").is_err());
        assert!(create_vault_dir_in_parent(&parent, ".git").is_err());
        assert!(create_vault_dir_in_parent(&parent, ".hidden").is_err());
        assert!(create_vault_dir_in_parent(&parent, "CON").is_err());

        let _ = fs::remove_dir_all(&parent);
    }

    #[test]
    fn normalize_rewrite_wikilinks_paths_rejects_traversal_and_meta_dir() {
        assert_eq!(
            normalize_rewrite_wikilinks_paths("notes/a.md", "archive/b.md").unwrap(),
            (String::from("notes/a.md"), String::from("archive/b.md"))
        );
        assert!(normalize_rewrite_wikilinks_paths("../a.md", "b.md").is_err());
        assert!(normalize_rewrite_wikilinks_paths("a.md", "../b.md").is_err());
        assert!(normalize_rewrite_wikilinks_paths(".inktine/a.md", "b.md").is_err());
        assert!(normalize_rewrite_wikilinks_paths("a.md", ".inktine/b.md").is_err());
    }

    #[test]
    fn collect_tree_respects_max_depth_and_skips_inktine_and_symlinks() {
        let root = make_temp_dir("tree");
        fs::create_dir_all(root.join(".inktine")).unwrap();
        fs::write(root.join(".inktine/settings.json"), "{}").unwrap();
        fs::write(root.join("alpha.md"), "a").unwrap();

        let mut deep = root.clone();
        for i in 0..=MAX_TREE_DEPTH + 2 {
            deep = deep.join(format!("d{i}"));
        }
        fs::create_dir_all(&deep).unwrap();
        fs::write(deep.join("too_deep.md"), "deep").unwrap();

        #[cfg(unix)]
        {
            let outside = make_temp_dir("tree-outside");
            fs::write(outside.join("leak.md"), "leak").unwrap();
            std::os::unix::fs::symlink(outside.join("leak.md"), root.join("sym.md")).unwrap();
            let _ = fs::remove_dir_all(&outside);
        }

        let tree = collect_tree(&root, &[], 0, SortOrder::NameAsc, false, false, &[]).unwrap();
        assert!(!tree.iter().any(|n| n.name == ".inktine"));
        assert!(!tree.iter().any(|n| n.name == "sym.md"));
        assert!(tree.iter().any(|n| n.name == "alpha.md"));

        // Walk down tree to ensure depth stops at MAX_TREE_DEPTH
        let mut cursor = &tree;
        let mut depth = 0;
        while let Some(folder) = cursor.iter().find(|n| n.kind == NodeKind::Folder) {
            depth += 1;
            cursor = folder.children.as_ref().unwrap();
            if cursor.is_empty() {
                break;
            }
        }
        assert!(depth <= MAX_TREE_DEPTH);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn remove_dir_safe_removes_nested_regular_files() {
        let root = make_temp_dir("rm-safe");
        let folder = root.join("sub");
        fs::create_dir_all(folder.join("inner")).unwrap();
        fs::write(folder.join("inner/note.md"), "hi").unwrap();

        remove_dir_safe(&folder, 0).unwrap();
        assert!(!folder.exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn remove_dir_safe_preserves_all_files_when_symlink_present() {
        let root = make_temp_dir("rm-safe-symlink-prescan");
        let outside = make_temp_dir("rm-safe-outside");
        let outside_file = outside.join("target.md");
        fs::write(&outside_file, "outside").unwrap();

        let folder = root.join("sub");
        fs::create_dir_all(folder.join("nested")).unwrap();
        let file_a = folder.join("a.md");
        let file_b = folder.join("nested/b.md");
        fs::write(&file_a, "keep-a").unwrap();
        fs::write(&file_b, "keep-b").unwrap();
        std::os::unix::fs::symlink(&outside_file, folder.join("nested/z_link.md")).unwrap();

        let err = remove_dir_safe(&folder, 0).unwrap_err();
        assert!(err.contains("symbolic links"));
        assert!(file_a.exists());
        assert!(file_b.exists());
        assert!(outside_file.exists());

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn remove_dir_safe_preserves_all_files_when_depth_exceeded() {
        let root = make_temp_dir("rm-safe-depth-prescan");
        let folder = root.join("sub");
        fs::create_dir_all(&folder).unwrap();
        let keep_file = folder.join("keep.md");
        fs::write(&keep_file, "must survive").unwrap();

        let mut deep = folder.clone();
        for i in 0..=MAX_TREE_DEPTH {
            deep = deep.join(format!("d{i}"));
        }
        fs::create_dir_all(&deep).unwrap();
        fs::write(deep.join("leaf.md"), "deep").unwrap();

        let err = remove_dir_safe(&folder, 0).unwrap_err();
        assert!(err.contains("maximum allowed depth"));
        assert!(keep_file.exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn collect_tree_hides_inktine_only_at_root_and_tolerates_unreadable_subdir() {
        let root = make_temp_dir("tree-nested-inktine");
        fs::create_dir_all(root.join(".inktine")).unwrap();
        fs::write(root.join(".inktine/settings.json"), "{}").unwrap();
        fs::create_dir_all(root.join("notes/.inktine")).unwrap();
        fs::write(root.join("notes/.inktine/nested.md"), "ok").unwrap();
        fs::write(root.join("visible.md"), "v").unwrap();

        #[cfg(unix)]
        let locked_dir = {
            use std::os::unix::fs::PermissionsExt;
            let locked = root.join("locked");
            fs::create_dir_all(locked.join("inner")).unwrap();
            fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
            locked
        };

        let tree = collect_tree(&root, &[], 0, SortOrder::NameAsc, true, false, &[]).unwrap();
        assert!(!tree.iter().any(|n| n.name == ".inktine"));
        assert!(tree.iter().any(|n| n.name == "visible.md"));

        let notes = tree.iter().find(|n| n.name == "notes").unwrap();
        let notes_children = notes.children.as_ref().unwrap();
        assert!(notes_children.iter().any(|n| n.name == ".inktine"));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert!(tree.iter().any(|n| n.name == "locked"));
            let _ = fs::set_permissions(&locked_dir, fs::Permissions::from_mode(0o755));
        }

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn collect_tree_hides_dotfiles_by_default_and_always_hides_inktine() {
        let root = make_temp_dir("tree-hidden-files");
        fs::create_dir_all(root.join(".inktine")).unwrap();
        fs::write(root.join(".inktine/settings.json"), "{}").unwrap();
        fs::write(root.join(".inktine-tmp-123"), "tmp").unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".git/HEAD"), "ref: refs/heads/main").unwrap();
        fs::write(root.join(".env"), "SECRET=1").unwrap();
        fs::write(root.join("note.md"), "# Note").unwrap();

        let default_tree = collect_tree(&root, &[], 0, SortOrder::NameAsc, false, false, &[]).unwrap();
        assert_eq!(default_tree.len(), 1);
        assert_eq!(default_tree[0].name, "note.md");

        let shown_tree = collect_tree(&root, &[], 0, SortOrder::NameAsc, true, false, &[]).unwrap();
        assert!(!shown_tree.iter().any(|n| n.name == ".inktine"));
        assert!(!shown_tree.iter().any(|n| n.name.starts_with(".inktine-tmp-")));
        assert!(shown_tree.iter().any(|n| n.name == ".git"));
        assert!(shown_tree.iter().any(|n| n.name == ".env"));
        assert!(shown_tree.iter().any(|n| n.name == "note.md"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rename_entry_rejects_moving_directory_into_itself() {
        let root = make_temp_dir("rename-self");
        fs::create_dir_all(root.join("folder/sub")).unwrap();
        fs::write(root.join("folder/note.md"), "hello").unwrap();

        let err = rename_entry_in_vault(&root, "folder", "folder/sub/moved").unwrap_err();
        assert!(err.contains("into itself"));

        let err_nested = rename_entry_in_vault(&root, "folder", "folder/new-child").unwrap_err();
        assert!(err_nested.contains("into itself"));
        assert!(root.join("folder/note.md").exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rename_entry_supports_case_only_rename_and_rejects_distinct_collision() {
        let root = make_temp_dir("rename-case");
        fs::create_dir_all(root.join("docs")).unwrap();
        fs::write(root.join("docs/note.md"), "content").unwrap();

        let renamed = rename_entry_in_vault(&root, "docs/note.md", "docs/Note.md").unwrap();
        assert_eq!(renamed, "docs/Note.md");
        assert_eq!(fs::read_to_string(root.join("docs/Note.md")).unwrap(), "content");

        // Exercise the two-step temp-staging helper directly (used on case-insensitive FS).
        rename_via_temp(
            &root.join("docs/Note.md"),
            &root.join("docs/NOTE.md"),
            &root.join("docs"),
        )
        .unwrap();
        assert_eq!(fs::read_to_string(root.join("docs/NOTE.md")).unwrap(), "content");
        let leftovers: Vec<_> = fs::read_dir(root.join("docs"))
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().starts_with(".inktine-tmp-"))
            .collect();
        assert!(leftovers.is_empty());

        // Distinct file collision must still fail.
        fs::write(root.join("docs/other.md"), "other").unwrap();
        let err = rename_entry_in_vault(&root, "docs/NOTE.md", "docs/other.md").unwrap_err();
        assert_eq!(err, "Target already exists");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn settings_updates_propagate_io_errors_without_wiping_last_vault_path() {
        use crate::security::MAX_SETTINGS_BYTES;
        use crate::settings::{load_app_settings_from, save_app_settings_to};

        let root = make_temp_dir("settings-io-guard");
        let settings_path = root.join("settings.json");

        // Happy path: merging UI settings keeps `last_vault_path` intact on disk.
        let initial = AppSettings {
            last_vault_path: Some(String::from("/my/vault")),
            zoom_level: 1.0,
            ..AppSettings::default()
        };
        save_app_settings_to(&settings_path, &initial).unwrap();

        let frontend_view = merge_app_settings_with(
            || load_app_settings_from(&settings_path),
            |next| save_app_settings_to(&settings_path, next),
            AppSettings {
                zoom_level: 1.25,
                sidebar_open: false,
                ..AppSettings::default()
            },
        )
        .unwrap();
        assert_eq!(frontend_view.last_vault_path, None);
        assert_eq!(frontend_view.zoom_level, 1.25);

        let on_disk = load_app_settings_from(&settings_path).unwrap();
        assert_eq!(on_disk.last_vault_path.as_deref(), Some("/my/vault"));
        assert_eq!(on_disk.zoom_level, 1.25);

        // Real load error (oversized file -> Err from read_bounded_utf8) must NOT overwrite disk.
        let oversized = vec![b'x'; (MAX_SETTINGS_BYTES + 16) as usize];
        fs::write(&settings_path, &oversized).unwrap();

        assert!(merge_app_settings_with(
            || load_app_settings_from(&settings_path),
            |next| save_app_settings_to(&settings_path, next),
            AppSettings::default(),
        )
        .is_err());
        assert!(update_last_vault_path_with(
            || load_app_settings_from(&settings_path),
            |next| save_app_settings_to(&settings_path, next),
            Some(String::from("/other")),
        )
        .is_err());
        assert_eq!(fs::read(&settings_path).unwrap().len(), oversized.len());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn collect_tree_respects_excluded_folders_and_sort_orders() {
        let root = make_temp_dir("tree-excluded-sort");
        fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        fs::create_dir_all(root.join("archive/drafts")).unwrap();
        fs::create_dir_all(root.join("archive/keep")).unwrap();
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::write(root.join("alpha.md"), "a").unwrap();
        fs::write(root.join("zeta.md"), "z").unwrap();

        let excluded = vec![
            String::from("node_modules"),
            String::from("archive/drafts"),
        ];
        let asc = collect_tree(&root, &[], 0, SortOrder::NameAsc, false, false, &excluded).unwrap();
        assert!(!asc.iter().any(|n| n.name == "node_modules"));
        let archive = asc.iter().find(|n| n.name == "archive").unwrap();
        let archive_children = archive.children.as_ref().unwrap();
        assert!(!archive_children.iter().any(|n| n.name == "drafts"));
        assert!(archive_children.iter().any(|n| n.name == "keep"));

        let names_asc: Vec<&str> = asc.iter().map(|n| n.name.as_str()).collect();
        assert_eq!(names_asc, vec!["archive", "notes", "alpha.md", "zeta.md"]);

        let desc = collect_tree(&root, &[], 0, SortOrder::NameDesc, false, false, &excluded).unwrap();
        let names_desc: Vec<&str> = desc.iter().map(|n| n.name.as_str()).collect();
        assert_eq!(names_desc, vec!["notes", "archive", "zeta.md", "alpha.md"]);

        // Test modified ordering directly with controlled timestamps.
        let mut synthetic = vec![
            TreeNode {
                name: String::from("old.md"),
                relative_path: String::from("old.md"),
                kind: NodeKind::File,
                modified_ms: Some(1_000),
                children: None,
            },
            TreeNode {
                name: String::from("new.md"),
                relative_path: String::from("new.md"),
                kind: NodeKind::File,
                modified_ms: Some(5_000),
                children: None,
            },
            TreeNode {
                name: String::from("dir"),
                relative_path: String::from("dir"),
                kind: NodeKind::Folder,
                modified_ms: Some(2_000),
                children: Some(Vec::new()),
            },
        ];
        sort_tree_nodes(&mut synthetic, SortOrder::ModifiedDesc);
        assert_eq!(
            synthetic.iter().map(|n| n.name.as_str()).collect::<Vec<_>>(),
            vec!["dir", "new.md", "old.md"]
        );
        sort_tree_nodes(&mut synthetic, SortOrder::ModifiedAsc);
        assert_eq!(
            synthetic.iter().map(|n| n.name.as_str()).collect::<Vec<_>>(),
            vec!["dir", "old.md", "new.md"]
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn move_entry_moves_files_and_folders_and_blocks_unsafe_moves() {
        let root = make_temp_dir("move-entry");
        fs::create_dir_all(root.join("inbox")).unwrap();
        fs::create_dir_all(root.join("archive/sub")).unwrap();
        fs::write(root.join("inbox/todo.md"), "items").unwrap();
        fs::write(root.join("archive/taken.md"), "existing").unwrap();
        fs::write(root.join("taken.md"), "root copy").unwrap();

        let moved = move_entry_in_vault(&root, "inbox/todo.md", "archive").unwrap();
        assert_eq!(moved, "archive/todo.md");
        assert!(root.join("archive/todo.md").is_file());
        assert!(!root.join("inbox/todo.md").exists());

        // Move back to vault root with empty target_dir_rel_path
        let to_root = move_entry_in_vault(&root, "archive/todo.md", "").unwrap();
        assert_eq!(to_root, "todo.md");
        assert!(root.join("todo.md").is_file());

        // Collision rejected
        assert_eq!(
            move_entry_in_vault(&root, "taken.md", "archive").unwrap_err(),
            "Target already exists"
        );

        // Self/descendant move rejected
        assert!(move_entry_in_vault(&root, "archive", "archive/sub")
            .unwrap_err()
            .contains("into itself"));
        assert!(move_entry_in_vault(&root, "archive", "archive")
            .unwrap_err()
            .contains("into itself"));

        // .inktine and traversal rejected
        assert!(move_entry_in_vault(&root, ".inktine/settings.json", "inbox").is_err());
        assert!(move_entry_in_vault(&root, "todo.md", ".inktine").is_err());
        assert!(move_entry_in_vault(&root, "todo.md", "../outside").is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn duplicate_note_increments_suffix_and_blocks_dirs_and_inktine() {
        let root = make_temp_dir("dup-note");
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::write(root.join("notes/Ad.md"), "# Original").unwrap();

        let first = duplicate_note_in_vault(&root, "notes/Ad.md", None).unwrap();
        assert_eq!(first, "notes/Ad 1.md");
        assert_eq!(fs::read_to_string(root.join("notes/Ad 1.md")).unwrap(), "# Original");

        let second = duplicate_note_in_vault(&root, "notes/Ad.md", None).unwrap();
        assert_eq!(second, "notes/Ad 2.md");
        assert_eq!(fs::read_to_string(root.join("notes/Ad 2.md")).unwrap(), "# Original");

        assert!(duplicate_note_in_vault(&root, "notes", None).is_err());
        assert!(duplicate_note_in_vault(&root, ".inktine/settings.json", None).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn merge_notes_appends_atomically_and_trashes_source() {
        let root = make_temp_dir("merge-notes");
        fs::write(root.join("source.md"), "Second part").unwrap();
        fs::write(root.join("target.md"), "First part").unwrap();
        fs::create_dir_all(root.join("folder")).unwrap();

        let mut trashed: Option<PathBuf> = None;
        merge_notes_in_vault_with(&root, "source.md", "target.md", None, |p| {
            trashed = Some(p.to_path_buf());
            fs::remove_file(p).map_err(|e| e.to_string())
        })
        .unwrap();

        assert_eq!(
            fs::read_to_string(root.join("target.md")).unwrap(),
            "First part\n\nSecond part"
        );
        assert_eq!(trashed.as_deref(), Some(root.join("source.md").as_path()));
        assert!(!root.join("source.md").exists());

        // Self-merge and directory merge rejected
        assert!(merge_notes_in_vault_with(&root, "target.md", "target.md", None, |_| Ok(())).is_err());
        assert!(merge_notes_in_vault_with(&root, "folder", "target.md", None, |_| Ok(())).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn trash_and_reveal_enforce_vault_boundaries_and_symlinks() {
        let root = make_temp_dir("trash-reveal");
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(root.join("sub/note.md"), "hello").unwrap();

        assert_eq!(resolve_reveal_target(&root, "").unwrap(), root);
        assert_eq!(
            resolve_reveal_target(&root, "sub/note.md").unwrap(),
            root.join("sub/note.md")
        );
        assert!(resolve_reveal_target(&root, ".inktine").is_err());
        assert!(resolve_reveal_target(&root, "../outside").is_err());

        // Trash error propagates cleanly for UI fallback prompt
        let trash_err = trash_entry_in_vault_with(&root, "sub/note.md", |_| {
            Err(String::from("Simulated XDG trash failure"))
        })
        .unwrap_err();
        assert!(trash_err.contains("Simulated XDG trash failure"));
        assert!(root.join("sub/note.md").exists());

        // Explicit permanent delete removes the file
        delete_entry_permanently_in_vault(&root, "sub/note.md").unwrap();
        assert!(!root.join("sub/note.md").exists());

        #[cfg(unix)]
        {
            let outside = make_temp_dir("trash-outside");
            fs::write(outside.join("secret.md"), "nope").unwrap();
            std::os::unix::fs::symlink(outside.join("secret.md"), root.join("sub/link.md"))
                .unwrap();

            assert!(trash_entry_in_vault_with(&root, "sub", |_| Ok(())).is_err());
            assert!(resolve_reveal_target(&root, "sub/link.md").is_err());
            let _ = fs::remove_dir_all(&outside);
        }

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn window_state_persists_and_survives_frontend_settings_writes() {
        use crate::settings::{load_app_settings_from, save_app_settings_to};

        let root = make_temp_dir("window-state");
        let settings_path = root.join("settings.json");

        persist_window_state_with(
            || load_app_settings_from(&settings_path),
            |next| save_app_settings_to(&settings_path, next),
            Some((1440, 900)),
            Some(true),
        )
        .unwrap();

        let saved = load_app_settings_from(&settings_path).unwrap();
        assert_eq!(saved.window_width, Some(1440));
        assert_eq!(saved.window_height, Some(900));
        assert!(saved.window_maximized);

        // Frontend settings writes must not wipe window geometry or maximized state.
        let frontend = merge_app_settings_with(
            || load_app_settings_from(&settings_path),
            |next| save_app_settings_to(&settings_path, next),
            AppSettings {
                zoom_level: 1.1,
                ..AppSettings::default()
            },
        )
        .unwrap();
        assert_eq!(frontend.window_width, None);
        assert!(!frontend.window_maximized);

        let after_merge = load_app_settings_from(&settings_path).unwrap();
        assert_eq!(after_merge.window_width, Some(1440));
        assert_eq!(after_merge.window_height, Some(900));
        assert!(after_merge.window_maximized);
        assert_eq!(after_merge.zoom_level, 1.1);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn write_note_enforces_cas_expected_hash_and_records_self_write() {
        let root = make_temp_dir("write-cas");
        let note_path = root.join("draft.md");
        fs::write(&note_path, "v1").unwrap();
        let initial_hash = sha256_hex(b"v1");
        let registry = SelfWriteRegistry::default();

        // Matching expected_hash succeeds and records self-write suppression entry
        let ok_res = write_note_in_vault(&root, "draft.md", "v2", Some(&initial_hash), Some(&registry))
            .unwrap();
        assert!(!ok_res.conflict);
        assert_eq!(ok_res.hash, sha256_hex(b"v2"));
        assert!(registry.is_suppressed(&note_path, &ok_res.hash));

        // External edit changes file on disk; stale expected_hash returns conflict without overwriting
        fs::write(&note_path, "external edit").unwrap();
        let conflict_res =
            write_note_in_vault(&root, "draft.md", "local stale", Some(&ok_res.hash), Some(&registry))
                .unwrap();
        assert!(conflict_res.conflict);
        assert_eq!(conflict_res.hash, sha256_hex(b"external edit"));
        assert_eq!(fs::read_to_string(&note_path).unwrap(), "external edit");

        // Force write (`expected_hash: None` for Keep Mine) overwrites cleanly
        let force_res =
            write_note_in_vault(&root, "draft.md", "keep mine", None, Some(&registry)).unwrap();
        assert!(!force_res.conflict);
        assert_eq!(fs::read_to_string(&note_path).unwrap(), "keep mine");

        // Recreate restores externally deleted file
        fs::remove_file(&note_path).unwrap();
        let recreated = recreate_note_in_vault(&root, "draft.md", "restored", Some(&registry)).unwrap();
        assert!(!recreated.conflict);
        assert_eq!(fs::read_to_string(&note_path).unwrap(), "restored");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn restore_trashed_entry_rejects_conflicts_and_records_self_write() {
        let root = make_temp_dir("restore-trash");
        fs::create_dir_all(root.join("notes")).unwrap();
        let target = root.join("notes/hello.md");
        let registry = SelfWriteRegistry::default();

        // Successful restore writes back into vault and registers hash in SelfWriteRegistry
        let restored = restore_trashed_entry_in_vault_with(
            &root,
            "notes/hello.md",
            1700000000,
            Some(&registry),
            |dest, _| {
                fs::write(dest, "recovered content").map_err(|e| e.to_string())
            },
        )
        .unwrap();
        assert_eq!(restored, "notes/hello.md");
        assert!(registry.is_suppressed(&target, &sha256_hex(b"recovered content")));

        // Conflict: if a file already exists at destination, refuse overwrite
        let conflict = restore_trashed_entry_in_vault_with(
            &root,
            "notes/hello.md",
            1700000000,
            Some(&registry),
            |dest, _| fs::write(dest, "should not overwrite").map_err(|e| e.to_string()),
        );
        assert!(conflict.is_err());
        assert!(conflict.unwrap_err().contains("already exists"));
        assert_eq!(fs::read_to_string(&target).unwrap(), "recovered content");

        // Reject traversal and internal `.inktine` paths
        assert!(restore_trashed_entry_in_vault_with(
            &root,
            "../outside.md",
            0,
            Some(&registry),
            |_, _| Ok(()),
        )
        .is_err());
        assert!(restore_trashed_entry_in_vault_with(
            &root,
            ".inktine/settings.json",
            0,
            Some(&registry),
            |_, _| Ok(()),
        )
        .is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn validate_external_url_allows_safe_schemes_and_rejects_unsafe_ones() {
        assert_eq!(
            validate_external_url("  https://example.com/docs?a=1#top ").unwrap(),
            "https://example.com/docs?a=1#top"
        );
        assert_eq!(
            validate_external_url("http://localhost:8080").unwrap(),
            "http://localhost:8080"
        );
        assert_eq!(
            validate_external_url("MAILTO:team@example.com").unwrap(),
            "MAILTO:team@example.com"
        );

        assert!(validate_external_url("").is_err());
        assert!(validate_external_url("https://").is_err());
        assert!(validate_external_url("https:///etc/passwd").is_err());
        assert!(validate_external_url("file:///etc/passwd").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("data:text/html,hi").is_err());
        assert!(validate_external_url("https://example.com/a b").is_err());
        assert!(validate_external_url("https://example.com/\nfoo").is_err());
        assert!(validate_external_url("--help").is_err());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    #[test]
    fn unix_file_uri_percent_encodes_spaces_quotes_and_utf8() {
        let uri = percent_encode_unix_path_bytes("/tmp/my vault/not ö'1.md".as_bytes());
        assert_eq!(uri, "file:///tmp/my%20vault/not%20%C3%B6%271.md");
        assert_eq!(escape_gvariant_single_quoted("a'b\\c"), "a\\'b\\\\c");
    }

    #[test]
    fn save_attachment_and_read_binary_enforce_vault_safety_and_deduplicate() {
        let root = make_temp_dir("attachments");
        let registry = SelfWriteRegistry::default();

        let first =
            save_attachment_in_vault(&root, "Screen Shot (1).PNG", b"\x89PNG\r\n\x1a\nhello", Some(&registry))
                .unwrap();
        assert_eq!(first, "attachments/Screen Shot -1.png");

        // Second save with the same name allocates a `-1` suffix without overwriting
        let second =
            save_attachment_in_vault(&root, "Screen Shot (1).PNG", b"\x89PNG\r\n\x1a\nworld", Some(&registry))
                .unwrap();
        assert_eq!(second, "attachments/Screen Shot -1-1.png");

        let read_back = read_binary_file_in_vault(&root, &first).unwrap();
        assert_eq!(read_back, b"\x89PNG\r\n\x1a\nhello");
        assert!(registry.is_suppressed(&root.join(&first), &sha256_hex(&read_back)));

        // Disallowed extensions and empty payloads are rejected
        assert!(save_attachment_in_vault(&root, "evil.exe", b"mz", None).is_err());
        assert!(save_attachment_in_vault(&root, "index.html", b"<script>", None).is_err());
        assert!(save_attachment_in_vault(&root, "empty.png", b"", None).is_err());

        // Traversal, internal `.inktine`, and non-media extensions are rejected
        assert!(read_binary_file_in_vault(&root, "../secret.png").is_err());
        assert!(read_binary_file_in_vault(&root, ".inktine/settings.json").is_err());
        fs::write(root.join("secret.key"), b"private").unwrap();
        assert!(read_binary_file_in_vault(&root, "secret.key").is_err());

        // Reserved OS filenames fall back safely to `attachment.<ext>`
        let reserved = save_attachment_in_vault(&root, "CON.pdf", b"%PDF-1.7", None).unwrap();
        assert_eq!(reserved, "attachments/attachment.pdf");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn attachments_folder_is_hidden_by_default_and_unused_scan_preserves_referenced() {
        let root = make_temp_dir("unused-attachments");
        let used = save_attachment_in_vault(&root, "my diagram.png", b"png-data", None).unwrap();
        let orphan = save_attachment_in_vault(&root, "stale-shot.png", b"orphan-bytes", None).unwrap();
        fs::write(
            root.join("note.md"),
            "See ![](attachments/my%20diagram.png) for details.\n",
        )
        .unwrap();

        let hidden_tree =
            collect_tree(&root, &[], 0, SortOrder::NameAsc, false, false, &[]).unwrap();
        assert!(!hidden_tree.iter().any(|n| n.name == "attachments"));

        let visible_tree =
            collect_tree(&root, &[], 0, SortOrder::NameAsc, false, true, &[]).unwrap();
        assert!(visible_tree.iter().any(|n| n.name == "attachments"));

        let report = scan_unused_attachments_in_vault(&root, None).unwrap();
        assert_eq!(report.files.len(), 1);
        assert_eq!(report.files[0].relative_path, orphan);
        assert_eq!(report.total_bytes, b"orphan-bytes".len() as u64);
        assert!(!report.files.iter().any(|f| f.relative_path == used));

        // Newly created orphan is protected when a grace period is configured.
        let protected = scan_unused_attachments_in_vault(&root, Some(15)).unwrap();
        assert!(protected.files.is_empty());

        // Grace period of 0 minutes cleans immediately.
        let immediate = scan_unused_attachments_in_vault(&root, Some(0)).unwrap();
        assert_eq!(immediate.files.len(), 1);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn import_dropped_attachments_copies_valid_media_and_rejects_unsupported() {
        let vault_root = make_temp_dir("drop-vault");
        let external = make_temp_dir("drop-src");

        let img_src = external.join("chart.png");
        let pdf_src = external.join("manual.pdf");
        let bad_src = external.join("archive.zip");
        fs::write(&img_src, b"\x89PNG\r\n\x1a\nok").unwrap();
        fs::write(&pdf_src, b"%PDF-1.7\n").unwrap();
        fs::write(&bad_src, b"PK\x03\x04").unwrap();

        let registry = SelfWriteRegistry::default();
        let res = import_dropped_attachments_in_vault(
            &vault_root,
            &[img_src, pdf_src, bad_src],
            Some(&registry),
        );
        assert_eq!(
            res.saved_paths,
            vec![
                String::from("attachments/chart.png"),
                String::from("attachments/manual.pdf"),
            ]
        );
        assert_eq!(res.errors.len(), 1);
        assert!(res.errors[0].contains("Unsupported"));
        assert!(vault_root.join("attachments/chart.png").is_file());
        assert!(vault_root.join("attachments/manual.pdf").is_file());

        let _ = fs::remove_dir_all(&vault_root);
        let _ = fs::remove_dir_all(&external);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn parse_file_uris_handles_gnome_copied_files_and_percent_encoding() {
        let lines = vec![
            String::from("copy"),
            String::from("# comment"),
            String::from("file:///tmp/my%20doc%20%281%29.pdf"),
            String::from("file://localhost/tmp/photo.png"),
            String::from("https://example.com/ignored.png"),
        ];
        let parsed = parse_file_uris_to_paths(&lines);
        assert_eq!(
            parsed,
            vec![
                PathBuf::from("/tmp/my doc (1).pdf"),
                PathBuf::from("/tmp/photo.png"),
            ]
        );
    }

    #[test]
    fn parse_font_family_lines_deduplicates_sorts_and_sanitizes_injection() {
        let raw = "Ubuntu, DejaVu Sans\nubuntu\nFira Code; color: red\n  \nJetBrains Mono, Arial\n";
        let parsed = parse_font_family_lines(raw);
        assert_eq!(
            parsed,
            vec![
                String::from("Arial"),
                String::from("DejaVu Sans"),
                String::from("JetBrains Mono"),
                String::from("Ubuntu"),
            ]
        );
    }

    #[test]
    fn parse_clipboard_plain_paths_keeps_only_absolute_non_empty_lines() {
        let abs_one = std::env::temp_dir().join("inktine-clip-a.png");
        let abs_two = std::env::temp_dir().join("inktine-clip-b.pdf");
        let raw = format!(
            "\n  {}  \nrelative/ignored.png\n{}\n   \n",
            abs_one.display(),
            abs_two.display()
        );
        let parsed = parse_clipboard_plain_paths(&raw);
        assert_eq!(parsed, vec![abs_one, abs_two]);
    }

    #[test]
    fn get_entry_absolute_path_enforces_vault_boundary_and_rejects_meta() {
        let root = make_temp_dir("abs-path");
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::create_dir_all(root.join(".inktine")).unwrap();
        fs::write(root.join("notes/hello.md"), "# Hi").unwrap();
        fs::write(root.join(".inktine/settings.json"), "{}").unwrap();

        let ok = get_entry_absolute_path_in_vault(&root, "notes/hello.md").unwrap();
        assert_eq!(
            ok,
            strip_windows_verbatim_prefix(&root.join("notes/hello.md").to_string_lossy())
        );

        assert!(get_entry_absolute_path_in_vault(&root, "../outside.md").is_err());
        assert!(get_entry_absolute_path_in_vault(&root, ".inktine/settings.json").is_err());
        assert!(get_entry_absolute_path_in_vault(&root, "missing.md").is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn update_version_comparison_and_response_parsing_enforce_repo_url() {
        assert!(!is_newer_version("1.0.0", "v1.0"));
        assert!(!is_newer_version("1.0.0", "v1.0.0"));
        assert!(!is_newer_version("1.0.0", "v0.5.1"));
        assert!(is_newer_version("1.0.0", "v1.0.1"));
        assert!(is_newer_version("1.0.0", "v1.1"));
        assert!(is_newer_version("1.0.0", "v2.0"));

        let ok = parse_github_release_response(
            "1.0.0",
            r#"{"tag_name":"v1.1","html_url":"https://github.com/mebektas/inktine/releases/tag/v1.1"}"#,
        )
        .unwrap();
        assert_eq!(ok.current_version, "1.0");
        assert_eq!(ok.latest_version, "1.1");
        assert!(ok.update_available);
        assert_eq!(
            ok.release_url,
            "https://github.com/mebektas/inktine/releases/tag/v1.1"
        );

        let untrusted = parse_github_release_response(
            "1.0.0",
            r#"{"tag_name":"v1.0","html_url":"https://evil.example/phish"}"#,
        )
        .unwrap();
        assert!(!untrusted.update_available);
        assert_eq!(untrusted.release_url, GITHUB_RELEASES_FALLBACK_URL);
    }
}
