use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use crate::security::{is_valid_snippet_file_name, parse_safe_relative_components};

pub const DEFAULT_ZOOM: f64 = 1.0;
pub const MIN_ZOOM: f64 = 0.75;
pub const MAX_ZOOM: f64 = 1.50;
pub const DEFAULT_PANEL_WIDTH: u32 = 260;
pub const MIN_PANEL_WIDTH: u32 = 180;
pub const MAX_PANEL_WIDTH: u32 = 520;
pub const MAX_KEYBINDINGS: usize = 128;
pub const MAX_KEYBINDING_CHARS: usize = 64;
pub const MAX_DISABLED_SNIPPETS: usize = 64;
pub const DEFAULT_ACCENT_COLOR: &str = "#0078d4";
pub const DEFAULT_EDITOR_FONT_SIZE: u16 = 14;
pub const MIN_EDITOR_FONT_SIZE: u16 = 11;
pub const MAX_EDITOR_FONT_SIZE: u16 = 28;
pub const LAYOUT_SCHEMA_VERSION: u32 = 1;
pub const MAX_LAYOUT_DEPTH: usize = 8;
pub const MAX_LAYOUT_CHILDREN: usize = 12;
pub const MAX_TABS_PER_PANE: usize = 64;
pub const MAX_LAYOUT_ID_CHARS: usize = 64;
pub const MAX_LAYOUT_TITLE_CHARS: usize = 256;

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

/// Per-vault appearance stored in `.vaultn/theme.json` (untrusted input).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct VaultTheme {
    pub mode: ThemeMode,
    pub use_custom_accent: bool,
    pub accent_color: String,
    pub editor_font_size: u16,
    pub disabled_snippets: Vec<String>,
}

impl Default for VaultTheme {
    fn default() -> Self {
        Self {
            mode: ThemeMode::Dark,
            use_custom_accent: false,
            accent_color: String::from(DEFAULT_ACCENT_COLOR),
            editor_font_size: DEFAULT_EDITOR_FONT_SIZE,
            disabled_snippets: Vec::new(),
        }
    }
}

impl VaultTheme {
    pub fn sanitized(mut self) -> Self {
        self.accent_color = sanitize_hex_color(&self.accent_color);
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct VaultSettings {
    pub default_note_extension: String,
    pub sort_order: SortOrder,
    pub show_hidden_files: bool,
}

impl Default for VaultSettings {
    fn default() -> Self {
        Self {
            default_note_extension: String::from("md"),
            sort_order: SortOrder::FoldersFirst,
            show_hidden_files: false,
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
        "settings" => String::from("settings"),
        "welcome" => String::from("welcome"),
        _ => return None,
    };

    let resource_id = if view_type == "markdown" {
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
        assert_eq!(clean.accent_color, "#1a88e0");
        assert_eq!(clean.editor_font_size, MAX_EDITOR_FONT_SIZE);
        assert_eq!(clean.disabled_snippets, vec!["a.css", "b.css"]);

        let invalid_color = VaultTheme {
            accent_color: String::from("#fff; } body { display: none;"),
            editor_font_size: 2,
            ..VaultTheme::default()
        }
        .sanitized();
        assert_eq!(invalid_color.accent_color, DEFAULT_ACCENT_COLOR);
        assert_eq!(invalid_color.editor_font_size, MIN_EDITOR_FONT_SIZE);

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
}
