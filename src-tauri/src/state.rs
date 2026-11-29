use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

#[derive(Default)]
pub struct AppState {
    pub vault_root: Mutex<Option<PathBuf>>,
}

impl AppState {
    pub fn lock_vault_root(&self) -> Result<MutexGuard<'_, Option<PathBuf>>, String> {
        self.vault_root
            .lock()
            .map_err(|_| String::from("Internal state lock poisoned"))
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    pub name: String,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum NodeKind {
    Folder,
    File,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeNode {
    pub name: String,
    pub relative_path: String,
    pub kind: NodeKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<TreeNode>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppSettings {
    pub last_vault_path: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SortOrder {
    #[default]
    FoldersFirst,
    Alphabetical,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct VaultSettings {
    pub default_note_extension: String,
    pub sort_order: SortOrder,
}

impl Default for VaultSettings {
    fn default() -> Self {
        Self {
            default_note_extension: String::from("md"),
            sort_order: SortOrder::FoldersFirst,
        }
    }
}

impl VaultSettings {
    /// Sanitize untrusted settings read from `.vaultn/settings.json`.
    pub fn sanitized(mut self) -> Self {
        let ext = self.default_note_extension.trim().trim_start_matches('.').to_ascii_lowercase();
        self.default_note_extension = match ext.as_str() {
            "md" | "markdown" | "txt" => ext,
            _ => String::from("md"),
        };
        self
    }
}
