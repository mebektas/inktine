use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

use crate::security::{
    read_bounded_bytes, sha256_hex, strip_windows_verbatim_prefix, MAX_NOTE_BYTES, MAX_TREE_DEPTH,
    VAULT_META_DIR, VAULT_SNIPPETS_DIR,
};
use crate::state::VaultSettings;
use crate::vault_index::VaultIndex;

pub const SELF_WRITE_TTL: Duration = Duration::from_millis(1500);
pub const WATCHER_DEBOUNCE_WINDOW: Duration = Duration::from_millis(120);
pub const MAX_WATCHED_DIRS: usize = 4096;
pub const VAULT_FS_CHANGED_EVENT: &str = "vault:fs-changed";
const VAULT_BOOKMARKS_FILE: &str = "bookmarks.json";

/// Thread-safe registry of recent atomic writes performed by `scription` itself.
/// Used to suppress self-echo watcher events when on-disk content hash matches.
#[derive(Default)]
pub struct SelfWriteRegistry {
    entries: Mutex<HashMap<PathBuf, (String, Instant)>>,
}

impl SelfWriteRegistry {
    pub fn record(&self, path: PathBuf, content_hash: String) {
        self.record_at(path, content_hash, Instant::now());
    }

    pub fn record_at(&self, path: PathBuf, content_hash: String, now: Instant) {
        if let Ok(mut guard) = self.entries.lock() {
            guard.retain(|_, (_, recorded_at)| {
                now.saturating_duration_since(*recorded_at) <= SELF_WRITE_TTL
            });
            guard.insert(path, (content_hash, now));
        }
    }

    pub fn has_pending(&self, path: &Path) -> bool {
        self.has_pending_at(path, Instant::now())
    }

    pub fn has_pending_at(&self, path: &Path, now: Instant) -> bool {
        let Ok(guard) = self.entries.lock() else {
            return false;
        };
        matches!(
            guard.get(path),
            Some((_, recorded_at)) if now.saturating_duration_since(*recorded_at) <= SELF_WRITE_TTL
        )
    }

    pub fn is_suppressed(&self, path: &Path, current_hash: &str) -> bool {
        self.is_suppressed_at(path, current_hash, Instant::now())
    }

    pub fn is_suppressed_at(&self, path: &Path, current_hash: &str, now: Instant) -> bool {
        let Ok(mut guard) = self.entries.lock() else {
            return false;
        };
        guard.retain(|_, (_, recorded_at)| {
            now.saturating_duration_since(*recorded_at) <= SELF_WRITE_TTL
        });
        matches!(
            guard.get(path),
            Some((recorded_hash, recorded_at))
                if recorded_hash == current_hash
                    && now.saturating_duration_since(*recorded_at) <= SELF_WRITE_TTL
        )
    }

    pub fn clear(&self) {
        if let Ok(mut guard) = self.entries.lock() {
            guard.clear();
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultFsChangeBatch {
    pub tree_changed: bool,
    pub modified_files: Vec<String>,
    pub deleted_files: Vec<String>,
    pub bookmarks_changed: bool,
    pub snippets_changed: bool,
}

impl VaultFsChangeBatch {
    pub fn is_empty(&self) -> bool {
        !self.tree_changed
            && self.modified_files.is_empty()
            && self.deleted_files.is_empty()
            && !self.bookmarks_changed
            && !self.snippets_changed
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VaultEventTarget {
    Ignored,
    Bookmarks,
    Snippets,
    VaultEntry(String),
}

pub fn is_temp_file_name(name: &str) -> bool {
    name.starts_with(".scription-tmp-")
        || name.starts_with(".#")
        || name.ends_with(".tmp")
        || name.ends_with(".swp")
        || name.ends_with(".swo")
        || name.ends_with('~')
}

pub fn is_excluded_folder_segment(
    name: &str,
    relative_path: &str,
    excluded_folders: &[String],
) -> bool {
    excluded_folders.iter().any(|pattern| {
        if pattern.contains('/') {
            relative_path == pattern
        } else {
            name == pattern || relative_path == pattern
        }
    })
}

fn strip_vault_prefix(vault_root: &Path, event_path: &Path) -> Option<PathBuf> {
    if let Ok(rel) = event_path.strip_prefix(vault_root) {
        return Some(rel.to_path_buf());
    }

    // On Windows, `vault_root` comes from `fs::canonicalize` (`\\?\C:\...`)
    // while OS watcher events may omit the verbatim prefix (`C:\...`) or vary
    // in drive-letter/path casing.
    let root_clean = strip_windows_verbatim_prefix(&vault_root.to_string_lossy());
    let event_clean = strip_windows_verbatim_prefix(&event_path.to_string_lossy());
    if let Ok(rel) = Path::new(&event_clean).strip_prefix(Path::new(&root_clean)) {
        return Some(rel.to_path_buf());
    }

    #[cfg(target_os = "windows")]
    {
        let root_norm = root_clean.replace('/', "\\");
        let event_norm = event_clean.replace('/', "\\");
        let root_trimmed = root_norm.trim_end_matches('\\');
        if event_norm.len() > root_trimmed.len()
            && event_norm
                .as_bytes()
                .get(..root_trimmed.len())
                .is_some_and(|prefix| prefix.eq_ignore_ascii_case(root_trimmed.as_bytes()))
            && event_norm.as_bytes().get(root_trimmed.len()) == Some(&b'\\')
        {
            return Some(PathBuf::from(&event_norm[root_trimmed.len() + 1..]));
        }
    }

    None
}

/// Filter and classify an OS watcher path before it ever crosses IPC.
/// Rejects paths outside `vault_root`, `.git/`, temp files, internal `.scription/` metadata
/// (except `bookmarks.json` and `snippets/`), and `excluded_folders`.
pub fn classify_vault_event_path(
    vault_root: &Path,
    event_path: &Path,
    excluded_folders: &[String],
) -> VaultEventTarget {
    let Some(rel) = strip_vault_prefix(vault_root, event_path) else {
        return VaultEventTarget::Ignored;
    };

    let mut segments = Vec::new();
    for component in rel.components() {
        match component {
            Component::Normal(os_str) => {
                let Some(seg) = os_str.to_str() else {
                    return VaultEventTarget::Ignored;
                };
                if seg.is_empty() || seg.chars().any(char::is_control) {
                    return VaultEventTarget::Ignored;
                }
                segments.push(seg);
            }
            _ => return VaultEventTarget::Ignored,
        }
    }

    if segments.is_empty() {
        return VaultEventTarget::Ignored;
    }

    // Ignore `.git` anywhere and editor/atomic temp files anywhere.
    if segments
        .iter()
        .any(|seg| seg.eq_ignore_ascii_case(".git") || is_temp_file_name(seg))
    {
        return VaultEventTarget::Ignored;
    }

    if segments[0].eq_ignore_ascii_case(VAULT_META_DIR) {
        if segments.len() == 2 && segments[1].eq_ignore_ascii_case(VAULT_BOOKMARKS_FILE) {
            return VaultEventTarget::Bookmarks;
        }
        if segments.len() >= 2 && segments[1].eq_ignore_ascii_case(VAULT_SNIPPETS_DIR) {
            return VaultEventTarget::Snippets;
        }
        return VaultEventTarget::Ignored;
    }

    // Check every folder prefix (and exact entry) against `excluded_folders`.
    let mut prefix = String::new();
    for (idx, seg) in segments.iter().enumerate() {
        if idx > 0 {
            prefix.push('/');
        }
        prefix.push_str(seg);
        if is_excluded_folder_segment(seg, &prefix, excluded_folders) {
            return VaultEventTarget::Ignored;
        }
    }

    VaultEventTarget::VaultEntry(prefix)
}

fn watch_dir_bounded(
    watcher: &mut RecommendedWatcher,
    path: &Path,
    watched_count: &mut usize,
) -> bool {
    if *watched_count >= MAX_WATCHED_DIRS {
        return false;
    }
    if watcher.watch(path, RecursiveMode::NonRecursive).is_ok() {
        *watched_count += 1;
        true
    } else {
        false
    }
}

fn watch_vault_directories(
    watcher: &mut RecommendedWatcher,
    vault_root: &Path,
    excluded_folders: &[String],
    watched_count: &mut usize,
) {
    watch_dir_bounded(watcher, vault_root, watched_count);

    // Watch `.scription` (non-recursive, for bookmarks.json) and `.scription/snippets` if present.
    let meta_dir = vault_root.join(VAULT_META_DIR);
    if let Ok(meta) = fs::symlink_metadata(&meta_dir)
        && !meta.file_type().is_symlink()
        && meta.is_dir()
    {
        watch_dir_bounded(watcher, &meta_dir, watched_count);
        let snippets_dir = meta_dir.join(VAULT_SNIPPETS_DIR);
        if let Ok(snip_meta) = fs::symlink_metadata(&snippets_dir)
            && !snip_meta.file_type().is_symlink()
            && snip_meta.is_dir()
        {
            watch_dir_bounded(watcher, &snippets_dir, watched_count);
        }
    }

    watch_subdirectories_recursive(
        watcher,
        vault_root,
        vault_root,
        &[],
        0,
        excluded_folders,
        watched_count,
    );
}

fn watch_subdirectories_recursive(
    watcher: &mut RecommendedWatcher,
    vault_root: &Path,
    dir: &Path,
    prefix_segments: &[String],
    depth: usize,
    excluded_folders: &[String],
    watched_count: &mut usize,
) {
    if depth >= MAX_TREE_DEPTH || *watched_count >= MAX_WATCHED_DIRS {
        return;
    }

    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        if *watched_count >= MAX_WATCHED_DIRS {
            break;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() || !file_type.is_dir() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if name.eq_ignore_ascii_case(".git")
            || (depth == 0 && name.eq_ignore_ascii_case(VAULT_META_DIR))
            || is_temp_file_name(&name)
        {
            continue;
        }

        let mut next_segments = prefix_segments.to_vec();
        next_segments.push(name.clone());
        let rel_path = next_segments.join("/");
        if is_excluded_folder_segment(&name, &rel_path, excluded_folders) {
            continue;
        }

        let sub_path = entry.path();
        if sub_path.starts_with(vault_root) && watch_dir_bounded(watcher, &sub_path, watched_count) {
            watch_subdirectories_recursive(
                watcher,
                vault_root,
                &sub_path,
                &next_segments,
                depth + 1,
                excluded_folders,
                watched_count,
            );
        }
    }
}

fn hash_regular_file(path: &Path) -> Option<String> {
    let bytes = read_bounded_bytes(path, MAX_NOTE_BYTES).ok()?;
    Some(sha256_hex(&bytes))
}

struct BatchAccumulator {
    tree_changed: bool,
    modified: BTreeSet<String>,
    deleted: BTreeSet<String>,
    bookmarks_changed: bool,
    snippets_changed: bool,
}

impl BatchAccumulator {
    fn new() -> Self {
        Self {
            tree_changed: false,
            modified: BTreeSet::new(),
            deleted: BTreeSet::new(),
            bookmarks_changed: false,
            snippets_changed: false,
        }
    }

    fn is_empty(&self) -> bool {
        !self.tree_changed
            && self.modified.is_empty()
            && self.deleted.is_empty()
            && !self.bookmarks_changed
            && !self.snippets_changed
    }

    fn take_batch(&mut self) -> VaultFsChangeBatch {
        let batch = VaultFsChangeBatch {
            tree_changed: self.tree_changed,
            modified_files: std::mem::take(&mut self.modified).into_iter().collect(),
            deleted_files: std::mem::take(&mut self.deleted).into_iter().collect(),
            bookmarks_changed: self.bookmarks_changed,
            snippets_changed: self.snippets_changed,
        };
        self.tree_changed = false;
        self.bookmarks_changed = false;
        self.snippets_changed = false;
        batch
    }
}

fn process_notify_event(
    event: Event,
    watcher: &Arc<Mutex<RecommendedWatcher>>,
    vault_root: &Path,
    excluded_folders: &[String],
    self_writes: &SelfWriteRegistry,
    acc: &mut BatchAccumulator,
    watched_count: &mut usize,
) {
    if matches!(event.kind, EventKind::Access(_)) {
        return;
    }

    let is_structural_kind = matches!(
        event.kind,
        EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(notify::event::ModifyKind::Name(_))
    );

    for raw_path in event.paths {
        // Also watch `.scription` or `.scription/snippets` if they were just created.
        let meta_dir = vault_root.join(VAULT_META_DIR);
        let snippets_dir = meta_dir.join(VAULT_SNIPPETS_DIR);
        if raw_path == meta_dir || raw_path == snippets_dir {
            if let Ok(meta) = fs::symlink_metadata(&raw_path)
                && !meta.file_type().is_symlink()
                && meta.is_dir()
                && let Ok(mut w) = watcher.lock()
            {
                let _ = w.watch(&raw_path, RecursiveMode::NonRecursive);
                if raw_path == snippets_dir {
                    acc.snippets_changed = true;
                } else if let Ok(snip_meta) = fs::symlink_metadata(&snippets_dir)
                    && !snip_meta.file_type().is_symlink()
                    && snip_meta.is_dir()
                {
                    let _ = w.watch(&snippets_dir, RecursiveMode::NonRecursive);
                    acc.snippets_changed = true;
                }
            }
            continue;
        }

        match classify_vault_event_path(vault_root, &raw_path, excluded_folders) {
            VaultEventTarget::Ignored => {}
            VaultEventTarget::Bookmarks => {
                if self_writes.has_pending(&raw_path)
                    && let Some(current_hash) = hash_regular_file(&raw_path)
                    && self_writes.is_suppressed(&raw_path, &current_hash)
                {
                    continue;
                }
                acc.bookmarks_changed = true;
            }
            VaultEventTarget::Snippets => {
                acc.snippets_changed = true;
            }
            VaultEventTarget::VaultEntry(rel_path) => {
                match fs::symlink_metadata(&raw_path) {
                    Ok(meta) => {
                        if meta.file_type().is_symlink() {
                            continue;
                        }
                        if meta.is_dir() {
                            acc.tree_changed = true;
                            if let Ok(mut w) = watcher.lock() {
                                let segments: Vec<String> =
                                    rel_path.split('/').map(str::to_owned).collect();
                                if watch_dir_bounded(&mut w, &raw_path, watched_count) {
                                    watch_subdirectories_recursive(
                                        &mut w,
                                        vault_root,
                                        &raw_path,
                                        &segments,
                                        segments.len(),
                                        excluded_folders,
                                        watched_count,
                                    );
                                }
                            }
                        } else if meta.is_file() {
                            if self_writes.has_pending(&raw_path)
                                && let Some(current_hash) = hash_regular_file(&raw_path)
                                && self_writes.is_suppressed(&raw_path, &current_hash)
                            {
                                continue;
                            }
                            if is_structural_kind {
                                acc.tree_changed = true;
                            }
                            acc.deleted.remove(&rel_path);
                            acc.modified.insert(rel_path);
                        }
                    }
                    Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                        acc.tree_changed = true;
                        acc.modified.remove(&rel_path);
                        acc.deleted.insert(rel_path);
                    }
                    Err(_) => {}
                }
            }
        }
    }
}

enum WatcherMessage {
    FsEvent(notify::Result<Event>),
    Stop,
}

pub struct VaultWatcherHandle {
    tx: mpsc::Sender<WatcherMessage>,
    _watcher: Arc<Mutex<RecommendedWatcher>>,
    thread: Option<JoinHandle<()>>,
}

fn sync_index_with_batch(
    vault_index: &Arc<Mutex<VaultIndex>>,
    vault_root: &Path,
    vault_settings: &VaultSettings,
    batch: &VaultFsChangeBatch,
) {
    if let Ok(mut idx) = vault_index.lock() {
        for deleted in &batch.deleted_files {
            idx.remove_prefix(vault_root, deleted);
        }
        for modified in &batch.modified_files {
            idx.upsert_from_disk(vault_root, modified, vault_settings);
        }
        if batch.tree_changed && batch.modified_files.is_empty() && batch.deleted_files.is_empty() {
            idx.rebuild(vault_root, vault_settings);
        }
    }
}

impl VaultWatcherHandle {
    pub fn start(
        app: AppHandle,
        vault_root: PathBuf,
        vault_settings: VaultSettings,
        self_writes: Arc<SelfWriteRegistry>,
        vault_index: Arc<Mutex<VaultIndex>>,
    ) -> Result<Self, String> {
        let excluded_folders = vault_settings.excluded_folders.clone();
        let (tx, rx) = mpsc::channel::<WatcherMessage>();
        let event_tx = tx.clone();

        let raw_watcher = RecommendedWatcher::new(
            move |res| {
                let _ = event_tx.send(WatcherMessage::FsEvent(res));
            },
            Config::default(),
        )
        .map_err(|e| format!("Failed to initialize filesystem watcher: {e}"))?;

        let shared_watcher = Arc::new(Mutex::new(raw_watcher));
        let worker_watcher = Arc::clone(&shared_watcher);

        let thread = thread::spawn(move || {
            let mut watched_count = 0usize;
            if let Ok(mut w) = worker_watcher.lock() {
                watch_vault_directories(&mut w, &vault_root, &excluded_folders, &mut watched_count);
            }

            let mut acc = BatchAccumulator::new();
            let mut window_start: Option<Instant> = None;

            loop {
                let timeout = match window_start {
                    Some(started) => WATCHER_DEBOUNCE_WINDOW
                        .saturating_sub(Instant::now().saturating_duration_since(started)),
                    None => Duration::from_secs(3600),
                };

                match rx.recv_timeout(timeout) {
                    Ok(WatcherMessage::Stop) => break,
                    Ok(WatcherMessage::FsEvent(Ok(event))) => {
                        process_notify_event(
                            event,
                            &worker_watcher,
                            &vault_root,
                            &excluded_folders,
                            &self_writes,
                            &mut acc,
                            &mut watched_count,
                        );
                        if !acc.is_empty() && window_start.is_none() {
                            window_start = Some(Instant::now());
                        }
                    }
                    Ok(WatcherMessage::FsEvent(Err(_))) => {}
                    Err(RecvTimeoutError::Timeout) => {
                        if !acc.is_empty() {
                            let batch = acc.take_batch();
                            if !batch.is_empty() {
                                sync_index_with_batch(
                                    &vault_index,
                                    &vault_root,
                                    &vault_settings,
                                    &batch,
                                );
                                let _ = app.emit(VAULT_FS_CHANGED_EVENT, batch);
                            }
                        }
                        window_start = None;
                    }
                    Err(RecvTimeoutError::Disconnected) => break,
                }

                if let Some(started) = window_start
                    && Instant::now().saturating_duration_since(started) >= WATCHER_DEBOUNCE_WINDOW
                {
                    if !acc.is_empty() {
                        let batch = acc.take_batch();
                        if !batch.is_empty() {
                            sync_index_with_batch(
                                &vault_index,
                                &vault_root,
                                &vault_settings,
                                &batch,
                            );
                            let _ = app.emit(VAULT_FS_CHANGED_EVENT, batch);
                        }
                    }
                    window_start = None;
                }
            }
        });

        Ok(Self {
            tx,
            _watcher: shared_watcher,
            thread: Some(thread),
        })
    }

    pub fn stop(&mut self) {
        let _ = self.tx.send(WatcherMessage::Stop);
        if let Some(handle) = self.thread.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for VaultWatcherHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn self_write_registry_suppresses_matching_hash_within_ttl_only() {
        let registry = SelfWriteRegistry::default();
        let path = PathBuf::from("/vault/notes/todo.md");
        let hash_v1 = sha256_hex(b"hello world");
        let hash_v2 = sha256_hex(b"external change");
        let t0 = Instant::now();

        assert!(!registry.has_pending_at(&path, t0));
        registry.record_at(path.clone(), hash_v1.clone(), t0);

        // Pending check matches inside TTL and skips unknown paths.
        assert!(registry.has_pending_at(&path, t0 + Duration::from_millis(250)));
        assert!(!registry.has_pending_at(Path::new("/vault/notes/other.md"), t0));
        assert!(!registry.has_pending_at(&path, t0 + SELF_WRITE_TTL + Duration::from_millis(1)));

        // Matching hash inside TTL is suppressed.
        assert!(registry.is_suppressed_at(&path, &hash_v1, t0 + Duration::from_millis(250)));
        assert!(registry.is_suppressed_at(&path, &hash_v1, t0 + SELF_WRITE_TTL));

        // Different hash (external modification) is never suppressed.
        assert!(!registry.is_suppressed_at(&path, &hash_v2, t0 + Duration::from_millis(100)));

        // Expired entry beyond 1500ms TTL is no longer suppressed.
        assert!(!registry.is_suppressed_at(
            &path,
            &hash_v1,
            t0 + SELF_WRITE_TTL + Duration::from_millis(1)
        ));
    }

    #[test]
    fn watcher_filter_excludes_git_temp_internal_meta_and_excluded_folders() {
        let root = PathBuf::from("/vault");
        let excluded = vec![
            String::from("node_modules"),
            String::from("archive/drafts"),
        ];

        // Normal notes pass through
        assert_eq!(
            classify_vault_event_path(&root, &root.join("notes/daily.md"), &excluded),
            VaultEventTarget::VaultEntry(String::from("notes/daily.md"))
        );

        // Bookmarks and snippets pass through as typed internal targets
        assert_eq!(
            classify_vault_event_path(&root, &root.join(".scription/bookmarks.json"), &excluded),
            VaultEventTarget::Bookmarks
        );
        assert_eq!(
            classify_vault_event_path(&root, &root.join(".scription/snippets/custom.css"), &excluded),
            VaultEventTarget::Snippets
        );

        // Other `.scription/` metadata is ignored
        assert_eq!(
            classify_vault_event_path(&root, &root.join(".scription/layout.json"), &excluded),
            VaultEventTarget::Ignored
        );
        assert_eq!(
            classify_vault_event_path(&root, &root.join(".scription/settings.json"), &excluded),
            VaultEventTarget::Ignored
        );

        // `.git/`, temp files, outside paths, and excluded folders are ignored
        assert_eq!(
            classify_vault_event_path(&root, &root.join(".git/index"), &excluded),
            VaultEventTarget::Ignored
        );
        assert_eq!(
            classify_vault_event_path(&root, &root.join("notes/.scription-tmp-123"), &excluded),
            VaultEventTarget::Ignored
        );
        assert_eq!(
            classify_vault_event_path(&root, &root.join("notes/draft.swp"), &excluded),
            VaultEventTarget::Ignored
        );
        assert_eq!(
            classify_vault_event_path(&root, &root.join("notes/backup~"), &excluded),
            VaultEventTarget::Ignored
        );
        assert_eq!(
            classify_vault_event_path(&root, &root.join("node_modules/pkg/index.md"), &excluded),
            VaultEventTarget::Ignored
        );
        assert_eq!(
            classify_vault_event_path(&root, &root.join("sub/node_modules/a.md"), &excluded),
            VaultEventTarget::Ignored
        );
        assert_eq!(
            classify_vault_event_path(&root, &root.join("archive/drafts/old.md"), &excluded),
            VaultEventTarget::Ignored
        );
        assert_eq!(
            classify_vault_event_path(&root, &root.join("archive/keep/ok.md"), &excluded),
            VaultEventTarget::VaultEntry(String::from("archive/keep/ok.md"))
        );
        assert_eq!(
            classify_vault_event_path(&root, Path::new("/outside/secret.md"), &excluded),
            VaultEventTarget::Ignored
        );
    }

    #[test]
    fn strip_vault_prefix_handles_windows_verbatim_prefix_mismatch() {
        let verbatim_root = Path::new(r"\\?\vault-root");
        let plain_event = Path::new("vault-root/notes/daily.md");
        assert_eq!(
            classify_vault_event_path(verbatim_root, plain_event, &[]),
            VaultEventTarget::VaultEntry(String::from("notes/daily.md"))
        );
    }
}
