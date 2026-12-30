pub mod crypto;
pub mod git;
pub mod keyring_store;

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::security::{
    atomic_write_file, is_valid_snippet_file_name, parse_safe_relative_components,
    read_bounded_bytes, sha256_hex, MAX_ATTACHMENT_BYTES, MAX_SETTINGS_BYTES, MAX_SNIPPET_BYTES,
    MAX_TREE_DEPTH, VAULT_META_DIR, VAULT_SNIPPETS_DIR,
};
use crate::settings::load_vault_settings;
use crate::state::recent_vault_id;
use crate::watcher::{is_excluded_folder_segment, is_temp_file_name, SelfWriteRegistry};

use self::crypto::{
    decrypt_envelope, derive_master_key, encrypt_envelope, generate_random_hex,
    validate_passphrase, KdfParams, MasterKey, INKSYNC_CIPHER_NAME, INKSYNC_FORMAT_VERSION,
};
use self::git::{
    check_git_available, checkout_remote_tip, commit_all_and_push, detect_repo_object_format,
    ensure_shadow_repo, fetch_remote_branch, validate_branch_name, validate_remote_url,
};
use self::keyring_store::{
    delete_os_secret, has_saved_secret, resolve_secret, store_os_secret, InksyncSecretCache,
    SecretKind,
};

const INKSYNC_CONFIG_FILE: &str = "inksync-config.json";
const INKSYNC_STATE_FILE: &str = "inksync-state.json";
const INKSYNC_REPO_DIR: &str = "inksync-repo";
const REMOTE_HEADER_FILE: &str = "inksync.json";
const REMOTE_MANIFEST_FILE: &str = "manifest.enc";
const REMOTE_BLOBS_DIR: &str = "blobs";
const MANIFEST_AAD: &[u8] = b"inksync:v1:manifest";
const MANIFEST_VERSION: u32 = 1;
const MAX_MANIFEST_BYTES: u64 = 16 * 1024 * 1024;
const MAX_SYNC_FILES: usize = 20_000;
const MAX_DEVICE_NAME_CHARS: usize = 64;
const MAX_STORED_CONFLICTS: usize = 32;
const DEFAULT_BRANCH: &str = "main";
const DEFAULT_INTERVAL_MINUTES: u32 = 5;
const MAX_INTERVAL_MINUTES: u32 = 1_440;

const SYNCABLE_META_BOOKMARKS: &str = ".inktine/bookmarks.json";
const SYNCABLE_META_SETTINGS: &str = ".inktine/settings.json";
const SYNCABLE_META_SNIPPETS_PREFIX: &str = ".inktine/snippets/";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InksyncAuthMode {
    #[default]
    System,
    HttpsToken,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InksyncConflictEntry {
    pub relative_path: String,
    pub conflict_copy_path: String,
    pub detected_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct InksyncConfig {
    pub enabled: bool,
    pub remote_url: String,
    pub branch: String,
    pub auth_mode: InksyncAuthMode,
    pub auto_sync_on_open: bool,
    pub auto_sync_interval_minutes: u32,
    pub device_name: String,
    pub remember_passphrase: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_synced_at_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_synced_commit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    #[serde(default)]
    pub last_conflicts: Vec<InksyncConflictEntry>,
}

impl Default for InksyncConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            remote_url: String::new(),
            branch: String::from(DEFAULT_BRANCH),
            auth_mode: InksyncAuthMode::System,
            auto_sync_on_open: true,
            auto_sync_interval_minutes: DEFAULT_INTERVAL_MINUTES,
            device_name: default_device_name(),
            remember_passphrase: true,
            last_synced_at_ms: None,
            last_synced_commit: None,
            last_error: None,
            last_conflicts: Vec::new(),
        }
    }
}

impl InksyncConfig {
    pub fn sanitized(mut self) -> Self {
        self.remote_url = self.remote_url.trim().to_owned();
        self.branch = validate_branch_name(&self.branch)
            .unwrap_or_else(|_| String::from(DEFAULT_BRANCH));
        self.auto_sync_interval_minutes = sanitize_interval_minutes(self.auto_sync_interval_minutes);
        self.device_name = sanitize_device_name(&self.device_name);
        if self.last_conflicts.len() > MAX_STORED_CONFLICTS {
            self.last_conflicts.truncate(MAX_STORED_CONFLICTS);
        }
        self
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InksyncStatus {
    pub git_available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub git_version: Option<String>,
    pub config: InksyncConfig,
    pub has_saved_passphrase: bool,
    pub has_saved_token: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InksyncSetupRequest {
    pub remote_url: String,
    pub branch: String,
    pub auth_mode: InksyncAuthMode,
    pub https_token: Option<String>,
    pub passphrase: String,
    pub remember_passphrase: bool,
    pub auto_sync_on_open: bool,
    pub auto_sync_interval_minutes: u32,
    pub device_name: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InksyncPreferencesPatch {
    pub auto_sync_on_open: bool,
    pub auto_sync_interval_minutes: u32,
    pub device_name: String,
    pub auth_mode: InksyncAuthMode,
    pub https_token: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InksyncRunResult {
    pub status: InksyncStatus,
    pub pushed: bool,
    pub pulled_files: Vec<String>,
    pub pushed_files: Vec<String>,
    pub deleted_local_files: Vec<String>,
    pub deleted_remote_files: Vec<String>,
    pub conflicts: Vec<InksyncConflictEntry>,
    pub bookmarks_changed: bool,
    pub snippets_changed: bool,
    pub vault_settings_changed: bool,
    pub total_synced_files: usize,
    pub initialized_remote: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteSyncHeader {
    pub format_version: u32,
    pub vault_id: String,
    pub cipher: String,
    pub kdf: KdfParams,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ManifestEntry {
    pub blob_id: String,
    pub sha256: String,
    pub byte_len: u64,
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EncryptedManifest {
    pub version: u32,
    pub updated_at_ms: u64,
    pub entries: BTreeMap<String, ManifestEntry>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct LocalSyncState {
    pub vault_id: String,
    pub last_synced_commit: Option<String>,
    pub base_hashes: BTreeMap<String, String>,
}

#[derive(Debug, Clone)]
struct LocalFileSnapshot {
    sha256: String,
    modified_ms: u64,
    disk_path: PathBuf,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| u64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

fn sanitize_interval_minutes(raw: u32) -> u32 {
    raw.min(MAX_INTERVAL_MINUTES)
}

fn default_device_name() -> String {
    let os = std::env::consts::OS;
    let candidate = std::env::var("HOSTNAME")
        .or_else(|_| std::env::var("COMPUTERNAME"))
        .unwrap_or_else(|_| format!("inktine-{os}"));
    sanitize_device_name(&candidate)
}

fn sanitize_device_name(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_DEVICE_NAME_CHARS)
        .collect();
    if cleaned.is_empty() {
        format!("inktine-{}", std::env::consts::OS)
    } else {
        cleaned
    }
}

pub fn vault_keyring_id(vault_root: &Path) -> String {
    recent_vault_id(&vault_root.to_string_lossy())
}

fn config_file_path(vault_root: &Path) -> PathBuf {
    vault_root.join(VAULT_META_DIR).join(INKSYNC_CONFIG_FILE)
}

fn state_file_path(vault_root: &Path) -> PathBuf {
    vault_root.join(VAULT_META_DIR).join(INKSYNC_STATE_FILE)
}

fn shadow_repo_path(vault_root: &Path) -> PathBuf {
    vault_root.join(VAULT_META_DIR).join(INKSYNC_REPO_DIR)
}

fn ensure_meta_dir(vault_root: &Path) -> Result<PathBuf, String> {
    let dir = vault_root.join(VAULT_META_DIR);
    match fs::symlink_metadata(&dir) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err(String::from("Internal .inktine path must be a regular directory"));
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            fs::create_dir_all(&dir)
                .map_err(|e| format!("Failed to create .inktine directory: {e}"))?;
        }
        Err(err) => return Err(format!("Failed to inspect .inktine directory: {err}")),
    }
    let canonical =
        fs::canonicalize(&dir).map_err(|e| format!("Failed to resolve .inktine directory: {e}"))?;
    if !canonical.starts_with(vault_root) {
        return Err(String::from(".inktine directory escapes vault boundary"));
    }
    Ok(canonical)
}

pub fn load_inksync_config(vault_root: &Path) -> Result<InksyncConfig, String> {
    let path = config_file_path(vault_root);
    match fs::symlink_metadata(&path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_file() {
                return Err(String::from("Invalid inksync-config.json file type"));
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return Ok(InksyncConfig::default());
        }
        Err(err) => return Err(format!("Failed to inspect inksync-config.json: {err}")),
    }

    let bytes = read_bounded_bytes(&path, MAX_SETTINGS_BYTES)?;
    let parsed: InksyncConfig = serde_json::from_slice(&bytes).unwrap_or_default();
    Ok(parsed.sanitized())
}

pub fn save_inksync_config(
    vault_root: &Path,
    config: &InksyncConfig,
) -> Result<InksyncConfig, String> {
    let meta_dir = ensure_meta_dir(vault_root)?;
    let clean = config.clone().sanitized();
    let payload = serde_json::to_vec_pretty(&clean)
        .map_err(|e| format!("Failed to serialize Inksync config: {e}"))?;
    atomic_write_file(&meta_dir.join(INKSYNC_CONFIG_FILE), &payload)?;
    Ok(clean)
}

fn load_local_sync_state(vault_root: &Path) -> Result<LocalSyncState, String> {
    let path = state_file_path(vault_root);
    match fs::symlink_metadata(&path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_file() {
                return Ok(LocalSyncState::default());
            }
        }
        Err(_) => return Ok(LocalSyncState::default()),
    }
    let bytes = read_bounded_bytes(&path, MAX_MANIFEST_BYTES)?;
    Ok(serde_json::from_slice(&bytes).unwrap_or_default())
}

fn save_local_sync_state(vault_root: &Path, state: &LocalSyncState) -> Result<(), String> {
    let meta_dir = ensure_meta_dir(vault_root)?;
    let payload = serde_json::to_vec_pretty(state)
        .map_err(|e| format!("Failed to serialize Inksync state: {e}"))?;
    atomic_write_file(&meta_dir.join(INKSYNC_STATE_FILE), &payload)
}

pub fn get_inksync_status(
    vault_root: &Path,
    cache: &InksyncSecretCache,
) -> Result<InksyncStatus, String> {
    let (git_available, git_version) = match check_git_available() {
        Ok(ver) => (true, Some(ver)),
        Err(_) => (false, None),
    };
    let config = load_inksync_config(vault_root)?;
    let vault_key = vault_keyring_id(vault_root);

    let has_saved_passphrase = if !config.enabled {
        false
    } else if config.remember_passphrase {
        has_saved_secret(cache, &vault_key, SecretKind::Passphrase)
    } else {
        cache.get(&vault_key, SecretKind::Passphrase).is_some()
    };

    let has_saved_token = if !config.enabled || config.auth_mode != InksyncAuthMode::HttpsToken {
        false
    } else {
        has_saved_secret(cache, &vault_key, SecretKind::HttpsToken)
    };

    Ok(InksyncStatus {
        git_available,
        git_version,
        config,
        has_saved_passphrase,
        has_saved_token,
    })
}

fn is_valid_blob_id(blob_id: &str) -> bool {
    (16..=64).contains(&blob_id.len())
        && blob_id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_syncable_meta_path(rel_path: &str) -> bool {
    if matches!(rel_path, SYNCABLE_META_BOOKMARKS | SYNCABLE_META_SETTINGS) {
        return true;
    }
    if let Some(name) = rel_path.strip_prefix(SYNCABLE_META_SNIPPETS_PREFIX) {
        return is_valid_snippet_file_name(name);
    }
    false
}

/// Strict allowlist for any relative path crossing the encrypted sync boundary.
pub fn is_allowed_sync_path(rel_path: &str) -> bool {
    if is_syncable_meta_path(rel_path) {
        return true;
    }
    let Ok(segments) = parse_safe_relative_components(rel_path) else {
        return false;
    };
    if segments.len() > MAX_TREE_DEPTH {
        return false;
    }
    !segments
        .iter()
        .any(|seg| seg.eq_ignore_ascii_case(".git") || is_temp_file_name(seg))
}

fn resolve_sync_disk_path_for_write(vault_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    if !is_allowed_sync_path(rel_path) {
        return Err(format!("Blocked unsafe path in encrypted manifest: {rel_path}"));
    }

    let mut current = vault_root.to_path_buf();
    let segments: Vec<&str> = rel_path.split('/').collect();
    if segments.is_empty() {
        return Err(String::from("Empty sync target path"));
    }

    // Create missing parent directories safely without traversing symlinks.
    for dir_seg in &segments[..segments.len() - 1] {
        current.push(dir_seg);
        match fs::symlink_metadata(&current) {
            Ok(meta) => {
                if meta.file_type().is_symlink() || !meta.is_dir() {
                    return Err(format!(
                        "Cannot sync '{rel_path}': parent path is not a regular directory"
                    ));
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir(&current)
                    .map_err(|e| format!("Failed to create directory for '{rel_path}': {e}"))?;
            }
            Err(err) => {
                return Err(format!("Failed to inspect parent directory for '{rel_path}': {err}"));
            }
        }
    }

    let canonical_parent = fs::canonicalize(&current)
        .map_err(|e| format!("Failed to resolve target directory: {e}"))?;
    if !canonical_parent.starts_with(vault_root) {
        return Err(String::from("Sync target escapes vault boundary"));
    }

    let target = canonical_parent.join(segments[segments.len() - 1]);
    if let Ok(meta) = fs::symlink_metadata(&target)
        && (meta.file_type().is_symlink() || meta.is_dir())
    {
        return Err(format!(
            "Cannot write synced file '{rel_path}': target is a symlink or directory"
        ));
    }

    Ok(target)
}

fn remove_synced_local_file(vault_root: &Path, rel_path: &str) -> Result<bool, String> {
    if !is_allowed_sync_path(rel_path) {
        return Err(format!("Blocked unsafe delete path in manifest: {rel_path}"));
    }
    let mut current = vault_root.to_path_buf();
    for seg in rel_path.split('/') {
        current.push(seg);
        match fs::symlink_metadata(&current) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err(String::from("Refusing to traverse symbolic link during sync delete"));
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(err) => return Err(format!("Failed to inspect '{rel_path}': {err}")),
        }
    }

    let canonical =
        fs::canonicalize(&current).map_err(|e| format!("Failed to resolve '{rel_path}': {e}"))?;
    if !canonical.starts_with(vault_root) || canonical == vault_root {
        return Err(String::from("Delete target escapes vault boundary"));
    }
    let meta = fs::symlink_metadata(&canonical)
        .map_err(|e| format!("Failed to inspect '{rel_path}': {e}"))?;
    if !meta.is_file() {
        return Ok(false);
    }

    fs::remove_file(&canonical)
        .map_err(|e| format!("Failed to remove deleted synced file '{rel_path}': {e}"))?;

    // Prune empty non-internal parent directories left behind by remote deletes.
    if !is_syncable_meta_path(rel_path) {
        let mut cursor = canonical.parent().map(Path::to_path_buf);
        while let Some(dir) = cursor {
            if dir == vault_root || !dir.starts_with(vault_root) {
                break;
            }
            let is_empty = fs::read_dir(&dir)
                .map(|mut it| it.next().is_none())
                .unwrap_or(false);
            if !is_empty {
                break;
            }
            let next_parent = dir.parent().map(Path::to_path_buf);
            if fs::remove_dir(&dir).is_err() {
                break;
            }
            cursor = next_parent;
        }
    }

    Ok(true)
}

fn file_modified_epoch_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .and_then(|d| u64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

fn collect_vault_files_recursive(
    vault_root: &Path,
    dir: &Path,
    prefix: &str,
    depth: usize,
    excluded_folders: &[String],
    out: &mut BTreeMap<String, LocalFileSnapshot>,
) -> Result<(), String> {
    if depth >= MAX_TREE_DEPTH || out.len() >= MAX_SYNC_FILES {
        return Ok(());
    }

    let entries = fs::read_dir(dir)
        .map_err(|e| format!("Failed to scan vault directory during Inksync: {e}"))?;

    for entry in entries.flatten() {
        if out.len() >= MAX_SYNC_FILES {
            break;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if name.eq_ignore_ascii_case(".git")
            || is_temp_file_name(&name)
            || (depth == 0 && name.eq_ignore_ascii_case(VAULT_META_DIR))
        {
            continue;
        }

        let rel_path = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };

        if file_type.is_dir() {
            if is_excluded_folder_segment(&name, &rel_path, excluded_folders) {
                continue;
            }
            collect_vault_files_recursive(
                vault_root,
                &entry.path(),
                &rel_path,
                depth + 1,
                excluded_folders,
                out,
            )?;
        } else if file_type.is_file() {
            if !is_allowed_sync_path(&rel_path) {
                continue;
            }
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if meta.len() > MAX_ATTACHMENT_BYTES {
                // Skip oversized files (> 25 MB) rather than aborting the whole vault sync.
                continue;
            }
            let Ok(canonical) = fs::canonicalize(&path) else {
                continue;
            };
            if !canonical.starts_with(vault_root) {
                continue;
            }
            let bytes = read_bounded_bytes(&canonical, MAX_ATTACHMENT_BYTES)?;
            let sha256 = sha256_hex(&bytes);
            out.insert(
                rel_path,
                LocalFileSnapshot {
                    sha256,
                    modified_ms: file_modified_epoch_ms(&meta),
                    disk_path: canonical,
                },
            );
        }
    }

    Ok(())
}

fn collect_syncable_meta_files(
    vault_root: &Path,
    out: &mut BTreeMap<String, LocalFileSnapshot>,
) -> Result<(), String> {
    let meta_dir = vault_root.join(VAULT_META_DIR);
    let Ok(dir_meta) = fs::symlink_metadata(&meta_dir) else {
        return Ok(());
    };
    if dir_meta.file_type().is_symlink() || !dir_meta.is_dir() {
        return Ok(());
    }

    for (rel_path, file_name, max_bytes) in [
        (SYNCABLE_META_BOOKMARKS, "bookmarks.json", MAX_SETTINGS_BYTES * 8),
        (SYNCABLE_META_SETTINGS, "settings.json", MAX_SETTINGS_BYTES),
    ] {
        let candidate = meta_dir.join(file_name);
        if let Ok(meta) = fs::symlink_metadata(&candidate)
            && !meta.file_type().is_symlink()
            && meta.is_file()
            && let Ok(canonical) = fs::canonicalize(&candidate)
            && canonical.starts_with(vault_root)
            && let Ok(bytes) = read_bounded_bytes(&canonical, max_bytes)
        {
            out.insert(
                rel_path.to_owned(),
                LocalFileSnapshot {
                    sha256: sha256_hex(&bytes),
                    modified_ms: file_modified_epoch_ms(&meta),
                    disk_path: canonical,
                },
            );
        }
    }

    let snippets_dir = meta_dir.join(VAULT_SNIPPETS_DIR);
    if let Ok(snip_meta) = fs::symlink_metadata(&snippets_dir)
        && !snip_meta.file_type().is_symlink()
        && snip_meta.is_dir()
        && let Ok(entries) = fs::read_dir(&snippets_dir)
    {
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if ft.is_symlink() || !ft.is_file() {
                continue;
            }
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if !is_valid_snippet_file_name(&name) {
                continue;
            }
            let path = entry.path();
            if let Ok(meta) = fs::symlink_metadata(&path)
                && let Ok(canonical) = fs::canonicalize(&path)
                && canonical.starts_with(vault_root)
                && let Ok(bytes) = read_bounded_bytes(&canonical, MAX_SNIPPET_BYTES)
            {
                let rel_path = format!("{SYNCABLE_META_SNIPPETS_PREFIX}{name}");
                out.insert(
                    rel_path,
                    LocalFileSnapshot {
                        sha256: sha256_hex(&bytes),
                        modified_ms: file_modified_epoch_ms(&meta),
                        disk_path: canonical,
                    },
                );
            }
        }
    }

    Ok(())
}

fn collect_local_vault_snapshot(
    vault_root: &Path,
) -> Result<BTreeMap<String, LocalFileSnapshot>, String> {
    let vault_settings = load_vault_settings(vault_root).unwrap_or_default();
    let mut files = BTreeMap::new();
    collect_vault_files_recursive(
        vault_root,
        vault_root,
        "",
        0,
        &vault_settings.excluded_folders,
        &mut files,
    )?;
    collect_syncable_meta_files(vault_root, &mut files)?;
    Ok(files)
}

/// Convert Unix epoch seconds to UTC `YYYY-MM-DD HH-MM-SS` using Howard Hinnant's civil algorithm.
fn format_utc_timestamp_for_filename(epoch_secs: u64) -> String {
    let days = (epoch_secs / 86_400) as i64;
    let secs_of_day = epoch_secs % 86_400;
    let hour = secs_of_day / 3_600;
    let minute = (secs_of_day % 3_600) / 60;
    let second = secs_of_day % 60;

    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if month <= 2 { 1 } else { 0 };

    format!("{year:04}-{month:02}-{day:02} {hour:02}-{minute:02}-{second:02}")
}

fn build_unique_conflict_path(
    rel_path: &str,
    existing_paths: &BTreeSet<String>,
    timestamp_ms: u64,
) -> String {
    let stamp = format_utc_timestamp_for_filename(timestamp_ms / 1_000);
    let (dir_prefix, file_name) = match rel_path.rsplit_once('/') {
        Some((dir, name)) => (format!("{dir}/"), name),
        None => (String::new(), rel_path),
    };

    let (stem, ext) = match file_name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && !e.is_empty() => (s, format!(".{e}")),
        _ => (file_name, String::new()),
    };

    let first = format!("{dir_prefix}{stem} (inksync conflict {stamp}){ext}");
    if !existing_paths.contains(&first) {
        return first;
    }

    for idx in 2..=999 {
        let candidate = format!("{dir_prefix}{stem} (inksync conflict {stamp}-{idx}){ext}");
        if !existing_paths.contains(&candidate) {
            return candidate;
        }
    }

    format!(
        "{dir_prefix}{stem} (inksync conflict {stamp}-{}){ext}",
        generate_random_hex(4)
    )
}

fn blob_aad(blob_id: &str) -> Vec<u8> {
    format!("inksync:v1:blob:{blob_id}").into_bytes()
}

fn blob_file_path(repo_dir: &Path, blob_id: &str) -> PathBuf {
    repo_dir
        .join(REMOTE_BLOBS_DIR)
        .join(format!("{blob_id}.enc"))
}

fn read_and_decrypt_blob(
    repo_dir: &Path,
    key: &MasterKey,
    entry: &ManifestEntry,
) -> Result<Vec<u8>, String> {
    if !is_valid_blob_id(&entry.blob_id) {
        return Err(format!("Invalid blob identifier in manifest: {}", entry.blob_id));
    }
    let path = blob_file_path(repo_dir, &entry.blob_id);
    // Ciphertext adds 4-byte magic + 24-byte nonce + 16-byte Poly1305 tag.
    let envelope = read_bounded_bytes(&path, MAX_ATTACHMENT_BYTES + 128)
        .map_err(|e| format!("Missing or unreadable encrypted blob '{}': {e}", entry.blob_id))?;
    let plaintext = decrypt_envelope(key, &blob_aad(&entry.blob_id), &envelope)?;
    let actual_sha = sha256_hex(&plaintext);
    if actual_sha != entry.sha256 {
        return Err(format!(
            "Integrity mismatch for encrypted blob '{}'",
            entry.blob_id
        ));
    }
    Ok(plaintext)
}

fn encrypt_and_write_blob(
    repo_dir: &Path,
    key: &MasterKey,
    plaintext: &[u8],
    modified_ms: u64,
) -> Result<ManifestEntry, String> {
    let blobs_dir = repo_dir.join(REMOTE_BLOBS_DIR);
    if !blobs_dir.exists() {
        fs::create_dir_all(&blobs_dir)
            .map_err(|e| format!("Failed to create blobs directory: {e}"))?;
    }
    let blob_id = generate_random_hex(16);
    let envelope = encrypt_envelope(key, &blob_aad(&blob_id), plaintext)?;
    atomic_write_file(&blob_file_path(repo_dir, &blob_id), &envelope)?;

    Ok(ManifestEntry {
        blob_id,
        sha256: sha256_hex(plaintext),
        byte_len: plaintext.len() as u64,
        updated_at_ms: modified_ms,
    })
}

fn write_remote_header(repo_dir: &Path, header: &RemoteSyncHeader) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(header)
        .map_err(|e| format!("Failed to serialize inksync.json: {e}"))?;
    atomic_write_file(&repo_dir.join(REMOTE_HEADER_FILE), &bytes)
}

fn read_remote_header(repo_dir: &Path) -> Result<RemoteSyncHeader, String> {
    let path = repo_dir.join(REMOTE_HEADER_FILE);
    let bytes = read_bounded_bytes(&path, MAX_SETTINGS_BYTES).map_err(|_| {
        String::from(
            "Remote repository is not empty and does not contain a valid inksync.json header. Use an empty repository or an existing Inksync repository.",
        )
    })?;
    let header: RemoteSyncHeader = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Invalid inksync.json format in remote repository: {e}"))?;
    if header.format_version != INKSYNC_FORMAT_VERSION {
        return Err(format!(
            "Unsupported Inksync repository format version: {}",
            header.format_version
        ));
    }
    if header.cipher != INKSYNC_CIPHER_NAME {
        return Err(format!("Unsupported Inksync cipher: {}", header.cipher));
    }
    header.kdf.validate()?;
    Ok(header)
}

fn read_remote_manifest(repo_dir: &Path, key: &MasterKey) -> Result<EncryptedManifest, String> {
    let path = repo_dir.join(REMOTE_MANIFEST_FILE);
    let envelope = read_bounded_bytes(&path, MAX_MANIFEST_BYTES)
        .map_err(|e| format!("Failed to read manifest.enc from remote repository: {e}"))?;
    let plaintext = decrypt_envelope(key, MANIFEST_AAD, &envelope)?;
    let mut manifest: EncryptedManifest = serde_json::from_slice(&plaintext)
        .map_err(|e| format!("Corrupted decrypted manifest JSON: {e}"))?;
    if manifest.version != MANIFEST_VERSION {
        return Err(format!("Unsupported manifest version: {}", manifest.version));
    }
    // Theme preferences are device-local; silently ignore legacy `.inktine/theme.json` entries
    // from older snapshots instead of rejecting the manifest.
    manifest.entries.remove(".inktine/theme.json");
    for (rel_path, entry) in &manifest.entries {
        if !is_allowed_sync_path(rel_path) {
            return Err(format!("Unsafe path rejected in remote manifest: {rel_path}"));
        }
        if !is_valid_blob_id(&entry.blob_id) {
            return Err(format!("Invalid blob id rejected in remote manifest: {}", entry.blob_id));
        }
    }
    Ok(manifest)
}

fn write_remote_manifest(
    repo_dir: &Path,
    key: &MasterKey,
    manifest: &EncryptedManifest,
) -> Result<(), String> {
    let plaintext = serde_json::to_vec(manifest)
        .map_err(|e| format!("Failed to serialize manifest: {e}"))?;
    let envelope = encrypt_envelope(key, MANIFEST_AAD, &plaintext)?;
    atomic_write_file(&repo_dir.join(REMOTE_MANIFEST_FILE), &envelope)
}

fn prune_orphan_blobs(repo_dir: &Path, manifest: &EncryptedManifest) {
    let blobs_dir = repo_dir.join(REMOTE_BLOBS_DIR);
    let Ok(entries) = fs::read_dir(&blobs_dir) else {
        return;
    };
    let live_ids: BTreeSet<&str> = manifest
        .entries
        .values()
        .map(|entry| entry.blob_id.as_str())
        .collect();

    for entry in entries.flatten() {
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        let Some(stem) = name.strip_suffix(".enc") else {
            continue;
        };
        if !live_ids.contains(stem) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

struct SyncCycleOutput {
    pushed: bool,
    pulled_files: Vec<String>,
    pushed_files: Vec<String>,
    deleted_local_files: Vec<String>,
    deleted_remote_files: Vec<String>,
    conflicts: Vec<InksyncConflictEntry>,
    bookmarks_changed: bool,
    snippets_changed: bool,
    vault_settings_changed: bool,
    total_synced_files: usize,
    initialized_remote: bool,
    head_commit: String,
    new_state: LocalSyncState,
}

fn mark_meta_change(
    rel_path: &str,
    bookmarks_changed: &mut bool,
    snippets_changed: &mut bool,
    vault_settings_changed: &mut bool,
) {
    if rel_path == SYNCABLE_META_BOOKMARKS {
        *bookmarks_changed = true;
    } else if rel_path == SYNCABLE_META_SETTINGS {
        *vault_settings_changed = true;
    } else if rel_path.starts_with(SYNCABLE_META_SNIPPETS_PREFIX) {
        *snippets_changed = true;
    }
}

#[allow(clippy::too_many_arguments)]
fn execute_sync_cycle(
    vault_root: &Path,
    config: &InksyncConfig,
    passphrase: &str,
    https_token: Option<&str>,
    self_writes: &SelfWriteRegistry,
    allow_local_file_protocol: bool,
    kdf_override: Option<KdfParams>,
    preferred_object_format: Option<&str>,
) -> Result<SyncCycleOutput, String> {
    let repo_dir = shadow_repo_path(vault_root);
    ensure_shadow_repo(
        &repo_dir,
        &config.remote_url,
        &config.branch,
        preferred_object_format,
        allow_local_file_protocol,
    )?;

    let remote_tip = fetch_remote_branch(
        &repo_dir,
        &config.branch,
        https_token,
        allow_local_file_protocol,
    )?;

    let mut local_state = load_local_sync_state(vault_root)?;
    local_state.base_hashes.remove(".inktine/theme.json");
    let (header, key, remote_manifest, initialized_remote) = if remote_tip.is_some() {
        checkout_remote_tip(&repo_dir, &config.branch, allow_local_file_protocol)?;
        let header = read_remote_header(&repo_dir)?;
        let key = derive_master_key(passphrase, &header.kdf)?;
        let manifest = read_remote_manifest(&repo_dir, &key)?;
        // If connecting to a different remote vault_id, clear stale base hashes so no local file is deleted.
        if !local_state.vault_id.is_empty() && local_state.vault_id != header.vault_id {
            local_state.base_hashes.clear();
        }
        (header, key, manifest, false)
    } else {
        // Fresh empty remote repository: initialize inksync.json and empty baseline manifest.
        validate_passphrase(passphrase)?;
        let kdf = kdf_override.unwrap_or_else(KdfParams::generate_default);
        let header = RemoteSyncHeader {
            format_version: INKSYNC_FORMAT_VERSION,
            vault_id: generate_random_hex(16),
            cipher: String::from(INKSYNC_CIPHER_NAME),
            kdf,
        };
        let key = derive_master_key(passphrase, &header.kdf)?;
        let manifest = EncryptedManifest {
            version: MANIFEST_VERSION,
            updated_at_ms: now_ms(),
            entries: BTreeMap::new(),
        };
        local_state.base_hashes.clear();
        (header, key, manifest, true)
    };

    let local_files = collect_local_vault_snapshot(vault_root)?;

    let mut all_paths: BTreeSet<String> = BTreeSet::new();
    for path in local_state.base_hashes.keys() {
        all_paths.insert(path.clone());
    }
    for path in local_files.keys() {
        all_paths.insert(path.clone());
    }
    for path in remote_manifest.entries.keys() {
        all_paths.insert(path.clone());
    }

    let mut next_entries: BTreeMap<String, ManifestEntry> = BTreeMap::new();
    let mut next_base_hashes: BTreeMap<String, String> = BTreeMap::new();
    let mut pulled_files = Vec::new();
    let mut pushed_files = Vec::new();
    let mut deleted_local_files = Vec::new();
    let mut deleted_remote_files = Vec::new();
    let mut conflicts = Vec::new();
    let mut bookmarks_changed = false;
    let mut snippets_changed = false;
    let mut vault_settings_changed = false;
    let mut manifest_changed = initialized_remote;
    let cycle_ts = now_ms();

    let mut occupied_paths: BTreeSet<String> = local_files.keys().cloned().collect();
    for path in remote_manifest.entries.keys() {
        occupied_paths.insert(path.clone());
    }

    for rel_path in all_paths {
        let base_hash = local_state.base_hashes.get(&rel_path).map(String::as_str);
        let local_snap = local_files.get(&rel_path);
        let remote_entry = remote_manifest.entries.get(&rel_path);

        let local_hash = local_snap.map(|s| s.sha256.as_str());
        let remote_hash = remote_entry.map(|e| e.sha256.as_str());

        if local_hash == remote_hash {
            if let Some(entry) = remote_entry {
                next_entries.insert(rel_path.clone(), entry.clone());
                next_base_hashes.insert(rel_path, entry.sha256.clone());
            }
            continue;
        }

        let local_changed = local_hash != base_hash;
        let remote_changed = remote_hash != base_hash;

        if !local_changed && remote_changed {
            // Remote-only change: pull or delete locally.
            if let Some(entry) = remote_entry {
                let plaintext = read_and_decrypt_blob(&repo_dir, &key, entry)?;
                let disk_target = resolve_sync_disk_path_for_write(vault_root, &rel_path)?;
                atomic_write_file(&disk_target, &plaintext)?;
                self_writes.record(disk_target, entry.sha256.clone());

                next_entries.insert(rel_path.clone(), entry.clone());
                next_base_hashes.insert(rel_path.clone(), entry.sha256.clone());
                mark_meta_change(
                    &rel_path,
                    &mut bookmarks_changed,
                    &mut snippets_changed,
                    &mut vault_settings_changed,
                );
                pulled_files.push(rel_path);
            } else {
                // Deleted on remote, untouched locally.
                if remove_synced_local_file(vault_root, &rel_path)? {
                    mark_meta_change(
                        &rel_path,
                        &mut bookmarks_changed,
                        &mut snippets_changed,
                        &mut vault_settings_changed,
                    );
                    deleted_local_files.push(rel_path);
                }
            }
            continue;
        }

        if local_changed && !remote_changed {
            // Local-only change: push encrypted blob or delete from remote manifest.
            if let Some(snap) = local_snap {
                let bytes = read_bounded_bytes(&snap.disk_path, MAX_ATTACHMENT_BYTES)?;
                let entry = encrypt_and_write_blob(&repo_dir, &key, &bytes, snap.modified_ms)?;
                next_entries.insert(rel_path.clone(), entry);
                next_base_hashes.insert(rel_path.clone(), snap.sha256.clone());
                pushed_files.push(rel_path);
                manifest_changed = true;
            } else if remote_entry.is_some() {
                deleted_remote_files.push(rel_path);
                manifest_changed = true;
            }
            continue;
        }

        // Both sides diverged from base. Preserve zero data loss.
        match (local_snap, remote_entry) {
            (Some(snap), Some(rem)) => {
                if is_syncable_meta_path(&rel_path) {
                    // For internal JSON/CSS metadata, resolve cleanly by newer timestamp
                    // without creating stray conflict files inside `.inktine/`.
                    if rem.updated_at_ms > snap.modified_ms {
                        let plaintext = read_and_decrypt_blob(&repo_dir, &key, rem)?;
                        let disk_target = resolve_sync_disk_path_for_write(vault_root, &rel_path)?;
                        atomic_write_file(&disk_target, &plaintext)?;
                        self_writes.record(disk_target, rem.sha256.clone());
                        next_entries.insert(rel_path.clone(), rem.clone());
                        next_base_hashes.insert(rel_path.clone(), rem.sha256.clone());
                        mark_meta_change(
                            &rel_path,
                            &mut bookmarks_changed,
                            &mut snippets_changed,
                            &mut vault_settings_changed,
                        );
                        pulled_files.push(rel_path);
                    } else {
                        let bytes = read_bounded_bytes(&snap.disk_path, MAX_ATTACHMENT_BYTES)?;
                        let entry =
                            encrypt_and_write_blob(&repo_dir, &key, &bytes, snap.modified_ms)?;
                        next_entries.insert(rel_path.clone(), entry);
                        next_base_hashes.insert(rel_path.clone(), snap.sha256.clone());
                        pushed_files.push(rel_path);
                        manifest_changed = true;
                    }
                } else {
                    // User note / attachment conflict: keep local intact, write remote as conflict copy.
                    let local_bytes = read_bounded_bytes(&snap.disk_path, MAX_ATTACHMENT_BYTES)?;
                    let local_entry =
                        encrypt_and_write_blob(&repo_dir, &key, &local_bytes, snap.modified_ms)?;
                    next_entries.insert(rel_path.clone(), local_entry);
                    next_base_hashes.insert(rel_path.clone(), snap.sha256.clone());
                    pushed_files.push(rel_path.clone());

                    let remote_bytes = read_and_decrypt_blob(&repo_dir, &key, rem)?;
                    let conflict_path =
                        build_unique_conflict_path(&rel_path, &occupied_paths, cycle_ts);
                    occupied_paths.insert(conflict_path.clone());

                    let conflict_disk =
                        resolve_sync_disk_path_for_write(vault_root, &conflict_path)?;
                    atomic_write_file(&conflict_disk, &remote_bytes)?;
                    self_writes.record(conflict_disk, rem.sha256.clone());

                    let conflict_entry =
                        encrypt_and_write_blob(&repo_dir, &key, &remote_bytes, cycle_ts)?;
                    next_entries.insert(conflict_path.clone(), conflict_entry);
                    next_base_hashes.insert(conflict_path.clone(), rem.sha256.clone());
                    pulled_files.push(conflict_path.clone());

                    conflicts.push(InksyncConflictEntry {
                        relative_path: rel_path,
                        conflict_copy_path: conflict_path,
                        detected_at_ms: cycle_ts,
                    });
                    manifest_changed = true;
                }
            }
            (Some(snap), None) => {
                // Local edited while remote deleted -> preserve local edit.
                let bytes = read_bounded_bytes(&snap.disk_path, MAX_ATTACHMENT_BYTES)?;
                let entry = encrypt_and_write_blob(&repo_dir, &key, &bytes, snap.modified_ms)?;
                next_entries.insert(rel_path.clone(), entry);
                next_base_hashes.insert(rel_path.clone(), snap.sha256.clone());
                pushed_files.push(rel_path);
                manifest_changed = true;
            }
            (None, Some(rem)) => {
                // Local deleted while remote edited -> restore remote edit.
                let plaintext = read_and_decrypt_blob(&repo_dir, &key, rem)?;
                let disk_target = resolve_sync_disk_path_for_write(vault_root, &rel_path)?;
                atomic_write_file(&disk_target, &plaintext)?;
                self_writes.record(disk_target, rem.sha256.clone());
                next_entries.insert(rel_path.clone(), rem.clone());
                next_base_hashes.insert(rel_path.clone(), rem.sha256.clone());
                mark_meta_change(
                    &rel_path,
                    &mut bookmarks_changed,
                    &mut snippets_changed,
                    &mut vault_settings_changed,
                );
                pulled_files.push(rel_path);
            }
            (None, None) => {}
        }
    }

    let next_manifest = EncryptedManifest {
        version: MANIFEST_VERSION,
        updated_at_ms: cycle_ts,
        entries: next_entries,
    };

    let (head_commit, pushed) = if manifest_changed {
        if initialized_remote {
            write_remote_header(&repo_dir, &header)?;
        }
        write_remote_manifest(&repo_dir, &key, &next_manifest)?;
        prune_orphan_blobs(&repo_dir, &next_manifest);

        let commit_msg = format!(
            "inksync: encrypted snapshot ({} files)",
            next_manifest.entries.len()
        );
        commit_all_and_push(
            &repo_dir,
            &config.branch,
            &commit_msg,
            https_token,
            allow_local_file_protocol,
        )?
    } else {
        (remote_tip.unwrap_or_default(), false)
    };

    let total_synced_files = next_manifest.entries.len();
    let new_state = LocalSyncState {
        vault_id: header.vault_id,
        last_synced_commit: if head_commit.is_empty() {
            None
        } else {
            Some(head_commit.clone())
        },
        base_hashes: next_base_hashes,
    };

    Ok(SyncCycleOutput {
        pushed,
        pulled_files,
        pushed_files,
        deleted_local_files,
        deleted_remote_files,
        conflicts,
        bookmarks_changed,
        snippets_changed,
        vault_settings_changed,
        total_synced_files,
        initialized_remote,
        head_commit,
        new_state,
    })
}

fn is_hash_algorithm_mismatch_error(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    lower.contains("hash algorithm")
        || lower.contains("mismatched algorithms")
        || lower.contains("object format")
}

fn run_sync_with_retry(
    vault_root: &Path,
    config: &InksyncConfig,
    passphrase: &str,
    https_token: Option<&str>,
    self_writes: &SelfWriteRegistry,
    allow_local_file_protocol: bool,
    kdf_override: Option<KdfParams>,
) -> Result<SyncCycleOutput, String> {
    match execute_sync_cycle(
        vault_root,
        config,
        passphrase,
        https_token,
        self_writes,
        allow_local_file_protocol,
        kdf_override.clone(),
        None,
    ) {
        Ok(out) => Ok(out),
        Err(first_err) => {
            if is_hash_algorithm_mismatch_error(&first_err) {
                let repo_dir = shadow_repo_path(vault_root);
                let current_fmt = detect_repo_object_format(&repo_dir, allow_local_file_protocol)
                    .unwrap_or_else(|| String::from("sha1"));
                let alternate_fmt = if current_fmt == "sha256" {
                    "sha1"
                } else {
                    "sha256"
                };
                return execute_sync_cycle(
                    vault_root,
                    config,
                    passphrase,
                    https_token,
                    self_writes,
                    allow_local_file_protocol,
                    kdf_override,
                    Some(alternate_fmt),
                );
            }

            let lower = first_err.to_ascii_lowercase();
            let is_non_ff = lower.contains("non-fast-forward")
                || lower.contains("fetch first")
                || lower.contains("rejected");
            if is_non_ff {
                execute_sync_cycle(
                    vault_root,
                    config,
                    passphrase,
                    https_token,
                    self_writes,
                    allow_local_file_protocol,
                    kdf_override,
                    None,
                )
            } else {
                Err(first_err)
            }
        }
    }
}

pub fn setup_and_sync_inksync(
    vault_root: &Path,
    req: InksyncSetupRequest,
    cache: &InksyncSecretCache,
    self_writes: &SelfWriteRegistry,
) -> Result<InksyncRunResult, String> {
    check_git_available()?;
    let remote_url = validate_remote_url(&req.remote_url)?;
    let branch = validate_branch_name(&req.branch)?;
    validate_passphrase(&req.passphrase)?;

    let token_clean = match req.auth_mode {
        InksyncAuthMode::System => None,
        InksyncAuthMode::HttpsToken => {
            let vault_key = vault_keyring_id(vault_root);
            let provided = req
                .https_token
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if let Some(tok) = provided {
                Some(tok.to_owned())
            } else if let Some(existing) =
                resolve_secret(cache, &vault_key, SecretKind::HttpsToken, None, false)?
            {
                Some(existing.as_str().to_owned())
            } else {
                return Err(String::from(
                    "Personal Access Token is required for HTTPS Token authentication",
                ));
            }
        }
    };

    let candidate_config = InksyncConfig {
        enabled: true,
        remote_url,
        branch,
        auth_mode: req.auth_mode,
        auto_sync_on_open: req.auto_sync_on_open,
        auto_sync_interval_minutes: sanitize_interval_minutes(req.auto_sync_interval_minutes),
        device_name: sanitize_device_name(req.device_name.as_deref().unwrap_or("")),
        remember_passphrase: req.remember_passphrase,
        last_synced_at_ms: None,
        last_synced_commit: None,
        last_error: None,
        last_conflicts: Vec::new(),
    };

    let cycle = run_sync_with_retry(
        vault_root,
        &candidate_config,
        &req.passphrase,
        token_clean.as_deref(),
        self_writes,
        false,
        None,
    )?;

    // Persist secrets only after connection & decryption/push succeeded.
    let vault_key = vault_keyring_id(vault_root);
    cache.set(&vault_key, SecretKind::Passphrase, req.passphrase.clone());
    if req.remember_passphrase {
        let _ = store_os_secret(&vault_key, SecretKind::Passphrase, &req.passphrase);
    } else {
        let _ = delete_os_secret(&vault_key, SecretKind::Passphrase);
    }

    if let Some(ref tok) = token_clean {
        cache.set(&vault_key, SecretKind::HttpsToken, tok.clone());
        let _ = store_os_secret(&vault_key, SecretKind::HttpsToken, tok);
    } else if req.auth_mode == InksyncAuthMode::System {
        cache.remove(&vault_key, SecretKind::HttpsToken);
        let _ = delete_os_secret(&vault_key, SecretKind::HttpsToken);
    }

    let synced_at = now_ms();
    let final_config = save_inksync_config(
        vault_root,
        &InksyncConfig {
            last_synced_at_ms: Some(synced_at),
            last_synced_commit: if cycle.head_commit.is_empty() {
                None
            } else {
                Some(cycle.head_commit)
            },
            last_error: None,
            last_conflicts: cycle.conflicts.clone(),
            ..candidate_config
        },
    )?;
    save_local_sync_state(vault_root, &cycle.new_state)?;

    let status = get_inksync_status(vault_root, cache)?;
    Ok(InksyncRunResult {
        status: InksyncStatus {
            config: final_config,
            ..status
        },
        pushed: cycle.pushed,
        pulled_files: cycle.pulled_files,
        pushed_files: cycle.pushed_files,
        deleted_local_files: cycle.deleted_local_files,
        deleted_remote_files: cycle.deleted_remote_files,
        conflicts: cycle.conflicts,
        bookmarks_changed: cycle.bookmarks_changed,
        snippets_changed: cycle.snippets_changed,
        vault_settings_changed: cycle.vault_settings_changed,
        total_synced_files: cycle.total_synced_files,
        initialized_remote: cycle.initialized_remote,
    })
}

pub fn sync_now_inksync(
    vault_root: &Path,
    passphrase_override: Option<String>,
    remember_override: Option<bool>,
    cache: &InksyncSecretCache,
    self_writes: &SelfWriteRegistry,
) -> Result<InksyncRunResult, String> {
    check_git_available()?;
    let mut config = load_inksync_config(vault_root)?;
    if !config.enabled || config.remote_url.is_empty() {
        return Err(String::from("Inksync is not configured for this vault"));
    }
    validate_remote_url(&config.remote_url)?;
    validate_branch_name(&config.branch)?;

    let vault_key = vault_keyring_id(vault_root);
    let remember_passphrase = remember_override.unwrap_or(config.remember_passphrase);
    let passphrase = resolve_secret(
        cache,
        &vault_key,
        SecretKind::Passphrase,
        passphrase_override.as_deref(),
        false,
    )?
    .ok_or_else(|| {
        String::from(
            "Inksync passphrase is locked. Enter your encryption passphrase in Settings > Inksync to unlock sync.",
        )
    })?;

    let https_token = match config.auth_mode {
        InksyncAuthMode::System => None,
        InksyncAuthMode::HttpsToken => {
            let tok = resolve_secret(cache, &vault_key, SecretKind::HttpsToken, None, false)?
                .ok_or_else(|| {
                    String::from(
                        "HTTPS Personal Access Token not found in OS keyring. Re-enter it in Settings > Inksync.",
                    )
                })?;
            Some(tok)
        }
    };

    match run_sync_with_retry(
        vault_root,
        &config,
        passphrase.as_str(),
        https_token.as_deref().map(String::as_str),
        self_writes,
        false,
        None,
    ) {
        Ok(cycle) => {
            if passphrase_override
                .as_deref()
                .is_some_and(|p| !p.trim().is_empty())
            {
                cache.set(
                    &vault_key,
                    SecretKind::Passphrase,
                    passphrase.as_str().to_owned(),
                );
                if remember_passphrase {
                    let _ =
                        store_os_secret(&vault_key, SecretKind::Passphrase, passphrase.as_str());
                }
            }
            config.remember_passphrase = remember_passphrase;
            config.last_synced_at_ms = Some(now_ms());
            config.last_synced_commit = if cycle.head_commit.is_empty() {
                config.last_synced_commit
            } else {
                Some(cycle.head_commit)
            };
            config.last_error = None;
            config.last_conflicts = cycle.conflicts.clone();
            let saved_config = save_inksync_config(vault_root, &config)?;
            save_local_sync_state(vault_root, &cycle.new_state)?;

            let status = get_inksync_status(vault_root, cache)?;
            Ok(InksyncRunResult {
                status: InksyncStatus {
                    config: saved_config,
                    ..status
                },
                pushed: cycle.pushed,
                pulled_files: cycle.pulled_files,
                pushed_files: cycle.pushed_files,
                deleted_local_files: cycle.deleted_local_files,
                deleted_remote_files: cycle.deleted_remote_files,
                conflicts: cycle.conflicts,
                bookmarks_changed: cycle.bookmarks_changed,
                snippets_changed: cycle.snippets_changed,
                vault_settings_changed: cycle.vault_settings_changed,
                total_synced_files: cycle.total_synced_files,
                initialized_remote: cycle.initialized_remote,
            })
        }
        Err(err) => {
            config.last_error = Some(err.clone());
            let _ = save_inksync_config(vault_root, &config);
            Err(err)
        }
    }
}

pub fn update_inksync_preferences(
    vault_root: &Path,
    patch: InksyncPreferencesPatch,
    cache: &InksyncSecretCache,
) -> Result<InksyncStatus, String> {
    let mut config = load_inksync_config(vault_root)?;
    config.auto_sync_on_open = patch.auto_sync_on_open;
    config.auto_sync_interval_minutes = sanitize_interval_minutes(patch.auto_sync_interval_minutes);
    config.device_name = sanitize_device_name(&patch.device_name);
    config.auth_mode = patch.auth_mode;

    let vault_key = vault_keyring_id(vault_root);
    match patch.auth_mode {
        InksyncAuthMode::System => {
            cache.remove(&vault_key, SecretKind::HttpsToken);
            let _ = delete_os_secret(&vault_key, SecretKind::HttpsToken);
        }
        InksyncAuthMode::HttpsToken => {
            if let Some(tok) = patch
                .https_token
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                cache.set(&vault_key, SecretKind::HttpsToken, tok.to_owned());
                let _ = store_os_secret(&vault_key, SecretKind::HttpsToken, tok);
            }
        }
    }

    let _ = save_inksync_config(vault_root, &config)?;
    get_inksync_status(vault_root, cache)
}

pub fn forget_inksync_passphrase(
    vault_root: &Path,
    cache: &InksyncSecretCache,
) -> Result<InksyncStatus, String> {
    let vault_key = vault_keyring_id(vault_root);
    cache.remove(&vault_key, SecretKind::Passphrase);
    let _ = delete_os_secret(&vault_key, SecretKind::Passphrase);

    let mut config = load_inksync_config(vault_root)?;
    config.remember_passphrase = false;
    let _ = save_inksync_config(vault_root, &config)?;
    get_inksync_status(vault_root, cache)
}

pub fn disconnect_inksync(
    vault_root: &Path,
    cache: &InksyncSecretCache,
) -> Result<InksyncStatus, String> {
    let vault_key = vault_keyring_id(vault_root);
    cache.clear_vault(&vault_key);
    let _ = delete_os_secret(&vault_key, SecretKind::Passphrase);
    let _ = delete_os_secret(&vault_key, SecretKind::HttpsToken);

    let repo_dir = shadow_repo_path(vault_root);
    if repo_dir.exists() {
        fs::remove_dir_all(&repo_dir)
            .map_err(|e| format!("Failed to clean shadow sync repository: {e}"))?;
    }
    let state_path = state_file_path(vault_root);
    if state_path.exists() {
        let _ = fs::remove_file(&state_path);
    }
    let config_path = config_file_path(vault_root);
    if config_path.exists() {
        let _ = fs::remove_file(&config_path);
    }

    get_inksync_status(vault_root, cache)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::security::strip_windows_verbatim_prefix;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_DIR_SEQ: AtomicU64 = AtomicU64::new(0);

    fn make_temp_dir(label: &str) -> PathBuf {
        let seq = TEST_DIR_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "inktine-inksync-test-{label}-{}-{seq}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::canonicalize(&dir).unwrap()
    }

    fn init_bare_remote(dir: &Path) -> String {
        let clean_path = strip_windows_verbatim_prefix(&dir.to_string_lossy());
        let out = std::process::Command::new("git")
            .args(["init", "--bare", "--object-format=sha1", "-b", "main"])
            .current_dir(&clean_path)
            .output()
            .unwrap();
        if !out.status.success() {
            let fallback = std::process::Command::new("git")
                .args(["init", "--bare", "-b", "main"])
                .current_dir(&clean_path)
                .output()
                .unwrap();
            if !fallback.status.success() {
                let legacy = std::process::Command::new("git")
                    .args(["init", "--bare"])
                    .current_dir(&clean_path)
                    .output()
                    .unwrap();
                assert!(legacy.status.success(), "git init --bare failed");
            }
        }
        let clean = clean_path.replace('\\', "/");
        if clean.starts_with('/') {
            format!("file://{clean}")
        } else {
            format!("file:///{clean}")
        }
    }

    fn test_config(remote_url: &str) -> InksyncConfig {
        InksyncConfig {
            enabled: true,
            remote_url: remote_url.to_owned(),
            branch: String::from("main"),
            auth_mode: InksyncAuthMode::System,
            auto_sync_on_open: false,
            auto_sync_interval_minutes: 0,
            device_name: String::from("test-device"),
            remember_passphrase: false,
            last_synced_at_ms: None,
            last_synced_commit: None,
            last_error: None,
            last_conflicts: Vec::new(),
        }
    }

    #[test]
    fn allowlist_permits_notes_and_portable_meta_but_blocks_internal_sync_and_traversal() {
        assert!(is_allowed_sync_path("daily/2026-12-25.md"));
        assert!(is_allowed_sync_path("attachments/diagram.png"));
        assert!(is_allowed_sync_path(".inktine/bookmarks.json"));
        assert!(is_allowed_sync_path(".inktine/settings.json"));
        assert!(is_allowed_sync_path(".inktine/snippets/custom.css"));

        assert!(!is_allowed_sync_path(".inktine/theme.json"));
        assert!(!is_allowed_sync_path(".inktine/layout.json"));
        assert!(!is_allowed_sync_path(".inktine/inksync-config.json"));
        assert!(!is_allowed_sync_path(".inktine/inksync-state.json"));
        assert!(!is_allowed_sync_path(".inktine/inksync-repo/manifest.enc"));
        assert!(!is_allowed_sync_path(".inktine/snippets/../escape.css"));
        assert!(!is_allowed_sync_path("../escape.md"));
        assert!(!is_allowed_sync_path(".git/config"));
    }

    #[test]
    fn end_to_end_zero_knowledge_sync_and_conflict_preservation() {
        if check_git_available().is_err() {
            return;
        }

        let remote_dir = make_temp_dir("remote-bare");
        let vault_a = make_temp_dir("vault-a");
        let vault_b = make_temp_dir("vault-b");
        let remote_url = init_bare_remote(&remote_dir);
        let cfg = test_config(&remote_url);
        let self_writes = SelfWriteRegistry::default();
        let passphrase = "river-amber-lantern-2026";

        // Device A creates notes, attachment, and portable vault metadata.
        fs::create_dir_all(vault_a.join("projects")).unwrap();
        fs::create_dir_all(vault_a.join("attachments")).unwrap();
        fs::create_dir_all(vault_a.join(".inktine/snippets")).unwrap();
        fs::write(vault_a.join("secret-journal.md"), "Confidential coffee entry").unwrap();
        fs::write(vault_a.join("projects/plan.md"), "# Plan\n- Ship Inksync").unwrap();
        fs::write(vault_a.join("attachments/pic.bin"), [1u8, 2, 3, 4, 5]).unwrap();
        fs::write(
            vault_a.join(".inktine/snippets/clean.css"),
            ".editor { opacity: 1; }",
        )
        .unwrap();
        fs::write(vault_a.join(".inktine/layout.json"), "{\"localOnly\":true}").unwrap();

        let res_a1 = execute_sync_cycle(
            &vault_a,
            &cfg,
            passphrase,
            None,
            &self_writes,
            true,
            Some(KdfParams::generate_fast_for_test()),
            None,
        )
        .unwrap();
        save_local_sync_state(&vault_a, &res_a1.new_state).unwrap();
        assert!(res_a1.initialized_remote);
        assert!(res_a1.pushed);
        assert_eq!(res_a1.total_synced_files, 4);

        // Verify Zero-Knowledge property: shadow repo contains no plaintext filenames or content.
        let shadow_a = shadow_repo_path(&vault_a);
        assert!(shadow_a.join("inksync.json").is_file());
        assert!(shadow_a.join("manifest.enc").is_file());
        let manifest_raw = fs::read(shadow_a.join("manifest.enc")).unwrap();
        assert!(
            !String::from_utf8_lossy(&manifest_raw).contains("secret-journal"),
            "manifest.enc must not expose filenames"
        );
        for blob in fs::read_dir(shadow_a.join("blobs")).unwrap().flatten() {
            let data = fs::read(blob.path()).unwrap();
            let text = String::from_utf8_lossy(&data);
            assert!(!text.contains("Confidential coffee entry"));
            assert!(!text.contains("Ship Inksync"));
            assert!(!text.contains("localOnly"));
        }

        // Device B with wrong passphrase must fail cleanly before writing any file.
        let bad_pass = execute_sync_cycle(
            &vault_b,
            &cfg,
            "totally-wrong-passphrase",
            None,
            &self_writes,
            true,
            None,
            None,
        );
        assert!(bad_pass.is_err());
        assert!(!vault_b.join("secret-journal.md").exists());

        // Device B connects with correct passphrase and decrypts everything (except local-only layout.json).
        let res_b1 = execute_sync_cycle(
            &vault_b,
            &cfg,
            passphrase,
            None,
            &self_writes,
            true,
            None,
            None,
        )
        .unwrap();
        save_local_sync_state(&vault_b, &res_b1.new_state).unwrap();
        assert!(!res_b1.pushed);
        assert_eq!(res_b1.pulled_files.len(), 4);
        assert_eq!(
            fs::read_to_string(vault_b.join("secret-journal.md")).unwrap(),
            "Confidential coffee entry"
        );
        assert_eq!(
            fs::read(vault_b.join("attachments/pic.bin")).unwrap(),
            vec![1u8, 2, 3, 4, 5]
        );
        assert!(vault_b.join(".inktine/snippets/clean.css").is_file());
        assert!(!vault_b.join(".inktine/layout.json").exists());

        // Divergent offline edit conflict test: both A and B edit `secret-journal.md`.
        fs::write(vault_a.join("secret-journal.md"), "Version from Device A").unwrap();
        let res_a2 = execute_sync_cycle(
            &vault_a,
            &cfg,
            passphrase,
            None,
            &self_writes,
            true,
            None,
            None,
        )
        .unwrap();
        save_local_sync_state(&vault_a, &res_a2.new_state).unwrap();
        assert!(res_a2.pushed);

        fs::write(vault_b.join("secret-journal.md"), "Version from Device B").unwrap();
        let res_b2 = execute_sync_cycle(
            &vault_b,
            &cfg,
            passphrase,
            None,
            &self_writes,
            true,
            None,
            None,
        )
        .unwrap();
        save_local_sync_state(&vault_b, &res_b2.new_state).unwrap();
        assert_eq!(res_b2.conflicts.len(), 1);
        assert_eq!(
            fs::read_to_string(vault_b.join("secret-journal.md")).unwrap(),
            "Version from Device B"
        );
        let conflict_copy = vault_b.join(&res_b2.conflicts[0].conflict_copy_path);
        assert_eq!(
            fs::read_to_string(&conflict_copy).unwrap(),
            "Version from Device A"
        );

        // Device A deletes `projects/plan.md` and syncs; Device B pulls both conflict copy & deletion.
        fs::remove_file(vault_a.join("projects/plan.md")).unwrap();
        let res_a3 = execute_sync_cycle(
            &vault_a,
            &cfg,
            passphrase,
            None,
            &self_writes,
            true,
            None,
            None,
        )
        .unwrap();
        save_local_sync_state(&vault_a, &res_a3.new_state).unwrap();
        assert!(res_a3.deleted_remote_files.contains(&String::from("projects/plan.md")));

        let res_b3 = execute_sync_cycle(
            &vault_b,
            &cfg,
            passphrase,
            None,
            &self_writes,
            true,
            None,
            None,
        )
        .unwrap();
        save_local_sync_state(&vault_b, &res_b3.new_state).unwrap();
        assert!(res_b3.deleted_local_files.contains(&String::from("projects/plan.md")));
        assert!(!vault_b.join("projects/plan.md").exists());

        let _ = fs::remove_dir_all(&remote_dir);
        let _ = fs::remove_dir_all(&vault_a);
        let _ = fs::remove_dir_all(&vault_b);
    }

    #[test]
    fn auto_adapts_to_sha256_remote_repository() {
        if check_git_available().is_err() {
            return;
        }

        let remote_dir = make_temp_dir("remote-sha256");
        let clean_path = strip_windows_verbatim_prefix(&remote_dir.to_string_lossy());
        let init_out = std::process::Command::new("git")
            .args(["init", "--bare", "--object-format=sha256", "-b", "main"])
            .current_dir(&clean_path)
            .output()
            .unwrap();
        if !init_out.status.success() {
            let _ = fs::remove_dir_all(&remote_dir);
            return;
        }

        let clean = clean_path.replace('\\', "/");
        let remote_url = if clean.starts_with('/') {
            format!("file://{clean}")
        } else {
            format!("file:///{clean}")
        };

        let vault_a = make_temp_dir("vault-sha256-a");
        let vault_b = make_temp_dir("vault-sha256-b");
        let cfg = test_config(&remote_url);
        let self_writes = SelfWriteRegistry::default();
        let passphrase = "sha256-remote-passphrase";

        fs::write(vault_a.join("hello.md"), "SHA-256 remote note").unwrap();
        let res_a = run_sync_with_retry(
            &vault_a,
            &cfg,
            passphrase,
            None,
            &self_writes,
            true,
            Some(KdfParams::generate_fast_for_test()),
        )
        .unwrap();
        assert!(res_a.pushed);

        let res_b = run_sync_with_retry(
            &vault_b,
            &cfg,
            passphrase,
            None,
            &self_writes,
            true,
            None,
        )
        .unwrap();
        assert_eq!(res_b.pulled_files, vec![String::from("hello.md")]);
        assert_eq!(
            fs::read_to_string(vault_b.join("hello.md")).unwrap(),
            "SHA-256 remote note"
        );

        let _ = fs::remove_dir_all(&remote_dir);
        let _ = fs::remove_dir_all(&vault_a);
        let _ = fs::remove_dir_all(&vault_b);
    }
}
