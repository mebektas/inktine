use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use crate::inksync::keyring_store::InksyncSecretCache;
use crate::security::{is_valid_snippet_file_name, parse_safe_relative_components};
use crate::vault_index::VaultIndex;
use crate::watcher::{SelfWriteRegistry, VaultWatcherHandle};

pub const DEFAULT_ZOOM: f64 = 1.0;
pub const MIN_ZOOM: f64 = 0.75;
pub const MAX_ZOOM: f64 = 1.50;
pub const DEFAULT_PANEL_WIDTH: u32 = 260;
pub const MIN_PANEL_WIDTH: u32 = 180;
pub const MAX_PANEL_WIDTH: u32 = 520;
pub const MIN_WINDOW_WIDTH: u32 = 720;
pub const MIN_WINDOW_HEIGHT: u32 = 480;
pub const MAX_WINDOW_DIMENSION: u32 = 16_384;
pub const MAX_KEYBINDINGS: usize = 128;
pub const MAX_KEYBINDING_CHARS: usize = 64;
pub const MAX_ENABLED_SNIPPETS: usize = 64;
pub const MAX_RECENT_VAULTS: usize = 10;
pub const MAX_EXCLUDED_FOLDERS: usize = 128;
pub const MAX_EXCLUDED_FOLDER_CHARS: usize = 256;
pub const DEFAULT_ACCENT_COLOR: &str = "#3b82f6";
pub const DEFAULT_EDITOR_FONT_SIZE: u16 = 15;
pub const MIN_EDITOR_FONT_SIZE: u16 = 11;
pub const MAX_EDITOR_FONT_SIZE: u16 = 28;
pub const DEFAULT_EDITOR_LINE_HEIGHT: f64 = 1.7;
pub const MIN_EDITOR_LINE_HEIGHT: f64 = 1.2;
pub const MAX_EDITOR_LINE_HEIGHT: f64 = 2.2;
pub const DEFAULT_EDITOR_TAB_SIZE: u8 = 2;
pub const MIN_EDITOR_TAB_SIZE: u8 = 2;
pub const MAX_EDITOR_TAB_SIZE: u8 = 8;
pub const MAX_EDITOR_FONT_FAMILY_CHARS: usize = 120;
pub const LAYOUT_SCHEMA_VERSION: u32 = 1;
pub const BOOKMARKS_SCHEMA_VERSION: u32 = 2;
pub const MAX_BOOKMARKS: usize = 512;
pub const MAX_BOOKMARK_DEPTH: usize = 6;
pub const MAX_BOOKMARK_TITLE_CHARS: usize = 120;
pub const MAX_LAYOUT_DEPTH: usize = 8;
pub const MAX_LAYOUT_CHILDREN: usize = 12;
pub const MAX_TABS_PER_PANE: usize = 64;
pub const MAX_LAYOUT_ID_CHARS: usize = 64;
pub const MAX_LAYOUT_TITLE_CHARS: usize = 256;
pub const KNOWN_SIDEBAR_PANELS: &[&str] = &["explorer", "bookmarks", "inspector"];

const OS_DROP_TTL: Duration = Duration::from_secs(15);
const MAX_PENDING_OS_DROPS: usize = 8;

struct PendingOsDrop {
    paths: Vec<PathBuf>,
    created_at: Instant,
}

#[derive(Default)]
pub struct AppState {
    pub vault_root: Mutex<Option<PathBuf>>,
    /// Serializes read-modify-write cycles on files in `app_config_dir`.
    pub settings_io: Mutex<()>,
    /// Last observed non-maximized logical window size `(width, height)`.
    pub last_normal_window_size: Mutex<Option<(u32, u32)>>,
    /// Recent atomic writes performed by `inktine` used to suppress self-echo watcher events.
    pub self_writes: Arc<SelfWriteRegistry>,
    /// Active background filesystem watcher for the currently open vault.
    pub watcher: Mutex<Option<VaultWatcherHandle>>,
    /// Incremental in-memory vault index powering full-text search, wikilinks, backlinks, tags, and graph.
    pub vault_index: Arc<Mutex<VaultIndex>>,
    /// Serializes Inksync cycles so only one encrypted Git sync runs at a time.
    pub inksync_lock: Arc<Mutex<()>>,
    /// Zeroized in-memory session cache for Inksync passphrase / HTTPS token.
    pub inksync_secrets: Arc<InksyncSecretCache>,
    /// Short-lived OS-verified file drop payloads awaiting one-time consumption.
    pending_os_drops: Mutex<HashMap<String, PendingOsDrop>>,
    drop_seq: AtomicU64,
}

impl AppState {
    pub fn lock_vault_root(&self) -> Result<MutexGuard<'_, Option<PathBuf>>, String> {
        self.vault_root
            .lock()
            .map_err(|_| String::from("Internal state lock poisoned"))
    }

    pub fn lock_settings_io(&self) -> Result<MutexGuard<'_, ()>, String> {
        self.settings_io
            .lock()
            .map_err(|_| String::from("Internal settings lock poisoned"))
    }

    pub fn record_normal_window_size(&self, width: u32, height: u32) {
        if let Ok(mut guard) = self.last_normal_window_size.lock() {
            *guard = Some((
                width.clamp(MIN_WINDOW_WIDTH, MAX_WINDOW_DIMENSION),
                height.clamp(MIN_WINDOW_HEIGHT, MAX_WINDOW_DIMENSION),
            ));
        }
    }

    pub fn get_normal_window_size(&self) -> Option<(u32, u32)> {
        self.last_normal_window_size.lock().ok().and_then(|g| *g)
    }

    pub fn set_watcher(&self, next: Option<VaultWatcherHandle>) {
        if let Ok(mut guard) = self.watcher.lock() {
            // Dropping the old handle cleanly stops its background thread before storing the new one.
            *guard = None;
            *guard = next;
        }
    }

    pub fn stop_watcher(&self) {
        self.set_watcher(None);
    }

    pub fn register_os_drop(&self, paths: Vec<PathBuf>) -> String {
        let now = Instant::now();
        let seq = self.drop_seq.fetch_add(1, AtomicOrdering::Relaxed) + 1;
        let id = format!("drop-{seq}");
        if let Ok(mut guard) = self.pending_os_drops.lock() {
            guard.retain(|_, entry| now.saturating_duration_since(entry.created_at) <= OS_DROP_TTL);
            if guard.len() >= MAX_PENDING_OS_DROPS
                && let Some(oldest_key) = guard
                    .iter()
                    .min_by_key(|(_, entry)| entry.created_at)
                    .map(|(key, _)| key.clone())
            {
                guard.remove(&oldest_key);
            }
            guard.insert(
                id.clone(),
                PendingOsDrop {
                    paths,
                    created_at: now,
                },
            );
        }
        id
    }

    pub fn take_os_drop(&self, drop_id: &str) -> Option<Vec<PathBuf>> {
        let now = Instant::now();
        let mut guard = self.pending_os_drops.lock().ok()?;
        guard.retain(|_, entry| now.saturating_duration_since(entry.created_at) <= OS_DROP_TTL);
        guard.remove(drop_id).map(|entry| entry.paths)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OsDragStatePayload {
    pub active: bool,
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OsFileDropPayload {
    pub drop_id: String,
    pub x: f64,
    pub y: f64,
    pub file_count: usize,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsumeDroppedAttachmentsResult {
    pub saved_paths: Vec<String>,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    pub name: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum NodeKind {
    Folder,
    File,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnusedAttachmentInfo {
    pub relative_path: String,
    pub byte_length: u64,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnusedAttachmentsReport {
    pub files: Vec<UnusedAttachmentInfo>,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_url: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashUnusedAttachmentsResult {
    pub trashed_count: usize,
    pub freed_bytes: u64,
    pub failed_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteFileContent {
    pub content: String,
    pub hash: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteNoteResult {
    pub hash: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified_ms: Option<u64>,
    pub conflict: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashedEntryInfo {
    pub relative_path: String,
    pub deleted_at_sec: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum BookmarkItem {
    #[serde(rename_all = "camelCase")]
    File {
        relative_path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Folder {
        relative_path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Group {
        id: String,
        title: String,
        #[serde(default)]
        items: Vec<BookmarkItem>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct VaultBookmarks {
    pub version: u32,
    pub items: Vec<BookmarkItem>,
}

impl Default for VaultBookmarks {
    fn default() -> Self {
        Self {
            version: BOOKMARKS_SCHEMA_VERSION,
            items: Vec::new(),
        }
    }
}

fn remap_relative_prefix(candidate: &str, from_prefix: &str, to_prefix: &str) -> Option<String> {
    if candidate == from_prefix {
        return Some(to_prefix.to_owned());
    }
    if let Some(rest) = candidate.strip_prefix(from_prefix)
        && rest.starts_with('/')
    {
        return Some(format!("{to_prefix}{rest}"));
    }
    None
}

fn is_same_or_descendant(candidate: &str, base: &str) -> bool {
    candidate == base
        || candidate
            .strip_prefix(base)
            .is_some_and(|rest| rest.starts_with('/'))
}

fn sanitize_optional_bookmark_title(raw: Option<String>) -> Option<String> {
    let text = raw?;
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
        return None;
    }
    let clean: String = trimmed.chars().take(MAX_BOOKMARK_TITLE_CHARS).collect();
    if clean.is_empty() { None } else { Some(clean) }
}

fn sanitize_group_title(raw: &str) -> String {
    sanitize_optional_bookmark_title(Some(raw.to_owned()))
        .unwrap_or_else(|| String::from("Folder"))
}

fn sanitize_bookmark_list(
    items: Vec<BookmarkItem>,
    depth: usize,
    total_count: &mut usize,
    group_seq: &mut usize,
    seen_paths: &mut HashSet<String>,
    seen_group_ids: &mut HashSet<String>,
) -> Vec<BookmarkItem> {
    let mut clean = Vec::new();
    for item in items {
        if *total_count >= MAX_BOOKMARKS {
            break;
        }
        let is_file = matches!(item, BookmarkItem::File { .. });
        match item {
            BookmarkItem::File { relative_path, title }
            | BookmarkItem::Folder { relative_path, title } => {
                let Ok(segments) = parse_safe_relative_components(&relative_path) else {
                    continue;
                };
                let normalized = segments.join("/");
                if seen_paths.insert(normalized.clone()) {
                    *total_count += 1;
                    let clean_title = sanitize_optional_bookmark_title(title);
                    clean.push(if is_file {
                        BookmarkItem::File {
                            relative_path: normalized,
                            title: clean_title,
                        }
                    } else {
                        BookmarkItem::Folder {
                            relative_path: normalized,
                            title: clean_title,
                        }
                    });
                }
            }
            BookmarkItem::Group { id, title, items } => {
                if depth >= MAX_BOOKMARK_DEPTH {
                    continue;
                }
                *total_count += 1;
                let clean_id = alloc_unique_id(&id, "bm-group", group_seq, seen_group_ids);
                let clean_title = sanitize_group_title(&title);
                let clean_children = sanitize_bookmark_list(
                    items,
                    depth + 1,
                    total_count,
                    group_seq,
                    seen_paths,
                    seen_group_ids,
                );
                clean.push(BookmarkItem::Group {
                    id: clean_id,
                    title: clean_title,
                    items: clean_children,
                });
            }
        }
    }
    clean
}

fn remap_bookmark_list(items: &mut [BookmarkItem], from_path: &str, to_path: &str) -> bool {
    let mut changed = false;
    for item in items {
        match item {
            BookmarkItem::File { relative_path, .. }
            | BookmarkItem::Folder { relative_path, .. } => {
                if let Some(next_path) = remap_relative_prefix(relative_path, from_path, to_path) {
                    *relative_path = next_path;
                    changed = true;
                }
            }
            BookmarkItem::Group {
                items: children, ..
            } => {
                if remap_bookmark_list(children, from_path, to_path) {
                    changed = true;
                }
            }
        }
    }
    changed
}

fn dedup_bookmark_paths(items: &mut Vec<BookmarkItem>, seen: &mut HashSet<String>) {
    items.retain_mut(|item| match item {
        BookmarkItem::File { relative_path, .. } | BookmarkItem::Folder { relative_path, .. } => {
            seen.insert(relative_path.clone())
        }
        BookmarkItem::Group {
            items: children, ..
        } => {
            dedup_bookmark_paths(children, seen);
            true
        }
    });
}

fn prune_deleted_in_list(items: &mut Vec<BookmarkItem>, deleted_path: &str) -> bool {
    let mut changed = false;
    items.retain_mut(|item| match item {
        BookmarkItem::File { relative_path, .. } | BookmarkItem::Folder { relative_path, .. } => {
            let remove = is_same_or_descendant(relative_path, deleted_path);
            if remove {
                changed = true;
            }
            !remove
        }
        BookmarkItem::Group {
            items: children, ..
        } => {
            if prune_deleted_in_list(children, deleted_path) {
                changed = true;
            }
            true
        }
    });
    changed
}

fn bookmark_target_exists_on_disk(
    vault_root: &Path,
    relative_path: &str,
    expected_kind: NodeKind,
) -> bool {
    let Ok(segments) = parse_safe_relative_components(relative_path) else {
        return false;
    };
    let mut current = vault_root.to_path_buf();
    for segment in &segments {
        current.push(segment);
        let Ok(meta) = fs::symlink_metadata(&current) else {
            return false;
        };
        if meta.file_type().is_symlink() {
            return false;
        }
    }
    let Ok(meta) = fs::symlink_metadata(&current) else {
        return false;
    };
    let Ok(canonical) = fs::canonicalize(&current) else {
        return false;
    };
    if !canonical.starts_with(vault_root) || canonical == vault_root {
        return false;
    }
    match expected_kind {
        NodeKind::File => meta.is_file(),
        NodeKind::Folder => meta.is_dir(),
    }
}

fn prune_missing_in_list(items: &mut Vec<BookmarkItem>, vault_root: &Path) -> bool {
    let mut changed = false;
    items.retain_mut(|item| match item {
        BookmarkItem::File { relative_path, .. } => {
            let keep = bookmark_target_exists_on_disk(vault_root, relative_path, NodeKind::File);
            if !keep {
                changed = true;
            }
            keep
        }
        BookmarkItem::Folder { relative_path, .. } => {
            let keep = bookmark_target_exists_on_disk(vault_root, relative_path, NodeKind::Folder);
            if !keep {
                changed = true;
            }
            keep
        }
        BookmarkItem::Group {
            items: children, ..
        } => {
            if prune_missing_in_list(children, vault_root) {
                changed = true;
            }
            true
        }
    });
    changed
}

impl VaultBookmarks {
    pub fn sanitized(self) -> Self {
        let mut total_count = 0usize;
        let mut group_seq = 0usize;
        let mut seen_paths = HashSet::new();
        let mut seen_group_ids = HashSet::new();
        let clean = sanitize_bookmark_list(
            self.items,
            0,
            &mut total_count,
            &mut group_seq,
            &mut seen_paths,
            &mut seen_group_ids,
        );
        Self {
            version: BOOKMARKS_SCHEMA_VERSION,
            items: clean,
        }
    }

    pub fn remap_path(&mut self, from_path: &str, to_path: &str) -> bool {
        let changed = remap_bookmark_list(&mut self.items, from_path, to_path);
        if changed {
            let mut seen = HashSet::new();
            dedup_bookmark_paths(&mut self.items, &mut seen);
        }
        changed
    }

    pub fn prune_deleted_prefix(&mut self, deleted_path: &str) -> bool {
        prune_deleted_in_list(&mut self.items, deleted_path)
    }

    pub fn prune_missing_on_disk(&mut self, vault_root: &Path) -> bool {
        prune_missing_in_list(&mut self.items, vault_root)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeNode {
    pub name: String,
    pub relative_path: String,
    pub kind: NodeKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<TreeNode>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentVaultInfo {
    pub id: String,
    pub name: String,
    pub parent_hint: String,
}

/// Deterministic 64-bit FNV-1a token for identifying a recent vault without exposing its path.
pub fn recent_vault_id(canonical_path: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in canonical_path.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

pub fn recent_vault_info_from_path(raw_path: &str) -> RecentVaultInfo {
    let path = std::path::Path::new(raw_path);
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| String::from("Vault"));
    let parent_hint = path
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .unwrap_or_default();
    RecentVaultInfo {
        id: recent_vault_id(raw_path),
        name,
        parent_hint,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CssSnippet {
    pub name: String,
    pub content: String,
    pub error: Option<String>,
}

pub fn sanitize_zoom(zoom: f64) -> f64 {
    let finite = if zoom.is_finite() { zoom } else { DEFAULT_ZOOM };
    (finite.clamp(MIN_ZOOM, MAX_ZOOM) * 100.0).round() / 100.0
}

pub fn sanitize_font_family(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.chars().count() > MAX_EDITOR_FONT_FAMILY_CHARS
        || trimmed.chars().any(|ch| {
            ch.is_control() || matches!(ch, ';' | '{' | '}' | '"' | '\'' | '\\' | '<' | '>')
        })
    {
        return String::new();
    }
    trimmed.to_owned()
}

pub fn sanitize_line_height(raw: f64) -> f64 {
    if !raw.is_finite() {
        return DEFAULT_EDITOR_LINE_HEIGHT;
    }
    let clamped = raw.clamp(MIN_EDITOR_LINE_HEIGHT, MAX_EDITOR_LINE_HEIGHT);
    (clamped * 100.0).round() / 100.0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct EditorSettings {
    pub font_family: String,
    pub readable_line_width: bool,
    pub line_height: f64,
    pub tab_size: u8,
    pub auto_pair_brackets: bool,
    pub wrap_selection: bool,
    pub show_inline_title: bool,
}

impl Default for EditorSettings {
    fn default() -> Self {
        Self {
            font_family: String::new(),
            readable_line_width: true,
            line_height: DEFAULT_EDITOR_LINE_HEIGHT,
            tab_size: DEFAULT_EDITOR_TAB_SIZE,
            auto_pair_brackets: true,
            wrap_selection: true,
            show_inline_title: true,
        }
    }
}

impl EditorSettings {
    pub fn sanitized(mut self) -> Self {
        self.font_family = sanitize_font_family(&self.font_family);
        self.line_height = sanitize_line_height(self.line_height);
        self.tab_size = self
            .tab_size
            .clamp(MIN_EDITOR_TAB_SIZE, MAX_EDITOR_TAB_SIZE);
        self
    }
}

/// Global, machine-local settings stored in `app_config_dir()/settings.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppSettings {
    /// Owned by the Rust trust boundary; never accepted from or exposed to the frontend.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_vault_path: Option<String>,
    /// Rust-owned list of canonical vault paths (most recent first); never sent to the frontend.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recent_vault_paths: Vec<String>,
    /// Read-only frontend projection derived from `recent_vault_paths`.
    #[serde(default)]
    pub recent_vaults: Vec<RecentVaultInfo>,
    /// Rust-owned window geometry persisted across restarts; not exposed to the frontend.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window_width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window_height: Option<u32>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub window_maximized: bool,
    pub zoom_level: f64,
    pub swap_sidebars: bool,
    pub sidebar_open: bool,
    pub right_panel_open: bool,
    pub left_sidebar_width: u32,
    pub right_panel_width: u32,
    pub left_sidebar_panels: Vec<String>,
    pub right_sidebar_panels: Vec<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub keybindings: KeybindingsMap,
    #[serde(default)]
    pub editor: EditorSettings,
    #[serde(default = "default_app_language")]
    pub language: String,
    #[serde(default = "default_auto_trash_unused_attachments")]
    pub auto_trash_unused_attachments: bool,
    #[serde(default = "default_unused_attachment_grace_minutes")]
    pub unused_attachment_grace_minutes: u32,
    #[serde(default = "default_check_updates_on_startup")]
    pub check_updates_on_startup: bool,
}

pub const DEFAULT_UNUSED_ATTACHMENT_GRACE_MINUTES: u32 = 15;
pub const MAX_UNUSED_ATTACHMENT_GRACE_MINUTES: u32 = 10_080;

fn default_app_language() -> String {
    String::from("auto")
}

fn default_auto_trash_unused_attachments() -> bool {
    true
}

fn default_check_updates_on_startup() -> bool {
    true
}

fn default_unused_attachment_grace_minutes() -> u32 {
    DEFAULT_UNUSED_ATTACHMENT_GRACE_MINUTES
}

pub fn sanitize_app_language(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "en" | "tr" | "es" | "ru" | "de" | "fr" | "it" => raw.trim().to_ascii_lowercase(),
        _ => String::from("auto"),
    }
}

fn default_left_sidebar_panels() -> Vec<String> {
    vec![String::from("explorer"), String::from("bookmarks")]
}

fn default_right_sidebar_panels() -> Vec<String> {
    vec![String::from("inspector")]
}

fn sanitize_sidebar_panels(
    left: Vec<String>,
    right: Vec<String>,
) -> (Vec<String>, Vec<String>) {
    let mut seen = HashSet::new();
    let mut clean_left = Vec::new();
    let mut clean_right = Vec::new();

    for id in left {
        if KNOWN_SIDEBAR_PANELS.contains(&id.as_str()) && seen.insert(id.clone()) {
            clean_left.push(id);
        }
    }
    for id in right {
        if KNOWN_SIDEBAR_PANELS.contains(&id.as_str()) && seen.insert(id.clone()) {
            clean_right.push(id);
        }
    }

    for &required in KNOWN_SIDEBAR_PANELS {
        if !seen.contains(required) {
            if required == "inspector" {
                clean_right.push(required.to_owned());
            } else {
                clean_left.push(required.to_owned());
            }
        }
    }

    (clean_left, clean_right)
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            last_vault_path: None,
            recent_vault_paths: Vec::new(),
            recent_vaults: Vec::new(),
            window_width: None,
            window_height: None,
            window_maximized: false,
            zoom_level: DEFAULT_ZOOM,
            swap_sidebars: false,
            sidebar_open: true,
            right_panel_open: false,
            left_sidebar_width: DEFAULT_PANEL_WIDTH,
            right_panel_width: DEFAULT_PANEL_WIDTH,
            left_sidebar_panels: default_left_sidebar_panels(),
            right_sidebar_panels: default_right_sidebar_panels(),
            keybindings: KeybindingsMap::new(),
            editor: EditorSettings::default(),
            language: default_app_language(),
            auto_trash_unused_attachments: default_auto_trash_unused_attachments(),
            unused_attachment_grace_minutes: default_unused_attachment_grace_minutes(),
            check_updates_on_startup: default_check_updates_on_startup(),
        }
    }
}

impl AppSettings {
    pub fn sanitized(mut self) -> Self {
        self.zoom_level = sanitize_zoom(self.zoom_level);
        self.left_sidebar_width = self.left_sidebar_width.clamp(MIN_PANEL_WIDTH, MAX_PANEL_WIDTH);
        self.right_panel_width = self.right_panel_width.clamp(MIN_PANEL_WIDTH, MAX_PANEL_WIDTH);
        self.window_width = self
            .window_width
            .map(|w| w.clamp(MIN_WINDOW_WIDTH, MAX_WINDOW_DIMENSION));
        self.window_height = self
            .window_height
            .map(|h| h.clamp(MIN_WINDOW_HEIGHT, MAX_WINDOW_DIMENSION));

        let (left_panels, right_panels) = sanitize_sidebar_panels(
            std::mem::take(&mut self.left_sidebar_panels),
            std::mem::take(&mut self.right_sidebar_panels),
        );
        self.left_sidebar_panels = left_panels;
        self.right_sidebar_panels = right_panels;

        let mut seen = HashSet::new();
        let mut clean_paths = Vec::new();
        for raw in std::mem::take(&mut self.recent_vault_paths) {
            let trimmed = raw.trim();
            if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
                continue;
            }
            if seen.insert(trimmed.to_owned()) {
                clean_paths.push(trimmed.to_owned());
                if clean_paths.len() >= MAX_RECENT_VAULTS {
                    break;
                }
            }
        }
        self.recent_vault_paths = clean_paths;
        self.recent_vaults.clear();
        self.keybindings = sanitize_keybindings(std::mem::take(&mut self.keybindings));
        self.editor = std::mem::take(&mut self.editor).sanitized();
        self.language = sanitize_app_language(&self.language);
        self.unused_attachment_grace_minutes = self
            .unused_attachment_grace_minutes
            .min(MAX_UNUSED_ATTACHMENT_GRACE_MINUTES);
        self
    }

    pub fn record_recent_vault(&mut self, canonical_path: String) {
        if canonical_path.trim().is_empty() || canonical_path.chars().any(char::is_control) {
            return;
        }
        self.recent_vault_paths.retain(|item| item != &canonical_path);
        self.recent_vault_paths.insert(0, canonical_path);
        self.recent_vault_paths.truncate(MAX_RECENT_VAULTS);
    }

    pub fn remove_recent_vault_by_id(&mut self, id: &str) -> bool {
        let before = self.recent_vault_paths.len();
        self.recent_vault_paths
            .retain(|path| recent_vault_id(path) != id);
        self.recent_vault_paths.len() != before
    }

    /// Strip fields the webview must not see (absolute vault paths and window bounds)
    /// and populate `recent_vaults`.
    pub fn for_frontend(mut self) -> Self {
        self.recent_vaults = self
            .recent_vault_paths
            .iter()
            .map(|path| recent_vault_info_from_path(path))
            .collect();
        self.last_vault_path = None;
        self.recent_vault_paths.clear();
        self.window_width = None;
        self.window_height = None;
        self.window_maximized = false;
        self
    }
}

/// Command id -> shortcut string. `BTreeMap` keeps JSON output sorted and stable.
pub type KeybindingsMap = BTreeMap<String, String>;

fn is_valid_keybinding_token(value: &str) -> bool {
    !value.trim().is_empty()
        && value.chars().count() <= MAX_KEYBINDING_CHARS
        && !value.chars().any(char::is_control)
}

pub fn sanitize_keybindings(bindings: KeybindingsMap) -> KeybindingsMap {
    bindings
        .into_iter()
        .filter(|(command, shortcut)| {
            is_valid_keybinding_token(command) && is_valid_keybinding_token(shortcut)
        })
        .take(MAX_KEYBINDINGS)
        .collect()
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ThemeMode {
    Dark,
    Light,
    #[default]
    System,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum DarkSurface {
    #[default]
    Classic,
    Midnight,
    Slate,
    Nord,
    Gruvbox,
    Forest,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum LightSurface {
    #[default]
    Paper,
    Sepia,
}

/// Validate a 6-digit RGB hex color (`#rrggbb`). Invalid or untrusted values fall back to default.
pub fn sanitize_hex_color(raw: &str) -> String {
    let trimmed = raw.trim();
    let bytes = trimmed.as_bytes();
    if bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(|b| b.is_ascii_hexdigit()) {
        trimmed.to_ascii_lowercase()
    } else {
        String::from(DEFAULT_ACCENT_COLOR)
    }
}

/// Per-vault appearance stored in `.inktine/theme.json` (untrusted input).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct VaultTheme {
    pub mode: ThemeMode,
    pub dark_surface: DarkSurface,
    pub light_surface: LightSurface,
    pub use_custom_accent: bool,
    pub accent_color: String,
    pub editor_font_size: u16,
    pub enabled_snippets: Vec<String>,
}

impl Default for VaultTheme {
    fn default() -> Self {
        Self {
            mode: ThemeMode::System,
            dark_surface: DarkSurface::Classic,
            light_surface: LightSurface::Paper,
            use_custom_accent: false,
            accent_color: String::from(DEFAULT_ACCENT_COLOR),
            editor_font_size: DEFAULT_EDITOR_FONT_SIZE,
            enabled_snippets: Vec::new(),
        }
    }
}

impl VaultTheme {
    pub fn sanitized(mut self) -> Self {
        self.accent_color = sanitize_hex_color(&self.accent_color);
        self.editor_font_size = self
            .editor_font_size
            .clamp(MIN_EDITOR_FONT_SIZE, MAX_EDITOR_FONT_SIZE);

        let mut names: Vec<String> = std::mem::take(&mut self.enabled_snippets)
            .into_iter()
            .filter(|name| is_valid_snippet_file_name(name))
            .collect();
        names.sort();
        names.dedup();
        names.truncate(MAX_ENABLED_SNIPPETS);
        self.enabled_snippets = names;
        self
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SortOrder {
    #[default]
    #[serde(alias = "foldersFirst", alias = "alphabetical")]
    NameAsc,
    NameDesc,
    ModifiedDesc,
    ModifiedAsc,
}

pub fn sanitize_excluded_folder(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_matches('/');
    if trimmed.is_empty()
        || trimmed.chars().count() > MAX_EXCLUDED_FOLDER_CHARS
        || trimmed.contains('\\')
        || trimmed.chars().any(char::is_control)
    {
        return None;
    }

    let mut segments = Vec::new();
    for segment in trimmed.split('/') {
        let part = segment.trim();
        if part.is_empty() || part == "." || part == ".." {
            return None;
        }
        segments.push(part);
    }

    if segments.first().is_some_and(|first| first.eq_ignore_ascii_case(".inktine")) {
        return None;
    }

    Some(segments.join("/"))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct VaultSettings {
    pub default_note_extension: String,
    pub sort_order: SortOrder,
    pub show_hidden_files: bool,
    pub show_attachments_folder: bool,
    pub excluded_folders: Vec<String>,
}

impl Default for VaultSettings {
    fn default() -> Self {
        Self {
            default_note_extension: String::from("md"),
            sort_order: SortOrder::NameAsc,
            show_hidden_files: false,
            show_attachments_folder: false,
            excluded_folders: Vec::new(),
        }
    }
}

impl VaultSettings {
    /// Sanitize untrusted settings read from `.inktine/settings.json`.
    pub fn sanitized(mut self) -> Self {
        let ext = self.default_note_extension.trim().trim_start_matches('.').to_ascii_lowercase();
        self.default_note_extension = match ext.as_str() {
            "md" | "markdown" | "txt" => ext,
            _ => String::from("md"),
        };

        let mut seen = HashSet::new();
        let mut clean_excluded = Vec::new();
        for raw in std::mem::take(&mut self.excluded_folders) {
            if let Some(normalized) = sanitize_excluded_folder(&raw)
                && seen.insert(normalized.clone())
            {
                clean_excluded.push(normalized);
                if clean_excluded.len() >= MAX_EXCLUDED_FOLDERS {
                    break;
                }
            }
        }
        self.excluded_folders = clean_excluded;
        self
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SplitDirection {
    #[default]
    Horizontal,
    Vertical,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PersistedPaneTab {
    pub id: String,
    pub view_type: String,
    pub resource_id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PersistedLayoutNode {
    #[serde(rename_all = "camelCase")]
    Leaf {
        id: String,
        #[serde(default)]
        tabs: Vec<PersistedPaneTab>,
        #[serde(default)]
        active_tab_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Split {
        id: String,
        direction: SplitDirection,
        #[serde(default)]
        sizes: Vec<f64>,
        #[serde(default)]
        children: Vec<PersistedLayoutNode>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct VaultLayout {
    pub version: u32,
    pub root: PersistedLayoutNode,
    pub focused_pane_id: String,
}

impl Default for VaultLayout {
    fn default() -> Self {
        Self {
            version: LAYOUT_SCHEMA_VERSION,
            root: PersistedLayoutNode::Leaf {
                id: String::from("pane-1"),
                tabs: Vec::new(),
                active_tab_id: None,
            },
            focused_pane_id: String::from("pane-1"),
        }
    }
}

fn sanitize_layout_token(raw: &str, max_chars: usize, fallback: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.chars().count() > max_chars
        || trimmed.chars().any(char::is_control)
    {
        return String::from(fallback);
    }
    trimmed.to_string()
}

fn sanitize_layout_sizes(sizes: &[f64], count: usize) -> Vec<f64> {
    if count == 0 {
        return Vec::new();
    }
    let equal = || vec![1.0 / count as f64; count];
    if sizes.len() != count {
        return equal();
    }
    let mut sum = 0.0_f64;
    for &size in sizes {
        if !size.is_finite() || size <= 0.0 {
            return equal();
        }
        sum += size;
    }
    if !sum.is_finite() || sum <= 0.0 {
        return equal();
    }
    sizes.iter().map(|&size| size / sum).collect()
}

fn sanitize_pane_tab(tab: PersistedPaneTab, fallback_seq: &mut usize) -> Option<PersistedPaneTab> {
    let view_type = match tab.view_type.trim() {
        "markdown" => String::from("markdown"),
        "image" => String::from("image"),
        "pdf" => String::from("pdf"),
        "settings" => String::from("settings"),
        "welcome" => String::from("welcome"),
        _ => return None,
    };

    let resource_id = if matches!(view_type.as_str(), "markdown" | "image" | "pdf") {
        let components = parse_safe_relative_components(&tab.resource_id).ok()?;
        components.join("/")
    } else {
        view_type.clone()
    };

    *fallback_seq += 1;
    let fallback_id = format!("tab-{}", *fallback_seq);
    let id = sanitize_layout_token(&tab.id, MAX_LAYOUT_ID_CHARS, &fallback_id);
    let fallback_title = resource_id
        .rsplit('/')
        .next()
        .unwrap_or(&resource_id)
        .to_string();
    let title = sanitize_layout_token(&tab.title, MAX_LAYOUT_TITLE_CHARS, &fallback_title);

    Some(PersistedPaneTab {
        id,
        view_type,
        resource_id,
        title,
        pinned: tab.pinned,
    })
}

fn alloc_unique_id(
    raw: &str,
    prefix: &str,
    seq: &mut usize,
    seen_ids: &mut HashSet<String>,
) -> String {
    let candidate = sanitize_layout_token(raw, MAX_LAYOUT_ID_CHARS, "");
    if !candidate.is_empty() && seen_ids.insert(candidate.clone()) {
        return candidate;
    }
    loop {
        *seq += 1;
        let fallback = format!("{prefix}-{}", *seq);
        if seen_ids.insert(fallback.clone()) {
            return fallback;
        }
    }
}

fn sanitize_layout_node(
    node: PersistedLayoutNode,
    depth: usize,
    pane_seq: &mut usize,
    split_seq: &mut usize,
    tab_seq: &mut usize,
    seen_ids: &mut HashSet<String>,
) -> PersistedLayoutNode {
    match node {
        PersistedLayoutNode::Leaf {
            id,
            tabs,
            active_tab_id,
        } => {
            let clean_id = alloc_unique_id(&id, "pane", pane_seq, seen_ids);

            let mut clean_tabs = Vec::new();
            for raw_tab in tabs.into_iter().take(MAX_TABS_PER_PANE) {
                if let Some(clean_tab) = sanitize_pane_tab(raw_tab, tab_seq) {
                    let is_dup = clean_tabs.iter().any(|existing: &PersistedPaneTab| {
                        existing.id == clean_tab.id
                            || (existing.view_type == clean_tab.view_type
                                && existing.resource_id == clean_tab.resource_id)
                    });
                    if !is_dup {
                        clean_tabs.push(clean_tab);
                    }
                }
            }

            let clean_active = active_tab_id
                .filter(|active| clean_tabs.iter().any(|tab| tab.id == *active))
                .or_else(|| clean_tabs.first().map(|tab| tab.id.clone()));

            PersistedLayoutNode::Leaf {
                id: clean_id,
                tabs: clean_tabs,
                active_tab_id: clean_active,
            }
        }
        PersistedLayoutNode::Split {
            id,
            direction,
            sizes,
            children,
        } => {
            if depth >= MAX_LAYOUT_DEPTH {
                return PersistedLayoutNode::Leaf {
                    id: alloc_unique_id("", "pane", pane_seq, seen_ids),
                    tabs: Vec::new(),
                    active_tab_id: None,
                };
            }

            let mut clean_children = Vec::new();
            let mut kept_sizes = Vec::new();
            let fallback_size = if children.is_empty() {
                1.0
            } else {
                1.0 / children.len() as f64
            };

            for (idx, child) in children.into_iter().take(MAX_LAYOUT_CHILDREN).enumerate() {
                let sanitized_child = sanitize_layout_node(
                    child,
                    depth + 1,
                    pane_seq,
                    split_seq,
                    tab_seq,
                    seen_ids,
                );
                let slot_size = sizes.get(idx).copied().unwrap_or(fallback_size);
                clean_children.push(sanitized_child);
                kept_sizes.push(slot_size);
            }

            if clean_children.is_empty() {
                return PersistedLayoutNode::Leaf {
                    id: alloc_unique_id("", "pane", pane_seq, seen_ids),
                    tabs: Vec::new(),
                    active_tab_id: None,
                };
            }

            if clean_children.len() == 1 {
                return clean_children.remove(0);
            }

            let clean_id = alloc_unique_id(&id, "split", split_seq, seen_ids);
            let clean_sizes = sanitize_layout_sizes(&kept_sizes, clean_children.len());

            PersistedLayoutNode::Split {
                id: clean_id,
                direction,
                sizes: clean_sizes,
                children: clean_children,
            }
        }
    }
}

fn collect_leaf_ids<'a>(node: &'a PersistedLayoutNode, out: &mut Vec<&'a str>) {
    match node {
        PersistedLayoutNode::Leaf { id, .. } => out.push(id.as_str()),
        PersistedLayoutNode::Split { children, .. } => {
            for child in children {
                collect_leaf_ids(child, out);
            }
        }
    }
}

impl VaultLayout {
    pub fn sanitized(self) -> Self {
        let mut pane_seq = 0usize;
        let mut split_seq = 0usize;
        let mut tab_seq = 0usize;
        let mut seen_ids = HashSet::new();
        let clean_root = sanitize_layout_node(
            self.root,
            0,
            &mut pane_seq,
            &mut split_seq,
            &mut tab_seq,
            &mut seen_ids,
        );

        let mut leaf_ids = Vec::new();
        collect_leaf_ids(&clean_root, &mut leaf_ids);
        let focused_pane_id = if leaf_ids.iter().any(|id| *id == self.focused_pane_id) {
            self.focused_pane_id
        } else {
            leaf_ids
                .first()
                .map(|id| (*id).to_string())
                .unwrap_or_else(|| String::from("pane-1"))
        };

        Self {
            version: LAYOUT_SCHEMA_VERSION,
            root: clean_root,
            focused_pane_id,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_settings_sanitize_zoom_and_widths() {
        let raw = AppSettings {
            zoom_level: 3.0,
            left_sidebar_width: 10,
            right_panel_width: 9000,
            ..AppSettings::default()
        };
        let clean = raw.sanitized();
        assert_eq!(clean.zoom_level, MAX_ZOOM);
        assert_eq!(clean.left_sidebar_width, MIN_PANEL_WIDTH);
        assert_eq!(clean.right_panel_width, MAX_PANEL_WIDTH);

        assert_eq!(sanitize_zoom(f64::NAN), DEFAULT_ZOOM);
        assert_eq!(sanitize_zoom(f64::INFINITY), DEFAULT_ZOOM);
        assert_eq!(sanitize_zoom(0.1), MIN_ZOOM);
        assert_eq!(sanitize_zoom(1.23456), 1.23);
    }

    #[test]
    fn app_settings_defaults_fill_missing_fields() {
        let parsed: AppSettings = serde_json::from_str(r#"{ "zoomLevel": 1.1 }"#).unwrap();
        assert_eq!(parsed.zoom_level, 1.1);
        assert!(parsed.sidebar_open);
        assert!(!parsed.right_panel_open);
        assert_eq!(parsed.left_sidebar_width, DEFAULT_PANEL_WIDTH);
        assert!(parsed.keybindings.is_empty());

        let with_bindings = serde_json::from_str::<AppSettings>(
            r#"{ "zoomLevel": 1.0, "keybindings": { "vaultbar.open": "Alt+Enter", "bad\u0007": "Mod+KeyK" } }"#,
        )
        .unwrap()
        .sanitized();
        assert_eq!(with_bindings.keybindings.len(), 1);
        assert_eq!(
            with_bindings.keybindings.get("vaultbar.open").map(String::as_str),
            Some("Alt+Enter")
        );
    }

    #[test]
    fn app_settings_for_frontend_hides_vault_path() {
        let settings = AppSettings {
            last_vault_path: Some(String::from("/vault/example")),
            ..AppSettings::default()
        };
        let json = serde_json::to_string(&settings.for_frontend()).unwrap();
        assert!(!json.contains("lastVaultPath"));
    }

    #[test]
    fn keybindings_are_filtered_and_capped() {
        let mut raw = KeybindingsMap::new();
        raw.insert(String::from("file.save"), String::from("Mod+KeyS"));
        raw.insert(String::new(), String::from("Mod+KeyX"));
        raw.insert(String::from("view.blank"), String::from("   "));
        raw.insert(String::from("bad\u{7}"), String::from("Mod+KeyB"));
        raw.insert(String::from("too.long"), "x".repeat(MAX_KEYBINDING_CHARS + 1));
        let clean = sanitize_keybindings(raw);
        assert_eq!(clean.len(), 1);
        assert_eq!(clean.get("file.save").map(String::as_str), Some("Mod+KeyS"));

        let many: KeybindingsMap = (0..MAX_KEYBINDINGS + 20)
            .map(|i| (format!("cmd.{i:04}"), String::from("Mod+KeyA")))
            .collect();
        let capped = sanitize_keybindings(many);
        assert_eq!(capped.len(), MAX_KEYBINDINGS);
        assert!(capped.contains_key("cmd.0000"));
    }

    #[test]
    fn vault_theme_sanitizes_untrusted_values() {
        let raw = VaultTheme {
            mode: ThemeMode::Light,
            use_custom_accent: true,
            accent_color: String::from("  #1A88E0  "),
            editor_font_size: 99,
            enabled_snippets: vec![
                String::from("b.css"),
                String::from("a.css"),
                String::from("b.css"),
                String::from("../escape.css"),
                String::from(".hidden.css"),
                String::from("script.js"),
            ],
            ..VaultTheme::default()
        };
        let clean = raw.sanitized();
        assert_eq!(clean.mode, ThemeMode::Light);
        assert_eq!(clean.accent_color, "#1a88e0");
        assert_eq!(clean.editor_font_size, MAX_EDITOR_FONT_SIZE);
        assert_eq!(clean.enabled_snippets, vec!["a.css", "b.css"]);

        let invalid_color = VaultTheme {
            accent_color: String::from("#fff; } body { display: none;"),
            editor_font_size: 2,
            ..VaultTheme::default()
        }
        .sanitized();
        assert_eq!(invalid_color.accent_color, DEFAULT_ACCENT_COLOR);
        assert_eq!(invalid_color.editor_font_size, MIN_EDITOR_FONT_SIZE);

        let many = VaultTheme {
            enabled_snippets: (0..MAX_ENABLED_SNIPPETS + 10)
                .map(|i| format!("s{i:03}.css"))
                .collect(),
            ..VaultTheme::default()
        }
        .sanitized();
        assert_eq!(many.enabled_snippets.len(), MAX_ENABLED_SNIPPETS);
    }

    #[test]
    fn theme_mode_uses_camel_case_json() {
        let parsed: VaultTheme = serde_json::from_str(r#"{ "mode": "system" }"#).unwrap();
        assert_eq!(parsed.mode, ThemeMode::System);
        assert_eq!(parsed.editor_font_size, DEFAULT_EDITOR_FONT_SIZE);
    }

    #[test]
    fn vault_layout_sanitizes_traversal_paths_bad_sizes_and_focus() {
        let raw = VaultLayout {
            version: 99,
            focused_pane_id: String::from("missing-pane"),
            root: PersistedLayoutNode::Split {
                id: String::from("split-1"),
                direction: SplitDirection::Horizontal,
                sizes: vec![f64::NAN, -2.0],
                children: vec![
                    PersistedLayoutNode::Leaf {
                        id: String::from("pane-1"),
                        tabs: vec![
                            PersistedPaneTab {
                                id: String::from("t1"),
                                view_type: String::from("markdown"),
                                resource_id: String::from("../escape.md"),
                                title: String::from("escape.md"),
                                pinned: false,
                            },
                            PersistedPaneTab {
                                id: String::from("t2"),
                                view_type: String::from("markdown"),
                                resource_id: String::from("notes/valid.md"),
                                title: String::from("valid.md"),
                                pinned: true,
                            },
                            PersistedPaneTab {
                                id: String::from("t3"),
                                view_type: String::from("evil-view"),
                                resource_id: String::from("x"),
                                title: String::from("x"),
                                pinned: false,
                            },
                        ],
                        active_tab_id: Some(String::from("t1")),
                    },
                    PersistedLayoutNode::Leaf {
                        id: String::from("pane-2"),
                        tabs: Vec::new(),
                        active_tab_id: None,
                    },
                ],
            },
        };

        let clean = raw.sanitized();
        assert_eq!(clean.version, LAYOUT_SCHEMA_VERSION);
        assert_eq!(clean.focused_pane_id, "pane-1");

        match clean.root {
            PersistedLayoutNode::Split { sizes, children, .. } => {
                assert_eq!(sizes, vec![0.5, 0.5]);
                assert_eq!(children.len(), 2);
                match &children[0] {
                    PersistedLayoutNode::Leaf {
                        tabs,
                        active_tab_id,
                        ..
                    } => {
                        assert_eq!(tabs.len(), 1);
                        assert_eq!(tabs[0].resource_id, "notes/valid.md");
                        assert!(tabs[0].pinned);
                        assert_eq!(active_tab_id.as_deref(), Some("t2"));
                    }
                    _ => panic!("expected leaf"),
                }
            }
            _ => panic!("expected split"),
        }
    }

    #[test]
    fn vault_layout_deduplicates_colliding_node_ids() {
        let raw = VaultLayout {
            version: 1,
            focused_pane_id: String::from("pane-1"),
            root: PersistedLayoutNode::Split {
                id: String::from("split-1"),
                direction: SplitDirection::Horizontal,
                sizes: vec![0.5, 0.5],
                children: vec![
                    PersistedLayoutNode::Leaf {
                        id: String::from("pane-1"),
                        tabs: Vec::new(),
                        active_tab_id: None,
                    },
                    PersistedLayoutNode::Leaf {
                        id: String::from("pane-1"),
                        tabs: Vec::new(),
                        active_tab_id: None,
                    },
                ],
            },
        };
        let clean = raw.sanitized();
        let mut ids = Vec::new();
        collect_leaf_ids(&clean.root, &mut ids);
        assert_eq!(ids.len(), 2);
        assert_ne!(ids[0], ids[1]);
    }

    #[test]
    fn app_settings_recent_vaults_hide_paths_and_cap_list() {
        let mut settings = AppSettings::default();
        for i in 0..(MAX_RECENT_VAULTS + 4) {
            settings.record_recent_vault(format!("/workspace/projects/vault-{i}"));
        }
        assert_eq!(settings.recent_vault_paths.len(), MAX_RECENT_VAULTS);
        assert_eq!(
            settings.recent_vault_paths[0],
            format!("/workspace/projects/vault-{}", MAX_RECENT_VAULTS + 3)
        );

        let frontend = settings.clone().for_frontend();
        assert!(frontend.last_vault_path.is_none());
        assert!(frontend.recent_vault_paths.is_empty());
        assert_eq!(frontend.recent_vaults.len(), MAX_RECENT_VAULTS);
        assert_eq!(frontend.recent_vaults[0].parent_hint, "projects");

        let json = serde_json::to_string(&frontend).unwrap();
        assert!(!json.contains("/workspace"));
        assert!(!json.contains("recentVaultPaths"));

        let first_id = frontend.recent_vaults[0].id.clone();
        assert!(settings.remove_recent_vault_by_id(&first_id));
        assert_eq!(settings.recent_vault_paths.len(), MAX_RECENT_VAULTS - 1);
    }

    #[test]
    fn vault_settings_sanitizes_excluded_folders_and_legacy_sort_aliases() {
        let legacy: VaultSettings =
            serde_json::from_str(r#"{ "sortOrder": "foldersFirst" }"#).unwrap();
        assert_eq!(legacy.sort_order, SortOrder::NameAsc);

        let legacy_alpha: VaultSettings =
            serde_json::from_str(r#"{ "sortOrder": "alphabetical" }"#).unwrap();
        assert_eq!(legacy_alpha.sort_order, SortOrder::NameAsc);

        let raw = VaultSettings {
            excluded_folders: vec![
                String::from("  node_modules/ "),
                String::from("archive/drafts"),
                String::from("node_modules"),
                String::from("../escape"),
                String::from(".inktine"),
                String::from(".INKTINE/sub"),
                String::from("bad\\path"),
                String::from(""),
            ],
            ..VaultSettings::default()
        };
        let clean = raw.sanitized();
        assert_eq!(clean.excluded_folders, vec!["node_modules", "archive/drafts"]);
    }

    #[test]
    fn app_settings_sanitizes_sidebar_panel_lists_without_duplicates_or_loss() {
        let raw = AppSettings {
            left_sidebar_panels: vec![
                String::from("bookmarks"),
                String::from("unknown"),
                String::from("bookmarks"),
            ],
            right_sidebar_panels: vec![
                String::from("bookmarks"),
                String::from("inspector"),
            ],
            ..AppSettings::default()
        };
        let clean = raw.sanitized();
        assert_eq!(clean.left_sidebar_panels, vec!["bookmarks", "explorer"]);
        assert_eq!(clean.right_sidebar_panels, vec!["inspector"]);
    }

    #[test]
    fn vault_bookmarks_sanitize_remap_and_prune() {
        let mut deeply_nested = BookmarkItem::Group {
            id: String::from("deep-leaf"),
            title: String::from("Too Deep"),
            items: Vec::new(),
        };
        for depth in 0..=MAX_BOOKMARK_DEPTH {
            deeply_nested = BookmarkItem::Group {
                id: format!("lvl-{depth}"),
                title: format!("Level {depth}"),
                items: vec![deeply_nested],
            };
        }

        let mut bookmarks = VaultBookmarks {
            version: 99,
            items: vec![
                BookmarkItem::Group {
                    id: String::from("grp-1"),
                    title: String::from("Reading"),
                    items: vec![
                        BookmarkItem::File {
                            relative_path: String::from("docs/guide.md"),
                            title: Some(String::from("  Guide  ")),
                        },
                        BookmarkItem::File {
                            relative_path: String::from("../escape.md"),
                            title: None,
                        },
                        BookmarkItem::File {
                            relative_path: String::from(".inktine/settings.json"),
                            title: None,
                        },
                    ],
                },
                BookmarkItem::Group {
                    id: String::from("grp-1"),
                    title: String::from("   "),
                    items: vec![BookmarkItem::File {
                        relative_path: String::from("docs/guide.md"),
                        title: None,
                    }],
                },
                BookmarkItem::Folder {
                    relative_path: String::from("docs"),
                    title: None,
                },
                BookmarkItem::File {
                    relative_path: String::from("other.md"),
                    title: None,
                },
                deeply_nested,
            ],
        }
        .sanitized();

        assert_eq!(bookmarks.version, BOOKMARKS_SCHEMA_VERSION);
        assert_eq!(bookmarks.items.len(), 5);

        // Duplicate group ID gets a unique fallback ID and empty title defaults to "Folder".
        match &bookmarks.items[1] {
            BookmarkItem::Group { id, title, items } => {
                assert_ne!(id, "grp-1");
                assert_eq!(title, "Folder");
                // Duplicate path `docs/guide.md` already seen in first group is stripped.
                assert!(items.is_empty());
            }
            other => panic!("expected second group, got {other:?}"),
        }

        // Verify depth limit capped `deeply_nested`.
        fn max_group_depth(item: &BookmarkItem) -> usize {
            match item {
                BookmarkItem::Group { items, .. } => {
                    1 + items.iter().map(max_group_depth).max().unwrap_or(0)
                }
                _ => 0,
            }
        }
        assert_eq!(max_group_depth(&bookmarks.items[4]), MAX_BOOKMARK_DEPTH);

        assert!(bookmarks.remap_path("docs", "archive/docs"));
        match &bookmarks.items[0] {
            BookmarkItem::Group { items, .. } => {
                assert_eq!(
                    items[0],
                    BookmarkItem::File {
                        relative_path: String::from("archive/docs/guide.md"),
                        title: Some(String::from("Guide")),
                    }
                );
            }
            other => panic!("expected first group, got {other:?}"),
        }
        assert_eq!(
            bookmarks.items[2],
            BookmarkItem::Folder {
                relative_path: String::from("archive/docs"),
                title: None,
            }
        );

        assert!(bookmarks.prune_deleted_prefix("archive"));
        match &bookmarks.items[0] {
            BookmarkItem::Group { items, .. } => assert!(items.is_empty()),
            other => panic!("expected empty group preserved, got {other:?}"),
        }
        assert_eq!(
            bookmarks.items[2],
            BookmarkItem::File {
                relative_path: String::from("other.md"),
                title: None,
            }
        );
    }

    #[test]
    fn editor_settings_sanitize_ranges_and_reject_css_injection() {
        let dirty = EditorSettings {
            font_family: String::from("Inter; } body { display: none"),
            readable_line_width: false,
            line_height: 9.9,
            tab_size: 99,
            auto_pair_brackets: false,
            wrap_selection: true,
            show_inline_title: false,
        };
        let clean = dirty.sanitized();
        assert_eq!(clean.font_family, "");
        assert_eq!(clean.line_height, MAX_EDITOR_LINE_HEIGHT);
        assert_eq!(clean.tab_size, MAX_EDITOR_TAB_SIZE);
        assert!(!clean.readable_line_width);
        assert!(!clean.auto_pair_brackets);
        assert!(!clean.show_inline_title);

        let valid = EditorSettings {
            font_family: String::from("  IBM Plex Sans  "),
            line_height: f64::NAN,
            tab_size: 1,
            ..EditorSettings::default()
        }
        .sanitized();
        assert_eq!(valid.font_family, "IBM Plex Sans");
        assert_eq!(valid.line_height, DEFAULT_EDITOR_LINE_HEIGHT);
        assert_eq!(valid.tab_size, MIN_EDITOR_TAB_SIZE);
    }

    #[test]
    fn vault_theme_dark_surface_defaults_and_round_trips() {
        let parsed: VaultTheme = serde_json::from_str(r#"{ "mode": "dark" }"#).unwrap();
        assert_eq!(parsed.dark_surface, DarkSurface::Classic);

        let slate: VaultTheme =
            serde_json::from_str(r#"{ "mode": "dark", "darkSurface": "slate" }"#).unwrap();
        assert_eq!(slate.dark_surface, DarkSurface::Slate);

        let midnight: VaultTheme =
            serde_json::from_str(r#"{ "darkSurface": "midnight" }"#).unwrap();
        assert_eq!(midnight.dark_surface, DarkSurface::Midnight);
    }
}
