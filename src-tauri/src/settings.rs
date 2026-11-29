use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::security::{
    atomic_write_file, read_bounded_utf8, resolve_vault_meta_file, MAX_SETTINGS_BYTES,
    VAULT_META_DIR,
};
use crate::state::{AppSettings, VaultSettings};

const APP_SETTINGS_FILE: &str = "settings.json";
const VAULT_SETTINGS_FILE: &str = "settings.json";

fn app_settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {e}"))?;
    Ok(config_dir.join(APP_SETTINGS_FILE))
}

pub fn load_app_settings(app: &AppHandle) -> Result<AppSettings, String> {
    let path = app_settings_path(app)?;
    match fs::symlink_metadata(&path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_file() {
                return Ok(AppSettings::default());
            }
            let raw = read_bounded_utf8(&path, MAX_SETTINGS_BYTES)?;
            let parsed = serde_json::from_str::<AppSettings>(&raw).unwrap_or_default();
            Ok(parsed)
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(AppSettings::default()),
        Err(err) => Err(format!("Failed to inspect app settings: {err}")),
    }
}

pub fn save_app_settings(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    let path = app_settings_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create app config directory: {e}"))?;
    }
    let json = serde_json::to_vec_pretty(settings)
        .map_err(|e| format!("Failed to serialize app settings: {e}"))?;
    atomic_write_file(&path, &json)
}

/// Read `.vaultn/settings.json` as untrusted data with strict bounds and schema sanitization.
pub fn load_vault_settings(vault_root: &Path) -> Result<VaultSettings, String> {
    let path = resolve_vault_meta_file(vault_root, VAULT_SETTINGS_FILE)?;
    match fs::symlink_metadata(&path) {
        Ok(_) => {
            let raw = read_bounded_utf8(&path, MAX_SETTINGS_BYTES)?;
            let parsed = serde_json::from_str::<VaultSettings>(&raw)
                .map_err(|e| format!("Invalid vault settings JSON: {e}"))?;
            Ok(parsed.sanitized())
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(VaultSettings::default()),
        Err(err) => Err(format!("Failed to inspect vault settings: {err}")),
    }
}

pub fn save_vault_settings(vault_root: &Path, settings: &VaultSettings) -> Result<VaultSettings, String> {
    let sanitized = settings.clone().sanitized();
    let meta_dir = vault_root.join(VAULT_META_DIR);
    if !meta_dir.exists() {
        fs::create_dir_all(&meta_dir)
            .map_err(|e| format!("Failed to create .vaultn directory: {e}"))?;
    }
    let path = resolve_vault_meta_file(vault_root, VAULT_SETTINGS_FILE)?;
    let json = serde_json::to_vec_pretty(&sanitized)
        .map_err(|e| format!("Failed to serialize vault settings: {e}"))?;
    atomic_write_file(&path, &json)?;
    Ok(sanitized)
}
