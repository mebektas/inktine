use serde::Serialize;
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use crate::security::{
    file_modified_ms, read_bounded_utf8, resolve_existing_path, MAX_NOTE_BYTES, MAX_TREE_DEPTH,
    VAULT_META_DIR,
};
use crate::state::VaultSettings;
use crate::watcher::{is_excluded_folder_segment, is_temp_file_name};

const MAX_SPOTLIGHT_FILES: usize = 20_000;
const MAX_SPOTLIGHT_FOLDERS: usize = 5_000;
const MAX_TAG_CHARS: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotlightFileEntry {
    pub relative_path: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified_ms: Option<u64>,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultSpotlightIndex {
    pub files: Vec<SpotlightFileEntry>,
    pub folders: Vec<String>,
}

fn is_markdown_file_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown")
}

fn normalize_tag_token(raw: &str) -> Option<String> {
    let trimmed = raw
        .trim()
        .trim_matches(|c| matches!(c, '"' | '\''))
        .trim_start_matches('#');
    if trimmed.is_empty()
        || trimmed.chars().count() > MAX_TAG_CHARS
        || trimmed.starts_with('/')
        || trimmed.ends_with('/')
        || trimmed.contains("//")
    {
        return None;
    }

    let mut has_alpha = false;
    for ch in trimmed.chars() {
        if ch.is_alphabetic() {
            has_alpha = true;
        } else if !(ch.is_numeric() || ch == '_' || ch == '-' || ch == '/') {
            return None;
        }
    }
    if !has_alpha {
        return None;
    }

    Some(trimmed.to_lowercase())
}

fn parse_frontmatter_tags(lines: &[&str], out: &mut BTreeSet<String>) -> usize {
    if lines.first().map(|l| l.trim()) != Some("---") {
        return 0;
    }

    let mut closing_idx: Option<usize> = None;
    for (idx, line) in lines.iter().enumerate().skip(1) {
        let trimmed = line.trim();
        if trimmed == "---" || trimmed == "..." {
            closing_idx = Some(idx);
            break;
        }
    }
    let Some(end_idx) = closing_idx else {
        return 0;
    };

    let mut in_tag_list = false;
    for line in &lines[1..end_idx] {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }

        let is_indented = line.starts_with(' ') || line.starts_with('\t');
        if in_tag_list {
            if is_indented && let Some(rest) = trimmed.strip_prefix('-') {
                if let Some(tag) = normalize_tag_token(rest) {
                    out.insert(tag);
                }
                continue;
            }
            if !is_indented {
                in_tag_list = false;
            }
        }

        if let Some((key, value)) = trimmed.split_once(':') {
            let clean_key = key.trim().to_ascii_lowercase();
            if clean_key == "tags" || clean_key == "tag" {
                let val = value.trim();
                if val.is_empty() {
                    in_tag_list = true;
                } else if val.starts_with('[') && val.ends_with(']') {
                    let inner = &val[1..val.len() - 1];
                    for part in inner.split(',') {
                        if let Some(tag) = normalize_tag_token(part) {
                            out.insert(tag);
                        }
                    }
                } else {
                    for part in val.split([',', ' ']) {
                        if let Some(tag) = normalize_tag_token(part) {
                            out.insert(tag);
                        }
                    }
                }
            }
        }
    }

    end_idx + 1
}

fn detect_fence_start(line: &str) -> Option<(char, usize)> {
    let stripped = line.strip_prefix("   ")
        .or_else(|| line.strip_prefix("  "))
        .or_else(|| line.strip_prefix(' '))
        .unwrap_or(line);
    let first = stripped.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let count = stripped.chars().take_while(|&c| c == first).count();
    if count >= 3 {
        Some((first, count))
    } else {
        None
    }
}

fn is_fence_close(line: &str, fence_char: char, min_len: usize) -> bool {
    let stripped = line.strip_prefix("   ")
        .or_else(|| line.strip_prefix("  "))
        .or_else(|| line.strip_prefix(' '))
        .unwrap_or(line);
    let count = stripped.chars().take_while(|&c| c == fence_char).count();
    count >= min_len && stripped[count * fence_char.len_utf8()..].trim().is_empty()
}

fn is_atx_heading(line: &str) -> bool {
    let stripped = line.strip_prefix("   ")
        .or_else(|| line.strip_prefix("  "))
        .or_else(|| line.strip_prefix(' '))
        .unwrap_or(line);
    let hashes = stripped.bytes().take_while(|&b| b == b'#').count();
    if !(1..=6).contains(&hashes) {
        return false;
    }
    matches!(stripped.as_bytes().get(hashes), None | Some(b' ' | b'\t'))
}

fn scan_inline_tags(line: &str, out: &mut BTreeSet<String>) {
    if !line.contains('#') {
        return;
    }
    let chars: Vec<char> = line.chars().collect();
    let len = chars.len();
    let mut i = 0;

    while i < len {
        // Skip inline code spans (`...`, ``...``, etc.) cleanly.
        if chars[i] == '`' {
            let start_ticks = chars[i..].iter().take_while(|&&c| c == '`').count();
            i += start_ticks;
            let mut closed = false;
            while i < len {
                if chars[i] == '`' {
                    let close_ticks = chars[i..].iter().take_while(|&&c| c == '`').count();
                    i += close_ticks;
                    if close_ticks == start_ticks {
                        closed = true;
                        break;
                    }
                } else {
                    i += 1;
                }
            }
            if !closed {
                break;
            }
            continue;
        }

        if chars[i] == '#' {
            let preceded_by_boundary = i == 0 || chars[i - 1].is_whitespace();
            if preceded_by_boundary {
                let start = i + 1;
                let mut end = start;
                while end < len {
                    let ch = chars[end];
                    if ch.is_alphanumeric() || ch == '_' || ch == '-' || ch == '/' {
                        end += 1;
                    } else {
                        break;
                    }
                }
                if end > start {
                    let candidate: String = chars[start..end].iter().collect();
                    if let Some(tag) = normalize_tag_token(&candidate) {
                        out.insert(tag);
                    }
                    i = end;
                    continue;
                }
            }
        }

        i += 1;
    }
}

/// Extract normalized `#tag` labels from Markdown body text and YAML frontmatter,
/// ignoring ATX headings, fenced code blocks, inline code spans, and URL fragments.
pub fn extract_markdown_tags(markdown: &str) -> Vec<String> {
    let lines: Vec<&str> = markdown.lines().collect();
    let mut tags = BTreeSet::new();

    let start_line = parse_frontmatter_tags(&lines, &mut tags);
    let mut active_fence: Option<(char, usize)> = None;

    for &line in &lines[start_line..] {
        if let Some((fence_char, fence_len)) = active_fence {
            if is_fence_close(line, fence_char, fence_len) {
                active_fence = None;
            }
            continue;
        }

        if let Some(fence) = detect_fence_start(line) {
            active_fence = Some(fence);
            continue;
        }

        if is_atx_heading(line) {
            continue;
        }

        scan_inline_tags(line, &mut tags);
    }

    tags.into_iter().collect()
}

fn scan_directory_recursive(
    vault_root: &Path,
    dir: &Path,
    prefix: &str,
    depth: usize,
    settings: &VaultSettings,
    index: &mut VaultSpotlightIndex,
) {
    if depth >= MAX_TREE_DEPTH
        || (index.files.len() >= MAX_SPOTLIGHT_FILES
            && index.folders.len() >= MAX_SPOTLIGHT_FOLDERS)
    {
        return;
    }

    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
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
            || (depth == 0 && name.eq_ignore_ascii_case(VAULT_META_DIR))
            || is_temp_file_name(&name)
        {
            continue;
        }
        if !settings.show_hidden_files && name.starts_with('.') {
            continue;
        }

        let rel_path = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };

        if is_excluded_folder_segment(&name, &rel_path, &settings.excluded_folders) {
            continue;
        }

        let full_path = entry.path();
        if !full_path.starts_with(vault_root) {
            continue;
        }

        if file_type.is_dir() {
            if index.folders.len() < MAX_SPOTLIGHT_FOLDERS {
                index.folders.push(rel_path.clone());
            }
            scan_directory_recursive(
                vault_root,
                &full_path,
                &rel_path,
                depth + 1,
                settings,
                index,
            );
        } else if file_type.is_file() && index.files.len() < MAX_SPOTLIGHT_FILES {
            let tags = if is_markdown_file_name(&name) {
                read_bounded_utf8(&full_path, MAX_NOTE_BYTES)
                    .map(|content| extract_markdown_tags(&content))
                    .unwrap_or_default()
            } else {
                Vec::new()
            };
            index.files.push(SpotlightFileEntry {
                relative_path: rel_path,
                name,
                modified_ms: file_modified_ms(&full_path),
                tags,
            });
        }
    }
}

pub fn scan_vault_spotlight_index_in_vault(
    vault_root: &Path,
    settings: &VaultSettings,
) -> VaultSpotlightIndex {
    let mut index = VaultSpotlightIndex::default();
    scan_directory_recursive(vault_root, vault_root, "", 0, settings, &mut index);
    index.files.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    index.folders.sort();
    index
}

pub fn scan_spotlight_file_tags_in_vault(
    vault_root: &Path,
    rel_path: &str,
) -> Result<Vec<String>, String> {
    let target = resolve_existing_path(vault_root, rel_path)?;
    let meta = fs::symlink_metadata(&target)
        .map_err(|e| format!("Failed to inspect file for tags: {e}"))?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Ok(Vec::new());
    }
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    if !is_markdown_file_name(file_name) {
        return Ok(Vec::new());
    }
    match read_bounded_utf8(&target, MAX_NOTE_BYTES) {
        Ok(content) => Ok(extract_markdown_tags(&content)),
        Err(_) => Ok(Vec::new()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("scription-spotlight-test-{label}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::canonicalize(dir).unwrap()
    }

    #[test]
    fn extracts_body_and_frontmatter_tags_while_ignoring_headings_code_and_urls() {
        let md = r##"---
title: Release Plan
tags:
  - Work
  - release/v0-2-5
---

# Heading Should Not Be #heading-tag
## Another Heading

Real tags in body: #rust, #project/core and #Türkçe_tag.
Ignore numbers #123 and #2026.
Ignore URL fragment https://example.com/docs#section-1 and link [doc](https://a.dev/x#anchor).
Ignore inline code `#inline-tag` and ``code with #double-tick``.

```rust
// #fenced-tag must be ignored
let color = "#ffffff";
```

~~~markdown
#tilde-fence-tag
~~~

Final body tag: #done
"##;

        let tags = extract_markdown_tags(md);
        assert_eq!(
            tags,
            vec![
                "done",
                "project/core",
                "release/v0-2-5",
                "rust",
                "türkçe_tag",
                "work",
            ]
        );
    }

    #[test]
    fn extracts_inline_yaml_frontmatter_tag_array() {
        let md = "---\ntags: [Alpha, \"#Beta\", gamma/sub]\n---\nBody #delta\n";
        let tags = extract_markdown_tags(md);
        assert_eq!(tags, vec!["alpha", "beta", "delta", "gamma/sub"]);
    }

    #[test]
    fn scans_vault_respecting_excluded_folders_meta_git_and_symlinks() {
        let root = make_temp_dir("scan");
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".git/HEAD"), "#git-ignored").unwrap();
        fs::create_dir_all(root.join(".scription")).unwrap();
        fs::write(root.join(".scription/settings.json"), "{}").unwrap();
        fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        fs::write(root.join("node_modules/pkg/readme.md"), "#excluded").unwrap();
        fs::create_dir_all(root.join("notes/sub")).unwrap();
        fs::write(root.join("notes/sub/guide.md"), "Hello #guide #rust").unwrap();
        fs::write(root.join("root.md"), "Top #inbox").unwrap();

        #[cfg(unix)]
        {
            let outside = make_temp_dir("outside");
            fs::write(outside.join("secret.md"), "#leaked").unwrap();
            std::os::unix::fs::symlink(outside.join("secret.md"), root.join("link.md")).unwrap();
        }

        let settings = VaultSettings {
            excluded_folders: vec![String::from("node_modules")],
            ..VaultSettings::default()
        };

        let index = scan_vault_spotlight_index_in_vault(&root, &settings);
        assert_eq!(index.folders, vec!["notes", "notes/sub"]);
        assert_eq!(index.files.len(), 2);
        assert_eq!(index.files[0].relative_path, "notes/sub/guide.md");
        assert_eq!(index.files[0].tags, vec!["guide", "rust"]);
        assert_eq!(index.files[1].relative_path, "root.md");
        assert_eq!(index.files[1].tags, vec!["inbox"]);

        let _ = fs::remove_dir_all(&root);
    }
}
