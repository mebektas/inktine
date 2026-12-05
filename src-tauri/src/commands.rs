use std::cmp::Ordering;
use std::fs::{self, OpenOptions};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::security::{
    atomic_write_file, parse_safe_relative_components, read_bounded_utf8, read_vault_css_snippets,
    resolve_existing_path, resolve_new_path, MAX_NOTE_BYTES, MAX_TREE_DEPTH, VAULT_META_DIR,
};
use crate::settings::{
    load_app_settings, load_keybindings, load_vault_layout, load_vault_settings, load_vault_theme,
    save_app_settings, save_keybindings, save_vault_layout, save_vault_settings, save_vault_theme,
};
use crate::state::{
    sanitize_zoom, AppSettings, AppState, CssSnippet, KeybindingsMap, NodeKind, SortOrder,
    TreeNode, VaultInfo, VaultLayout, VaultSettings, VaultTheme,
};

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
        ..settings
    };
    Ok(save(&next)?.for_frontend())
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

fn sort_tree_nodes(nodes: &mut [TreeNode], sort_order: SortOrder) {
    nodes.sort_by(|a, b| match sort_order {
        SortOrder::FoldersFirst => match (a.kind, b.kind) {
            (NodeKind::Folder, NodeKind::File) => Ordering::Less,
            (NodeKind::File, NodeKind::Folder) => Ordering::Greater,
            _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()).then_with(|| a.name.cmp(&b.name)),
        },
        SortOrder::Alphabetical => {
            a.name.to_lowercase().cmp(&b.name.to_lowercase()).then_with(|| a.name.cmp(&b.name))
        }
    });
}

fn collect_tree(
    dir: &Path,
    prefix_segments: &[String],
    depth: usize,
    sort_order: SortOrder,
    show_hidden_files: bool,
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

        // Always hide internal `.vaultn` at vault root and atomic temp files at any depth.
        if (depth == 0 && name.eq_ignore_ascii_case(VAULT_META_DIR))
            || name.starts_with(".vaultn-tmp-")
        {
            continue;
        }

        if !show_hidden_files && name.starts_with('.') {
            continue;
        }

        let mut segments = prefix_segments.to_vec();
        segments.push(name.to_owned());
        let relative_path = format_rel_path(&segments);

        if file_type.is_dir() {
            // A single unreadable subdirectory should not fail the entire vault tree.
            let children = collect_tree(
                &entry.path(),
                &segments,
                depth + 1,
                sort_order,
                show_hidden_files,
            )
            .unwrap_or_default();
            nodes.push(TreeNode {
                name: name.to_owned(),
                relative_path,
                kind: NodeKind::Folder,
                children: Some(children),
            });
        } else if file_type.is_file() {
            nodes.push(TreeNode {
                name: name.to_owned(),
                relative_path,
                kind: NodeKind::File,
                children: None,
            });
        }
    }

    sort_tree_nodes(&mut nodes, sort_order);
    Ok(nodes)
}

/// Read-only recursive pre-scan verifying depth bounds and absence of symlinks
/// before any file or directory is deleted, preventing partial deletions on failure.
fn validate_dir_for_removal(dir: &Path, depth: usize) -> Result<(), String> {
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
            validate_dir_for_removal(&path, depth + 1)?;
        } else if !entry_meta.is_file() {
            return Err(String::from("Refusing to delete directory containing unsupported entries"));
        }
    }

    Ok(())
}

fn remove_dir_recursive(dir: &Path, depth: usize) -> Result<(), String> {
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
            remove_dir_recursive(&path, depth + 1)?;
        } else if entry_meta.is_file() {
            fs::remove_file(&path).map_err(|e| format!("Failed to delete file: {e}"))?;
        } else {
            return Err(String::from("Refusing to delete directory containing unsupported entries"));
        }
    }

    fs::remove_dir(dir).map_err(|e| format!("Failed to remove directory: {e}"))
}

fn remove_dir_safe(dir: &Path, depth: usize) -> Result<(), String> {
    validate_dir_for_removal(dir, depth)?;
    remove_dir_recursive(dir, depth)
}

#[tauri::command]
pub fn get_app_state(app: AppHandle, state: State<'_, AppState>) -> Result<Option<VaultInfo>, String> {
    let settings = load_app_settings(&app).unwrap_or_default();
    let Some(last_path) = settings.last_vault_path else {
        let mut guard = state.lock_vault_root()?;
        *guard = None;
        return Ok(None);
    };

    let candidate = PathBuf::from(&last_path);
    let Ok(canonical) = canonicalize_vault_dir(&candidate) else {
        let mut guard = state.lock_vault_root()?;
        *guard = None;
        return Ok(None);
    };

    let info = VaultInfo {
        name: vault_name_from_path(&canonical),
    };
    let mut guard = state.lock_vault_root()?;
    *guard = Some(canonical);
    Ok(Some(info))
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
    let info = VaultInfo {
        name: vault_name_from_path(&canonical),
    };

    persist_last_vault_path(
        &app,
        &state,
        Some(canonical.to_string_lossy().into_owned()),
    )?;

    {
        let mut guard = state.lock_vault_root()?;
        *guard = Some(canonical);
    }

    Ok(Some(info))
}

#[tauri::command]
pub fn close_vault(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    persist_last_vault_path(&app, &state, None)?;
    let mut guard = state.lock_vault_root()?;
    *guard = None;
    Ok(())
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
pub fn read_keybindings(app: AppHandle) -> Result<KeybindingsMap, String> {
    Ok(load_keybindings(&app).unwrap_or_default())
}

#[tauri::command]
pub fn write_keybindings(
    app: AppHandle,
    state: State<'_, AppState>,
    bindings: KeybindingsMap,
) -> Result<KeybindingsMap, String> {
    let _io = state.lock_settings_io()?;
    save_keybindings(&app, &bindings)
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

#[tauri::command]
pub fn list_css_snippets(state: State<'_, AppState>) -> Result<Vec<CssSnippet>, String> {
    let vault_root = require_vault_root(&state)?;
    read_vault_css_snippets(&vault_root)
}

#[tauri::command]
pub fn list_vault_tree(state: State<'_, AppState>) -> Result<Vec<TreeNode>, String> {
    let vault_root = require_vault_root(&state)?;
    let vault_settings = load_vault_settings(&vault_root).unwrap_or_default();
    collect_tree(
        &vault_root,
        &[],
        0,
        vault_settings.sort_order,
        vault_settings.show_hidden_files,
    )
}

#[tauri::command]
pub fn read_note(state: State<'_, AppState>, relative_path: String) -> Result<String, String> {
    let vault_root = require_vault_root(&state)?;
    let target = resolve_existing_path(&vault_root, &relative_path)?;
    read_bounded_utf8(&target, MAX_NOTE_BYTES)
}

#[tauri::command]
pub fn write_note(
    state: State<'_, AppState>,
    relative_path: String,
    content: String,
) -> Result<(), String> {
    if content.len() as u64 > MAX_NOTE_BYTES {
        return Err(format!(
            "Note content exceeds maximum allowed size ({MAX_NOTE_BYTES} bytes)"
        ));
    }
    let vault_root = require_vault_root(&state)?;
    let target = resolve_existing_path(&vault_root, &relative_path)?;
    atomic_write_file(&target, content.as_bytes())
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

    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|e| format!("Failed to create note: {e}"))?;

    let name = segments
        .last()
        .cloned()
        .ok_or_else(|| String::from("Invalid note name"))?;

    Ok(TreeNode {
        name,
        relative_path: format_rel_path(&segments),
        kind: NodeKind::File,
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

    Ok(TreeNode {
        name,
        relative_path: format_rel_path(&segments),
        kind: NodeKind::Folder,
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
        let candidate = parent.join(format!(".vaultn-tmp-rename-{pid}-{nanos}-{seq}"));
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
pub fn rename_entry(
    state: State<'_, AppState>,
    from_relative_path: String,
    to_relative_path: String,
) -> Result<String, String> {
    let vault_root = require_vault_root(&state)?;
    rename_entry_in_vault(&vault_root, &from_relative_path, &to_relative_path)
}

#[tauri::command]
pub fn delete_entry(state: State<'_, AppState>, relative_path: String) -> Result<(), String> {
    let trimmed = relative_path.trim();
    if trimmed.is_empty() || trimmed == "." {
        return Err(String::from("Cannot delete vault root"));
    }

    let vault_root = require_vault_root(&state)?;
    let target = resolve_existing_path(&vault_root, &relative_path)?;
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

#[tauri::command]
pub fn read_vault_settings(state: State<'_, AppState>) -> Result<VaultSettings, String> {
    let vault_root = require_vault_root(&state)?;
    load_vault_settings(&vault_root)
}

#[tauri::command]
pub fn write_vault_settings(
    state: State<'_, AppState>,
    settings: VaultSettings,
) -> Result<VaultSettings, String> {
    let vault_root = require_vault_root(&state)?;
    save_vault_settings(&vault_root, &settings)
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
        let dir = std::env::temp_dir().join(format!("vaultn-cmd-test-{label}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::canonicalize(dir).unwrap()
    }

    #[test]
    fn collect_tree_respects_max_depth_and_skips_vaultn_and_symlinks() {
        let root = make_temp_dir("tree");
        fs::create_dir_all(root.join(".vaultn")).unwrap();
        fs::write(root.join(".vaultn/settings.json"), "{}").unwrap();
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

        let tree = collect_tree(&root, &[], 0, SortOrder::FoldersFirst, false).unwrap();
        assert!(!tree.iter().any(|n| n.name == ".vaultn"));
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
    fn collect_tree_hides_vaultn_only_at_root_and_tolerates_unreadable_subdir() {
        let root = make_temp_dir("tree-nested-vaultn");
        fs::create_dir_all(root.join(".vaultn")).unwrap();
        fs::write(root.join(".vaultn/settings.json"), "{}").unwrap();
        fs::create_dir_all(root.join("notes/.vaultn")).unwrap();
        fs::write(root.join("notes/.vaultn/nested.md"), "ok").unwrap();
        fs::write(root.join("visible.md"), "v").unwrap();

        #[cfg(unix)]
        let locked_dir = {
            use std::os::unix::fs::PermissionsExt;
            let locked = root.join("locked");
            fs::create_dir_all(locked.join("inner")).unwrap();
            fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
            locked
        };

        let tree = collect_tree(&root, &[], 0, SortOrder::FoldersFirst, true).unwrap();
        assert!(!tree.iter().any(|n| n.name == ".vaultn"));
        assert!(tree.iter().any(|n| n.name == "visible.md"));

        let notes = tree.iter().find(|n| n.name == "notes").unwrap();
        let notes_children = notes.children.as_ref().unwrap();
        assert!(notes_children.iter().any(|n| n.name == ".vaultn"));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert!(tree.iter().any(|n| n.name == "locked"));
            let _ = fs::set_permissions(&locked_dir, fs::Permissions::from_mode(0o755));
        }

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn collect_tree_hides_dotfiles_by_default_and_always_hides_vaultn() {
        let root = make_temp_dir("tree-hidden-files");
        fs::create_dir_all(root.join(".vaultn")).unwrap();
        fs::write(root.join(".vaultn/settings.json"), "{}").unwrap();
        fs::write(root.join(".vaultn-tmp-123"), "tmp").unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".git/HEAD"), "ref: refs/heads/main").unwrap();
        fs::write(root.join(".env"), "SECRET=1").unwrap();
        fs::write(root.join("note.md"), "# Note").unwrap();

        let default_tree = collect_tree(&root, &[], 0, SortOrder::FoldersFirst, false).unwrap();
        assert_eq!(default_tree.len(), 1);
        assert_eq!(default_tree[0].name, "note.md");

        let shown_tree = collect_tree(&root, &[], 0, SortOrder::FoldersFirst, true).unwrap();
        assert!(!shown_tree.iter().any(|n| n.name == ".vaultn"));
        assert!(!shown_tree.iter().any(|n| n.name.starts_with(".vaultn-tmp-")));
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
            .filter(|e| e.file_name().to_string_lossy().starts_with(".vaultn-tmp-"))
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
}
