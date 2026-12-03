use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use crate::security::is_valid_snippet_file_name;

pub const DEFAULT_ZOOM: f64 = 1.0;
pub const MIN_ZOOM: f64 = 0.75;
pub const MAX_ZOOM: f64 = 1.50;
pub const DEFAULT_PANEL_WIDTH: u32 = 260;
pub const MIN_PANEL_WIDTH: u32 = 180;
pub const MAX_PANEL_WIDTH: u32 = 520;
pub const MAX_KEYBINDINGS: usize = 128;
pub const MAX_KEYBINDING_CHARS: usize = 64;
pub const MAX_DISABLED_SNIPPETS: usize = 64;
pub const DEFAULT_ACCENT_HUE: f64 = 245.0;
pub const DEFAULT_ACCENT_CHROMA: f64 = 0.16;
pub const MAX_ACCENT_CHROMA: f64 = 0.35;
pub const DEFAULT_EDITOR_FONT_SIZE: u16 = 14;
pub const MIN_EDITOR_FONT_SIZE: u16 = 11;
pub const MAX_EDITOR_FONT_SIZE: u16 = 28;

#[derive(Default)]
pub struct AppState {
    pub vault_root: Mutex<Option<PathBuf>>,
    /// Serializes read-modify-write cycles on files in `app_config_dir`.
    pub settings_io: Mutex<()>,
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

/// Global, machine-local settings stored in `app_config_dir()/settings.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppSettings {
    /// Owned by the Rust trust boundary; never accepted from or exposed to the frontend.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_vault_path: Option<String>,
    pub zoom_level: f64,
    pub swap_sidebars: bool,
    pub sidebar_open: bool,
    pub right_panel_open: bool,
    pub left_sidebar_width: u32,
    pub right_panel_width: u32,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            last_vault_path: None,
            zoom_level: DEFAULT_ZOOM,
            swap_sidebars: false,
            sidebar_open: true,
            right_panel_open: false,
            left_sidebar_width: DEFAULT_PANEL_WIDTH,
            right_panel_width: DEFAULT_PANEL_WIDTH,
        }
    }
}

impl AppSettings {
    pub fn sanitized(mut self) -> Self {
        self.zoom_level = sanitize_zoom(self.zoom_level);
        self.left_sidebar_width = self.left_sidebar_width.clamp(MIN_PANEL_WIDTH, MAX_PANEL_WIDTH);
        self.right_panel_width = self.right_panel_width.clamp(MIN_PANEL_WIDTH, MAX_PANEL_WIDTH);
        self
    }

    /// Strip fields the webview must not see (absolute vault path).
    pub fn for_frontend(mut self) -> Self {
        self.last_vault_path = None;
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
    #[default]
    Dark,
    Light,
    System,
}

/// Per-vault appearance stored in `.vaultn/theme.json` (untrusted input).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct VaultTheme {
    pub mode: ThemeMode,
    pub use_custom_accent: bool,
    pub accent_hue: f64,
    pub accent_chroma: f64,
    pub editor_font_size: u16,
    pub disabled_snippets: Vec<String>,
}

impl Default for VaultTheme {
    fn default() -> Self {
        Self {
            mode: ThemeMode::Dark,
            use_custom_accent: false,
            accent_hue: DEFAULT_ACCENT_HUE,
            accent_chroma: DEFAULT_ACCENT_CHROMA,
            editor_font_size: DEFAULT_EDITOR_FONT_SIZE,
            disabled_snippets: Vec::new(),
        }
    }
}

impl VaultTheme {
    pub fn sanitized(mut self) -> Self {
        self.accent_hue = if self.accent_hue.is_finite() {
            self.accent_hue.rem_euclid(360.0)
        } else {
            DEFAULT_ACCENT_HUE
        };
        self.accent_chroma = if self.accent_chroma.is_finite() {
            self.accent_chroma.clamp(0.0, MAX_ACCENT_CHROMA)
        } else {
            DEFAULT_ACCENT_CHROMA
        };
        self.editor_font_size = self
            .editor_font_size
            .clamp(MIN_EDITOR_FONT_SIZE, MAX_EDITOR_FONT_SIZE);

        let mut names: Vec<String> = std::mem::take(&mut self.disabled_snippets)
            .into_iter()
            .filter(|name| is_valid_snippet_file_name(name))
            .collect();
        names.sort();
        names.dedup();
        names.truncate(MAX_DISABLED_SNIPPETS);
        self.disabled_snippets = names;
        self
    }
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
            accent_hue: -30.0,
            accent_chroma: 2.0,
            editor_font_size: 99,
            disabled_snippets: vec![
                String::from("b.css"),
                String::from("a.css"),
                String::from("b.css"),
                String::from("../escape.css"),
                String::from(".hidden.css"),
                String::from("script.js"),
            ],
        };
        let clean = raw.sanitized();
        assert_eq!(clean.mode, ThemeMode::Light);
        assert_eq!(clean.accent_hue, 330.0);
        assert_eq!(clean.accent_chroma, MAX_ACCENT_CHROMA);
        assert_eq!(clean.editor_font_size, MAX_EDITOR_FONT_SIZE);
        assert_eq!(clean.disabled_snippets, vec!["a.css", "b.css"]);

        let non_finite = VaultTheme {
            accent_hue: f64::NAN,
            accent_chroma: f64::NEG_INFINITY,
            editor_font_size: 2,
            ..VaultTheme::default()
        }
        .sanitized();
        assert_eq!(non_finite.accent_hue, DEFAULT_ACCENT_HUE);
        assert_eq!(non_finite.accent_chroma, DEFAULT_ACCENT_CHROMA);
        assert_eq!(non_finite.editor_font_size, MIN_EDITOR_FONT_SIZE);

        let many = VaultTheme {
            disabled_snippets: (0..MAX_DISABLED_SNIPPETS + 10)
                .map(|i| format!("s{i:03}.css"))
                .collect(),
            ..VaultTheme::default()
        }
        .sanitized();
        assert_eq!(many.disabled_snippets.len(), MAX_DISABLED_SNIPPETS);
    }

    #[test]
    fn theme_mode_uses_camel_case_json() {
        let parsed: VaultTheme = serde_json::from_str(r#"{ "mode": "system" }"#).unwrap();
        assert_eq!(parsed.mode, ThemeMode::System);
        assert_eq!(parsed.editor_font_size, DEFAULT_EDITOR_FONT_SIZE);
    }
}
