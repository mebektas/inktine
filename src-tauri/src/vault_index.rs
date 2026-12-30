use regex::RegexBuilder;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};

use crate::security::{
    atomic_write_file, file_modified_ms, read_bounded_utf8, resolve_existing_path, sha256_hex,
    MAX_NOTE_BYTES, MAX_TREE_DEPTH, VAULT_META_DIR,
};
use crate::spotlight::extract_markdown_tags;
use crate::state::VaultSettings;
use crate::watcher::{is_excluded_folder_segment, is_temp_file_name, SelfWriteRegistry};

const MAX_INDEXED_FILES: usize = 20_000;
const MAX_SEARCH_FILES: usize = 250;
const MAX_SEARCH_MATCHES_PER_FILE: usize = 40;
const MAX_SEARCH_TOTAL_MATCHES: usize = 1_500;
const MAX_REGEX_SIZE_BYTES: usize = 2 * 1024 * 1024;
const MAX_UNLINKED_MENTIONS: usize = 100;
const MAX_REWRITE_UNDO_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexedHeading {
    pub level: u8,
    pub text: String,
    pub line_number: usize,
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedWikilink {
    pub raw: String,
    pub target: String,
    pub heading: Option<String>,
    pub alias: Option<String>,
    pub line_number: usize,
    pub line_text: String,
    pub byte_start: usize,
    pub byte_end: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IndexedProperty {
    pub key_lower: String,
    pub value_lower: String,
    pub line_number: usize,
    pub line_text: String,
    pub offset: usize,
}

#[derive(Debug, Clone)]
pub struct IndexedDocument {
    pub relative_path: String,
    pub name: String,
    pub stem: String,
    pub stem_lower: String,
    pub path_no_ext_lower: String,
    pub content: String,
    pub content_lower: String,
    pub modified_ms: Option<u64>,
    pub tags: Vec<String>,
    pub properties: Vec<IndexedProperty>,
    pub headings: Vec<IndexedHeading>,
    pub outgoing_links: Vec<ParsedWikilink>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultSearchQuery {
    pub query: String,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub use_regex: bool,
    #[serde(default)]
    pub path_filter: Option<String>,
    #[serde(default)]
    pub tag_filter: Option<String>,
    #[serde(default)]
    pub max_results: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchLineMatch {
    pub line_number: usize,
    pub line_text: String,
    pub match_start: usize,
    pub match_end: usize,
    pub offset: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFileResult {
    pub relative_path: String,
    pub name: String,
    pub matches: Vec<SearchLineMatch>,
    pub total_matches: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultSearchResponse {
    pub files: Vec<SearchFileResult>,
    pub total_files: usize,
    pub total_matches: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BacklinkItem {
    pub source_path: String,
    pub source_name: String,
    pub line_number: usize,
    pub line_text: String,
    pub raw_link: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub heading: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnlinkedMentionItem {
    pub source_path: String,
    pub source_name: String,
    pub line_number: usize,
    pub line_text: String,
    pub match_start: usize,
    pub match_end: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutgoingLinkItem {
    pub raw_target: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolved_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub heading: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alias: Option<String>,
    pub line_number: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteBacklinksResponse {
    pub linked: Vec<BacklinkItem>,
    pub unlinked: Vec<UnlinkedMentionItem>,
    pub outgoing: Vec<OutgoingLinkItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagCountEntry {
    pub tag: String,
    pub count: usize,
    pub files: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WikilinkCandidate {
    pub relative_path: String,
    pub stem: String,
    pub headings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphNode {
    pub id: String,
    pub label: String,
    pub exists: bool,
    pub degree: usize,
    pub tags: Vec<String>,
    pub is_center: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphEdge {
    pub source: String,
    pub target: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultGraphData {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RewrittenWikilinkFile {
    pub relative_path: String,
    pub replacements: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_content: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WikilinkRewriteResult {
    pub updated_files: Vec<RewrittenWikilinkFile>,
    pub total_replacements: usize,
}

pub fn is_markdown_path(rel_path: &str) -> bool {
    let lower = rel_path.to_ascii_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown")
}

pub fn strip_markdown_extension(path_or_name: &str) -> String {
    let lower = path_or_name.to_ascii_lowercase();
    if lower.ends_with(".markdown") && path_or_name.len() > ".markdown".len() {
        path_or_name[..path_or_name.len() - ".markdown".len()].to_owned()
    } else if lower.ends_with(".md") && path_or_name.len() > ".md".len() {
        path_or_name[..path_or_name.len() - ".md".len()].to_owned()
    } else {
        path_or_name.to_owned()
    }
}

fn base_name(rel_path: &str) -> &str {
    rel_path.rsplit('/').next().unwrap_or(rel_path)
}

fn parent_dir(rel_path: &str) -> &str {
    match rel_path.rsplit_once('/') {
        Some((parent, _)) => parent,
        None => "",
    }
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

fn detect_fence_start(line: &str) -> Option<(char, usize)> {
    let stripped = line
        .strip_prefix("   ")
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
    let stripped = line
        .strip_prefix("   ")
        .or_else(|| line.strip_prefix("  "))
        .or_else(|| line.strip_prefix(' '))
        .unwrap_or(line);
    let count = stripped.chars().take_while(|&c| c == fence_char).count();
    count >= min_len && stripped[count * fence_char.len_utf8()..].trim().is_empty()
}

fn find_frontmatter_end_line(lines: &[&str]) -> usize {
    if lines.first().map(|l| l.trim()) != Some("---") {
        return 0;
    }
    for (idx, line) in lines.iter().enumerate().skip(1) {
        let trimmed = line.trim();
        if trimmed == "---" || trimmed == "..." {
            return idx + 1;
        }
    }
    0
}

fn parse_atx_heading(line: &str) -> Option<(u8, String)> {
    let stripped = line
        .strip_prefix("   ")
        .or_else(|| line.strip_prefix("  "))
        .or_else(|| line.strip_prefix(' '))
        .unwrap_or(line);
    let hashes = stripped.bytes().take_while(|&b| b == b'#').count();
    if !(1..=6).contains(&hashes) {
        return None;
    }
    let rest = &stripped[hashes..];
    if !rest.starts_with(' ') && !rest.starts_with('\t') {
        return None;
    }
    let trimmed = rest.trim().trim_end_matches('#').trim();
    if trimmed.is_empty() {
        return None;
    }
    Some((hashes as u8, trimmed.to_owned()))
}

struct LineSlice<'a> {
    text: &'a str,
    byte_start: usize,
    utf16_start: usize,
    line_number: usize,
}

fn split_lines_with_offsets(content: &str) -> Vec<LineSlice<'_>> {
    let mut out = Vec::new();
    let bytes = content.as_bytes();
    let mut byte_pos = 0usize;
    let mut utf16_pos = 0usize;
    let mut line_num = 1usize;

    while byte_pos <= bytes.len() {
        let mut end = byte_pos;
        while end < bytes.len() && bytes[end] != b'\n' {
            end += 1;
        }
        let raw_line = &content[byte_pos..end];
        let clean_line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        out.push(LineSlice {
            text: clean_line,
            byte_start: byte_pos,
            utf16_start: utf16_pos,
            line_number: line_num,
        });
        if end >= bytes.len() {
            break;
        }
        // Include `\n` (and `\r` if present) in next line's offsets.
        utf16_pos += utf16_len(&content[byte_pos..=end]);
        byte_pos = end + 1;
        line_num += 1;
    }

    out
}

pub fn extract_headings(markdown: &str) -> Vec<IndexedHeading> {
    let slices = split_lines_with_offsets(markdown);
    let plain_lines: Vec<&str> = slices.iter().map(|s| s.text).collect();
    let start_line = find_frontmatter_end_line(&plain_lines);
    let mut active_fence: Option<(char, usize)> = None;
    let mut headings = Vec::new();

    for slice in slices.iter().skip(start_line) {
        if let Some((fence_char, fence_len)) = active_fence {
            if is_fence_close(slice.text, fence_char, fence_len) {
                active_fence = None;
            }
            continue;
        }
        if let Some(fence) = detect_fence_start(slice.text) {
            active_fence = Some(fence);
            continue;
        }
        if let Some((level, text)) = parse_atx_heading(slice.text) {
            headings.push(IndexedHeading {
                level,
                text,
                line_number: slice.line_number,
                offset: slice.utf16_start,
            });
        }
    }

    headings
}

fn parse_wikilink_inner(inner: &str) -> Option<(String, Option<String>, Option<String>)> {
    let trimmed = inner.trim();
    if trimmed.is_empty() || trimmed.contains('\n') || trimmed.contains('\r') {
        return None;
    }
    let (before_alias, alias) = match trimmed.split_once('|') {
        Some((left, right)) => {
            let clean_alias = right.trim();
            (
                left.trim(),
                if clean_alias.is_empty() {
                    None
                } else {
                    Some(clean_alias.to_owned())
                },
            )
        }
        None => (trimmed, None),
    };

    let (target_part, heading) = match before_alias.split_once('#') {
        Some((left, right)) => {
            let clean_heading = right.trim();
            (
                left.trim(),
                if clean_heading.is_empty() {
                    None
                } else {
                    Some(clean_heading.to_owned())
                },
            )
        }
        None => (before_alias.trim(), None),
    };

    if target_part.is_empty() && heading.is_none() {
        return None;
    }

    Some((target_part.to_owned(), heading, alias))
}

/// Extract all `[[wikilinks]]` (skipping frontmatter, fenced code, inline code, and `![[embeds]]`).
pub fn extract_wikilinks(markdown: &str) -> Vec<ParsedWikilink> {
    let slices = split_lines_with_offsets(markdown);
    let plain_lines: Vec<&str> = slices.iter().map(|s| s.text).collect();
    let start_line = find_frontmatter_end_line(&plain_lines);
    let mut active_fence: Option<(char, usize)> = None;
    let mut links = Vec::new();

    for slice in slices.iter().skip(start_line) {
        if let Some((fence_char, fence_len)) = active_fence {
            if is_fence_close(slice.text, fence_char, fence_len) {
                active_fence = None;
            }
            continue;
        }
        if let Some(fence) = detect_fence_start(slice.text) {
            active_fence = Some(fence);
            continue;
        }
        if !slice.text.contains("[[") {
            continue;
        }

        let bytes = slice.text.as_bytes();
        let len = bytes.len();
        let mut i = 0usize;

        while i < len {
            // Skip inline code spans cleanly.
            if bytes[i] == b'`' {
                let start_ticks = bytes[i..].iter().take_while(|&&b| b == b'`').count();
                i += start_ticks;
                let mut closed = false;
                while i < len {
                    if bytes[i] == b'`' {
                        let close_ticks = bytes[i..].iter().take_while(|&&b| b == b'`').count();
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

            if i + 1 < len && bytes[i] == b'[' && bytes[i + 1] == b'[' {
                // Skip escaped `\[[` and media embeds `![[...]]`.
                let escaped = i > 0 && bytes[i - 1] == b'\\';
                let embedded = i > 0 && bytes[i - 1] == b'!';
                if !escaped && !embedded {
                    let inner_start = i + 2;
                    if let Some(rel_close) = slice.text[inner_start..].find("]]") {
                        let inner_end = inner_start + rel_close;
                        let inner = &slice.text[inner_start..inner_end];
                        if !inner.contains("[[")
                            && let Some((target, heading, alias)) = parse_wikilink_inner(inner)
                        {
                            let end_pos = inner_end + 2;
                            links.push(ParsedWikilink {
                                raw: slice.text[i..end_pos].to_owned(),
                                target,
                                heading,
                                alias,
                                line_number: slice.line_number,
                                line_text: slice.text.to_owned(),
                                byte_start: slice.byte_start + i,
                                byte_end: slice.byte_start + end_pos,
                            });
                            i = end_pos;
                            continue;
                        }
                    }
                }
            }

            i += 1;
        }
    }

    links
}

fn strip_yaml_quotes(raw: &str) -> &str {
    let trimmed = raw.trim();
    if trimmed.len() >= 2
        && ((trimmed.starts_with('"') && trimmed.ends_with('"'))
            || (trimmed.starts_with('\'') && trimmed.ends_with('\'')))
    {
        &trimmed[1..trimmed.len() - 1]
    } else {
        trimmed
    }
}

fn extract_frontmatter_properties(content: &str) -> Vec<IndexedProperty> {
    let lines = split_lines_with_offsets(content);
    let Some(first) = lines.first() else {
        return Vec::new();
    };
    if first.text.trim_start_matches('\u{feff}').trim() != "---" {
        return Vec::new();
    }

    let mut closing_idx = None;
    for (idx, slice) in lines.iter().enumerate().skip(1) {
        let trimmed = slice.text.trim();
        if trimmed == "---" || trimmed == "..." {
            closing_idx = Some(idx);
            break;
        }
    }
    let Some(end_idx) = closing_idx else {
        return Vec::new();
    };

    let mut props: Vec<IndexedProperty> = Vec::new();
    let mut current_list_key: Option<(String, usize)> = None;

    for slice in &lines[1..end_idx] {
        let raw_line = slice.text;
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }

        let indented = raw_line.starts_with(' ') || raw_line.starts_with('\t');
        if let Some(item_rest) = trimmed.strip_prefix("- ")
            && let Some((ref key_lower, prop_idx)) = current_list_key
        {
            let clean_item = strip_yaml_quotes(item_rest).to_lowercase();
            if !clean_item.is_empty() {
                if let Some(existing) = props.get_mut(prop_idx) {
                    if !existing.value_lower.is_empty() {
                        existing.value_lower.push(' ');
                    }
                    existing.value_lower.push_str(&clean_item);
                } else {
                    props.push(IndexedProperty {
                        key_lower: key_lower.clone(),
                        value_lower: clean_item,
                        line_number: slice.line_number,
                        line_text: raw_line.to_owned(),
                        offset: slice.utf16_start,
                    });
                }
            }
            continue;
        }

        if indented {
            continue;
        }

        current_list_key = None;
        let Some((raw_key, raw_val)) = raw_line.split_once(':') else {
            continue;
        };
        let key = raw_key.trim();
        if key.is_empty() || key.contains(' ') {
            continue;
        }
        let key_lower = key.to_lowercase();
        let val_trimmed = raw_val.trim();

        let value_lower = if val_trimmed.starts_with('[') && val_trimmed.ends_with(']') {
            let inner = &val_trimmed[1..val_trimmed.len() - 1];
            inner
                .split(',')
                .map(strip_yaml_quotes)
                .filter(|s| !s.is_empty())
                .map(str::to_lowercase)
                .collect::<Vec<_>>()
                .join(" ")
        } else {
            strip_yaml_quotes(val_trimmed).to_lowercase()
        };

        let prop_idx = props.len();
        props.push(IndexedProperty {
            key_lower: key_lower.clone(),
            value_lower,
            line_number: slice.line_number,
            line_text: raw_line.to_owned(),
            offset: slice.utf16_start,
        });

        if val_trimmed.is_empty() {
            current_list_key = Some((key_lower, prop_idx));
        }
    }

    props
}

fn build_indexed_document(
    relative_path: String,
    content: String,
    modified_ms: Option<u64>,
) -> IndexedDocument {
    let name = base_name(&relative_path).to_owned();
    let stem = strip_markdown_extension(&name);
    let stem_lower = stem.to_lowercase();
    let path_no_ext_lower = strip_markdown_extension(&relative_path).to_lowercase();
    let content_lower = content.to_lowercase();
    let tags = extract_markdown_tags(&content);
    let properties = extract_frontmatter_properties(&content);
    let headings = extract_headings(&content);
    let outgoing_links = extract_wikilinks(&content);

    IndexedDocument {
        relative_path,
        name,
        stem,
        stem_lower,
        path_no_ext_lower,
        content,
        content_lower,
        modified_ms,
        tags,
        properties,
        headings,
        outgoing_links,
    }
}

#[derive(Default)]
pub struct VaultIndex {
    vault_root: Option<PathBuf>,
    initialized: bool,
    docs: BTreeMap<String, IndexedDocument>,
}

impl VaultIndex {
    pub fn clear(&mut self) {
        self.vault_root = None;
        self.initialized = false;
        self.docs.clear();
    }

    pub fn ensure_initialized(&mut self, vault_root: &Path, settings: &VaultSettings) {
        if self.initialized && self.vault_root.as_deref() == Some(vault_root) {
            return;
        }
        self.rebuild(vault_root, settings);
    }

    pub fn rebuild(&mut self, vault_root: &Path, settings: &VaultSettings) {
        self.docs.clear();
        self.vault_root = Some(vault_root.to_path_buf());
        self.initialized = true;
        self.scan_dir_recursive(vault_root, vault_root, "", 0, settings);
    }

    fn scan_dir_recursive(
        &mut self,
        vault_root: &Path,
        dir: &Path,
        prefix: &str,
        depth: usize,
        settings: &VaultSettings,
    ) {
        if depth >= MAX_TREE_DEPTH || self.docs.len() >= MAX_INDEXED_FILES {
            return;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };

        for entry in entries.flatten() {
            if self.docs.len() >= MAX_INDEXED_FILES {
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
                self.scan_dir_recursive(vault_root, &full_path, &rel_path, depth + 1, settings);
            } else if file_type.is_file()
                && is_markdown_path(&name)
                && let Ok(content) = read_bounded_utf8(&full_path, MAX_NOTE_BYTES)
            {
                let modified_ms = file_modified_ms(&full_path);
                let doc = build_indexed_document(rel_path.clone(), content, modified_ms);
                self.docs.insert(rel_path, doc);
            }
        }
    }

    pub fn upsert_content(
        &mut self,
        vault_root: &Path,
        rel_path: &str,
        content: String,
        modified_ms: Option<u64>,
    ) {
        if !self.initialized || self.vault_root.as_deref() != Some(vault_root) {
            return;
        }
        if !is_markdown_path(rel_path) {
            return;
        }
        let doc = build_indexed_document(rel_path.to_owned(), content, modified_ms);
        self.docs.insert(rel_path.to_owned(), doc);
    }

    pub fn upsert_from_disk(
        &mut self,
        vault_root: &Path,
        rel_path: &str,
        settings: &VaultSettings,
    ) {
        if !self.initialized || self.vault_root.as_deref() != Some(vault_root) {
            return;
        }
        if !is_markdown_path(rel_path) {
            return;
        }
        for seg in rel_path.split('/') {
            if is_excluded_folder_segment(seg, rel_path, &settings.excluded_folders) {
                self.docs.remove(rel_path);
                return;
            }
        }
        let Ok(target) = resolve_existing_path(vault_root, rel_path) else {
            self.docs.remove(rel_path);
            return;
        };
        let Ok(meta) = fs::symlink_metadata(&target) else {
            self.docs.remove(rel_path);
            return;
        };
        if meta.file_type().is_symlink() || !meta.is_file() {
            self.docs.remove(rel_path);
            return;
        }
        if let Ok(content) = read_bounded_utf8(&target, MAX_NOTE_BYTES) {
            let modified_ms = file_modified_ms(&target);
            let doc = build_indexed_document(rel_path.to_owned(), content, modified_ms);
            self.docs.insert(rel_path.to_owned(), doc);
        }
    }

    pub fn remove_prefix(&mut self, vault_root: &Path, rel_path: &str) {
        if !self.initialized || self.vault_root.as_deref() != Some(vault_root) {
            return;
        }
        let prefix = format!("{rel_path}/");
        self.docs
            .retain(|k, _| k != rel_path && !k.starts_with(&prefix));
    }

    pub fn remap_prefix(&mut self, vault_root: &Path, from_path: &str, to_path: &str) {
        if !self.initialized || self.vault_root.as_deref() != Some(vault_root) {
            return;
        }
        let prefix = format!("{from_path}/");
        let keys: Vec<String> = self
            .docs
            .keys()
            .filter(|k| k.as_str() == from_path || k.starts_with(&prefix))
            .cloned()
            .collect();

        for old_key in keys {
            if let Some(old_doc) = self.docs.remove(&old_key) {
                let new_key = if old_key == from_path {
                    to_path.to_owned()
                } else {
                    format!("{to_path}{}", &old_key[from_path.len()..])
                };
                if is_markdown_path(&new_key) {
                    let rebuilt =
                        build_indexed_document(new_key.clone(), old_doc.content, old_doc.modified_ms);
                    self.docs.insert(new_key, rebuilt);
                }
            }
        }
    }

    pub fn resolve_wikilink_target(&self, source_path: &str, raw_target: &str) -> Option<String> {
        let normalized = raw_target.trim().replace('\\', "/");
        let trimmed = normalized.trim_start_matches("./").trim_matches('/');
        if trimmed.is_empty() {
            return Some(source_path.to_owned());
        }

        let target_lower = trimmed.to_lowercase();
        let target_no_ext = strip_markdown_extension(trimmed).to_lowercase();

        // 1. Exact relative path match (with or without extension)
        for doc in self.docs.values() {
            if doc.relative_path.to_lowercase() == target_lower
                || doc.path_no_ext_lower == target_no_ext
            {
                return Some(doc.relative_path.clone());
            }
        }

        // 2. Relative to source folder when target contains no leading root match
        let source_parent = parent_dir(source_path);
        if !source_parent.is_empty() {
            let sibling_candidate = format!("{source_parent}/{target_no_ext}").to_lowercase();
            for doc in self.docs.values() {
                if doc.path_no_ext_lower == sibling_candidate {
                    return Some(doc.relative_path.clone());
                }
            }
        }

        // 3. Basename / stem match (prefer same folder, then shortest path)
        if !trimmed.contains('/') {
            let mut candidates: Vec<&IndexedDocument> = self
                .docs
                .values()
                .filter(|doc| doc.stem_lower == target_no_ext)
                .collect();
            if candidates.is_empty() {
                return None;
            }
            candidates.sort_by(|a, b| {
                let a_same_dir = parent_dir(&a.relative_path) == source_parent;
                let b_same_dir = parent_dir(&b.relative_path) == source_parent;
                b_same_dir
                    .cmp(&a_same_dir)
                    .then_with(|| a.relative_path.len().cmp(&b.relative_path.len()))
                    .then_with(|| a.relative_path.cmp(&b.relative_path))
            });
            return Some(candidates[0].relative_path.clone());
        }

        None
    }

    pub fn search(&self, query: &VaultSearchQuery) -> Result<VaultSearchResponse, String> {
        let parsed = parse_search_operators(&query.query);
        let effective_path = query
            .path_filter
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_lowercase)
            .or(parsed.path_filter);
        let effective_tag = query
            .tag_filter
            .as_deref()
            .map(|s| s.trim().trim_start_matches('#').to_lowercase())
            .filter(|s| !s.is_empty())
            .or(parsed.tag_filter);
        let property_filters = parsed.property_filters;
        let needle = parsed.text;

        if needle.is_empty()
            && effective_path.is_none()
            && effective_tag.is_none()
            && property_filters.is_empty()
        {
            return Ok(VaultSearchResponse::default());
        }

        let regex_matcher = if query.use_regex && !needle.is_empty() {
            let re = RegexBuilder::new(&needle)
                .case_insensitive(!query.case_sensitive)
                .size_limit(MAX_REGEX_SIZE_BYTES)
                .build()
                .map_err(|e| format!("Invalid regex pattern: {e}"))?;
            Some(re)
        } else {
            None
        };

        let needle_lower = needle.to_lowercase();
        let max_files = query
            .max_results
            .unwrap_or(MAX_SEARCH_FILES)
            .clamp(1, MAX_SEARCH_FILES);

        let mut files = Vec::new();
        let mut total_matches = 0usize;
        let mut truncated = false;

        for doc in self.docs.values() {
            if let Some(ref pf) = effective_path
                && !doc.relative_path.to_lowercase().contains(pf)
            {
                continue;
            }
            if let Some(ref tf) = effective_tag
                && !doc.tags.iter().any(|t| t == tf || t.starts_with(&format!("{tf}/")))
            {
                continue;
            }

            let mut matched_property: Option<&IndexedProperty> = None;
            if !property_filters.is_empty() {
                let mut all_matched = true;
                for filter in &property_filters {
                    let hit = doc.properties.iter().find(|prop| {
                        prop.key_lower == filter.key_lower
                            && match filter.value_lower {
                                Some(ref expected) => prop.value_lower.contains(expected),
                                None => true,
                            }
                    });
                    if let Some(prop) = hit {
                        if matched_property.is_none() {
                            matched_property = Some(prop);
                        }
                    } else {
                        all_matched = false;
                        break;
                    }
                }
                if !all_matched {
                    continue;
                }
            }

            // Filter-only query (e.g. `tag:rust`, `path:notes`, or `prop:status=done` without text needle)
            if needle.is_empty() {
                if files.len() >= max_files {
                    truncated = true;
                    break;
                }
                let (line_number, preview, offset) = if let Some(prop) = matched_property {
                    (prop.line_number, prop.line_text.clone(), prop.offset)
                } else {
                    (
                        1,
                        doc.content.lines().next().unwrap_or_default().to_owned(),
                        0,
                    )
                };
                files.push(SearchFileResult {
                    relative_path: doc.relative_path.clone(),
                    name: doc.name.clone(),
                    matches: vec![SearchLineMatch {
                        line_number,
                        line_text: preview,
                        match_start: 0,
                        match_end: 0,
                        offset,
                    }],
                    total_matches: 1,
                });
                total_matches += 1;
                continue;
            }

            // Fast pre-filter for literal searches before line scanning.
            if regex_matcher.is_none() {
                if query.case_sensitive {
                    if !doc.content.contains(&needle) {
                        continue;
                    }
                } else if !doc.content_lower.contains(&needle_lower) {
                    continue;
                }
            }

            let mut file_matches = Vec::new();
            let mut file_total_matches = 0usize;

            for slice in split_lines_with_offsets(&doc.content) {
                if let Some(ref re) = regex_matcher {
                    for m in re.find_iter(slice.text) {
                        file_total_matches += 1;
                        if file_matches.len() < MAX_SEARCH_MATCHES_PER_FILE {
                            let match_start = utf16_len(&slice.text[..m.start()]);
                            let match_end = utf16_len(&slice.text[..m.end()]);
                            file_matches.push(SearchLineMatch {
                                line_number: slice.line_number,
                                line_text: slice.text.to_owned(),
                                match_start,
                                match_end,
                                offset: slice.utf16_start + match_start,
                            });
                        }
                    }
                } else if query.case_sensitive {
                    let mut search_from = 0usize;
                    while let Some(pos) = slice.text[search_from..].find(&needle) {
                        let start = search_from + pos;
                        let end = start + needle.len();
                        file_total_matches += 1;
                        if file_matches.len() < MAX_SEARCH_MATCHES_PER_FILE {
                            let match_start = utf16_len(&slice.text[..start]);
                            let match_end = utf16_len(&slice.text[..end]);
                            file_matches.push(SearchLineMatch {
                                line_number: slice.line_number,
                                line_text: slice.text.to_owned(),
                                match_start,
                                match_end,
                                offset: slice.utf16_start + match_start,
                            });
                        }
                        search_from = end.max(start + 1);
                    }
                } else {
                    let line_lower = slice.text.to_lowercase();
                    let mut search_from = 0usize;
                    while let Some(pos) = line_lower[search_from..].find(&needle_lower) {
                        let start_lower = search_from + pos;
                        let end_lower = start_lower + needle_lower.len();
                        file_total_matches += 1;
                        if file_matches.len() < MAX_SEARCH_MATCHES_PER_FILE {
                            let match_start = utf16_len(&line_lower[..start_lower]);
                            let match_end = utf16_len(&line_lower[..end_lower]);
                            file_matches.push(SearchLineMatch {
                                line_number: slice.line_number,
                                line_text: slice.text.to_owned(),
                                match_start,
                                match_end,
                                offset: slice.utf16_start + match_start,
                            });
                        }
                        search_from = end_lower.max(start_lower + 1);
                    }
                }
            }

            if file_total_matches == 0 {
                continue;
            }

            if files.len() >= max_files || total_matches + file_matches.len() > MAX_SEARCH_TOTAL_MATCHES
            {
                truncated = true;
                break;
            }

            total_matches += file_total_matches;
            files.push(SearchFileResult {
                relative_path: doc.relative_path.clone(),
                name: doc.name.clone(),
                matches: file_matches,
                total_matches: file_total_matches,
            });
        }

        let total_files = files.len();
        Ok(VaultSearchResponse {
            files,
            total_files,
            total_matches,
            truncated,
        })
    }

    pub fn backlinks(
        &self,
        target_path: &str,
        include_unlinked: bool,
    ) -> NoteBacklinksResponse {
        let mut linked = Vec::new();
        let mut unlinked = Vec::new();
        let mut outgoing = Vec::new();

        if let Some(target_doc) = self.docs.get(target_path) {
            for link in &target_doc.outgoing_links {
                let resolved = self.resolve_wikilink_target(target_path, &link.target);
                outgoing.push(OutgoingLinkItem {
                    raw_target: link.target.clone(),
                    resolved_path: resolved,
                    heading: link.heading.clone(),
                    alias: link.alias.clone(),
                    line_number: link.line_number,
                });
            }
        }

        let target_stem = strip_markdown_extension(base_name(target_path));
        let target_stem_lower = target_stem.to_lowercase();
        let can_scan_unlinked = include_unlinked && target_stem.chars().count() >= 2;

        for doc in self.docs.values() {
            if doc.relative_path == target_path {
                continue;
            }
            let mut linked_lines = HashSet::new();
            for link in &doc.outgoing_links {
                if let Some(resolved) = self.resolve_wikilink_target(&doc.relative_path, &link.target)
                    && resolved == target_path
                {
                    linked_lines.insert(link.line_number);
                    linked.push(BacklinkItem {
                        source_path: doc.relative_path.clone(),
                        source_name: doc.name.clone(),
                        line_number: link.line_number,
                        line_text: link.line_text.clone(),
                        raw_link: link.raw.clone(),
                        heading: link.heading.clone(),
                    });
                }
            }

            if can_scan_unlinked
                && unlinked.len() < MAX_UNLINKED_MENTIONS
                && doc.content_lower.contains(&target_stem_lower)
            {
                let slices = split_lines_with_offsets(&doc.content);
                let plain_lines: Vec<&str> = slices.iter().map(|s| s.text).collect();
                let start_line = find_frontmatter_end_line(&plain_lines);
                let mut active_fence: Option<(char, usize)> = None;

                for slice in slices.iter().skip(start_line) {
                    if unlinked.len() >= MAX_UNLINKED_MENTIONS {
                        break;
                    }
                    if let Some((fc, fl)) = active_fence {
                        if is_fence_close(slice.text, fc, fl) {
                            active_fence = None;
                        }
                        continue;
                    }
                    if let Some(fence) = detect_fence_start(slice.text) {
                        active_fence = Some(fence);
                        continue;
                    }
                    if linked_lines.contains(&slice.line_number) {
                        continue;
                    }
                    let line_lower = slice.text.to_lowercase();
                    if let Some((m_start, m_end)) =
                        find_whole_word_match(&line_lower, &target_stem_lower)
                    {
                        unlinked.push(UnlinkedMentionItem {
                            source_path: doc.relative_path.clone(),
                            source_name: doc.name.clone(),
                            line_number: slice.line_number,
                            line_text: slice.text.to_owned(),
                            match_start: m_start,
                            match_end: m_end,
                        });
                    }
                }
            }
        }

        NoteBacklinksResponse {
            linked,
            unlinked,
            outgoing,
        }
    }

    pub fn list_tags(&self) -> Vec<TagCountEntry> {
        let mut map: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for doc in self.docs.values() {
            for tag in &doc.tags {
                map.entry(tag.clone())
                    .or_default()
                    .push(doc.relative_path.clone());
            }
        }
        map.into_iter()
            .map(|(tag, files)| TagCountEntry {
                count: files.len(),
                tag,
                files,
            })
            .collect()
    }

    pub fn wikilink_candidates(&self) -> Vec<WikilinkCandidate> {
        self.docs
            .values()
            .map(|doc| WikilinkCandidate {
                relative_path: doc.relative_path.clone(),
                stem: doc.stem.clone(),
                headings: doc.headings.iter().map(|h| h.text.clone()).collect(),
            })
            .collect()
    }

    pub fn graph(
        &self,
        center_path: Option<&str>,
        depth: u8,
        include_orphans: bool,
        tag_filter: Option<&str>,
        query_filter: Option<&str>,
    ) -> VaultGraphData {
        let clean_tag = tag_filter
            .map(|s| s.trim().trim_start_matches('#').to_lowercase())
            .filter(|s| !s.is_empty());
        let clean_query = query_filter
            .map(|s| s.trim().to_lowercase())
            .filter(|s| !s.is_empty());

        let mut allowed_docs: HashSet<String> = HashSet::new();
        for doc in self.docs.values() {
            if let Some(ref tf) = clean_tag
                && !doc.tags.iter().any(|t| t == tf || t.starts_with(&format!("{tf}/")))
            {
                continue;
            }
            if let Some(ref qf) = clean_query
                && !doc.relative_path.to_lowercase().contains(qf)
                && !doc.stem_lower.contains(qf)
            {
                continue;
            }
            allowed_docs.insert(doc.relative_path.clone());
        }

        // Build full directed + deduplicated edge list and unresolved target nodes.
        let mut edge_set: BTreeSet<(String, String)> = BTreeSet::new();
        let mut unresolved_labels: HashMap<String, String> = HashMap::new();
        let mut adjacency: HashMap<String, HashSet<String>> = HashMap::new();

        for doc in self.docs.values() {
            for link in &doc.outgoing_links {
                if link.target.trim().is_empty() {
                    continue;
                }
                let target_id = match self.resolve_wikilink_target(&doc.relative_path, &link.target) {
                    Some(resolved) => resolved,
                    None => {
                        let ghost_key = format!("unresolved:{}", link.target.trim().to_lowercase());
                        unresolved_labels
                            .entry(ghost_key.clone())
                            .or_insert_with(|| link.target.trim().to_owned());
                        ghost_key
                    }
                };
                if target_id == doc.relative_path {
                    continue;
                }
                edge_set.insert((doc.relative_path.clone(), target_id.clone()));
                adjacency
                    .entry(doc.relative_path.clone())
                    .or_default()
                    .insert(target_id.clone());
                adjacency
                    .entry(target_id)
                    .or_default()
                    .insert(doc.relative_path.clone());
            }
        }

        // Determine visible node set (Local BFS or Global filtered).
        let visible_ids: HashSet<String> = if let Some(center) = center_path {
            let max_depth = depth.clamp(1, 3);
            let mut visited = HashSet::new();
            let mut queue = VecDeque::new();
            visited.insert(center.to_owned());
            queue.push_back((center.to_owned(), 0u8));

            while let Some((node_id, d)) = queue.pop_front() {
                if d >= max_depth {
                    continue;
                }
                if let Some(neighbors) = adjacency.get(&node_id) {
                    for next in neighbors {
                        if visited.insert(next.clone()) {
                            queue.push_back((next.clone(), d + 1));
                        }
                    }
                }
            }
            visited
        } else {
            let mut set = allowed_docs.clone();
            // Include unresolved targets referenced by allowed docs.
            for (src, dst) in &edge_set {
                if allowed_docs.contains(src) && dst.starts_with("unresolved:") {
                    set.insert(dst.clone());
                }
            }
            set
        };

        let mut edges: Vec<GraphEdge> = edge_set
            .into_iter()
            .filter(|(src, dst)| visible_ids.contains(src) && visible_ids.contains(dst))
            .map(|(source, target)| GraphEdge { source, target })
            .collect();
        edges.sort_by(|a, b| a.source.cmp(&b.source).then_with(|| a.target.cmp(&b.target)));

        let mut degree_map: HashMap<String, usize> = HashMap::new();
        for edge in &edges {
            *degree_map.entry(edge.source.clone()).or_insert(0) += 1;
            *degree_map.entry(edge.target.clone()).or_insert(0) += 1;
        }

        let mut nodes = Vec::new();
        for id in visible_ids {
            let degree = degree_map.get(&id).copied().unwrap_or(0);
            let is_center = center_path == Some(id.as_str());
            if !include_orphans && degree == 0 && !is_center {
                continue;
            }
            if let Some(doc) = self.docs.get(&id) {
                nodes.push(GraphNode {
                    id: doc.relative_path.clone(),
                    label: doc.stem.clone(),
                    exists: true,
                    degree,
                    tags: doc.tags.clone(),
                    is_center,
                });
            } else if let Some(label) = unresolved_labels.get(&id) {
                nodes.push(GraphNode {
                    id,
                    label: label.clone(),
                    exists: false,
                    degree,
                    tags: Vec::new(),
                    is_center,
                });
            }
        }
        nodes.sort_by(|a, b| b.degree.cmp(&a.degree).then_with(|| a.id.cmp(&b.id)));

        VaultGraphData { nodes, edges }
    }

    /// Rewrites `[[wikilinks]]` across all indexed Markdown notes when a note or folder
    /// was renamed or moved from `from_path` to `to_path`.
    /// Must be called AFTER the filesystem rename/move and BEFORE or AFTER `remap_prefix`
    /// (this method remaps the index internally first so resolution uses the new vault state).
    pub fn rewrite_wikilinks_for_move(
        &mut self,
        vault_root: &Path,
        from_path: &str,
        to_path: &str,
        self_writes: Option<&SelfWriteRegistry>,
    ) -> Result<WikilinkRewriteResult, String> {
        if !self.initialized || self.vault_root.as_deref() != Some(vault_root) {
            return Ok(WikilinkRewriteResult::default());
        }

        let prefix = format!("{from_path}/");
        // Snapshot old -> new path mappings for affected markdown files.
        let mut moved_files: HashMap<String, String> = HashMap::new();
        for key in self.docs.keys() {
            if key == from_path && is_markdown_path(key) {
                moved_files.insert(key.clone(), to_path.to_owned());
            } else if key.starts_with(&prefix) && is_markdown_path(key) {
                let new_key = format!("{to_path}{}", &key[from_path.len()..]);
                moved_files.insert(key.clone(), new_key);
            }
        }

        if moved_files.is_empty() {
            self.remap_prefix(vault_root, from_path, to_path);
            return Ok(WikilinkRewriteResult::default());
        }

        // Resolve all links against the pre-move index so we know with 100% precision
        // which links pointed to one of the moved files.
        let mut planned_edits: Vec<(String, String, String, usize)> = Vec::new();

        // Count stem frequencies post-move to decide whether short `[[stem]]` is unique.
        let mut post_move_stem_counts: HashMap<String, usize> = HashMap::new();
        for key in self.docs.keys() {
            let final_path = moved_files.get(key).map(String::as_str).unwrap_or(key);
            let stem_lower = strip_markdown_extension(base_name(final_path)).to_lowercase();
            *post_move_stem_counts.entry(stem_lower).or_insert(0) += 1;
        }

        for doc in self.docs.values() {
            let mut edits: Vec<(usize, usize, String)> = Vec::new();

            for link in &doc.outgoing_links {
                if link.target.trim().is_empty() {
                    continue;
                }
                let Some(resolved_old) = self.resolve_wikilink_target(&doc.relative_path, &link.target)
                else {
                    continue;
                };
                let Some(new_target_path) = moved_files.get(&resolved_old) else {
                    continue;
                };

                let new_target_text = format_rewritten_target(
                    &link.target,
                    new_target_path,
                    &post_move_stem_counts,
                );
                let mut replacement = String::from("[[");
                replacement.push_str(&new_target_text);
                if let Some(ref heading) = link.heading {
                    replacement.push('#');
                    replacement.push_str(heading);
                }
                if let Some(ref alias) = link.alias {
                    replacement.push('|');
                    replacement.push_str(alias);
                }
                replacement.push_str("]]");

                if replacement != link.raw {
                    edits.push((link.byte_start, link.byte_end, replacement));
                }
            }

            if edits.is_empty() {
                continue;
            }

            // Apply byte-range edits in reverse order so earlier offsets stay valid.
            edits.sort_by_key(|a| std::cmp::Reverse(a.0));
            let mut updated = doc.content.clone();
            let replacements = edits.len();
            for (start, end, repl) in edits {
                if start <= end && end <= updated.len() && updated.is_char_boundary(start) && updated.is_char_boundary(end) {
                    updated.replace_range(start..end, &repl);
                }
            }

            let final_doc_path = moved_files
                .get(&doc.relative_path)
                .cloned()
                .unwrap_or_else(|| doc.relative_path.clone());
            planned_edits.push((final_doc_path, doc.content.clone(), updated, replacements));
        }

        // Remap the index keys now that pre-move resolution is complete.
        self.remap_prefix(vault_root, from_path, to_path);

        let mut result = WikilinkRewriteResult::default();
        for (rel_path, previous_content, updated_content, replacements) in planned_edits {
            let Ok(disk_path) = resolve_existing_path(vault_root, &rel_path) else {
                continue;
            };
            let bytes = updated_content.as_bytes();
            if atomic_write_file(&disk_path, bytes).is_err() {
                continue;
            }
            if let Some(registry) = self_writes {
                let hash = sha256_hex(bytes);
                registry.record(disk_path.clone(), hash);
            }
            let modified_ms = file_modified_ms(&disk_path);
            let doc = build_indexed_document(rel_path.clone(), updated_content.clone(), modified_ms);
            self.docs.insert(rel_path.clone(), doc);

            let include_undo_payload = previous_content.len() <= MAX_REWRITE_UNDO_BYTES
                && updated_content.len() <= MAX_REWRITE_UNDO_BYTES;
            result.total_replacements += replacements;
            result.updated_files.push(RewrittenWikilinkFile {
                relative_path: rel_path,
                replacements,
                previous_content: include_undo_payload.then_some(previous_content),
                updated_content: include_undo_payload.then_some(updated_content),
            });
        }

        Ok(result)
    }
}

fn format_rewritten_target(
    old_target: &str,
    new_rel_path: &str,
    post_move_stem_counts: &HashMap<String, usize>,
) -> String {
    let had_ext = is_markdown_path(old_target);
    let had_slash = old_target.contains('/') || old_target.contains('\\');
    let new_stem = strip_markdown_extension(base_name(new_rel_path));
    let new_stem_unique = post_move_stem_counts
        .get(&new_stem.to_lowercase())
        .copied()
        .unwrap_or(0)
        <= 1;

    if had_slash || !new_stem_unique {
        if had_ext {
            new_rel_path.to_owned()
        } else {
            strip_markdown_extension(new_rel_path)
        }
    } else if had_ext {
        base_name(new_rel_path).to_owned()
    } else {
        new_stem
    }
}

struct PropertySearchFilter {
    key_lower: String,
    value_lower: Option<String>,
}

struct ParsedSearchOperators {
    path_filter: Option<String>,
    tag_filter: Option<String>,
    property_filters: Vec<PropertySearchFilter>,
    text: String,
}

fn tokenize_search_query(raw: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut in_quotes: Option<char> = None;

    for ch in raw.chars() {
        match in_quotes {
            Some(q) if ch == q => {
                in_quotes = None;
                current.push(ch);
            }
            Some(_) => current.push(ch),
            None if ch == '"' || ch == '\'' => {
                in_quotes = Some(ch);
                current.push(ch);
            }
            None if ch.is_whitespace() => {
                if !current.is_empty() {
                    tokens.push(std::mem::take(&mut current));
                }
            }
            None => current.push(ch),
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

fn parse_property_operator_body(raw_body: &str) -> Option<PropertySearchFilter> {
    let body = raw_body.trim();
    if body.is_empty() {
        return None;
    }

    let split = body.split_once('=').or_else(|| body.split_once(':'));
    if let Some((raw_key, raw_val)) = split {
        let key = raw_key.trim().trim_matches('"').trim_matches('\'');
        if key.is_empty() {
            return None;
        }
        let val = strip_yaml_quotes(raw_val).trim();
        let value_lower = if val.is_empty() {
            None
        } else {
            Some(val.to_lowercase())
        };
        return Some(PropertySearchFilter {
            key_lower: key.to_lowercase(),
            value_lower,
        });
    }

    let key = body.trim_matches('"').trim_matches('\'');
    if key.is_empty() {
        return None;
    }
    Some(PropertySearchFilter {
        key_lower: key.to_lowercase(),
        value_lower: None,
    })
}

fn parse_search_operators(raw: &str) -> ParsedSearchOperators {
    let mut path_filter: Option<String> = None;
    let mut tag_filter: Option<String> = None;
    let mut property_filters: Vec<PropertySearchFilter> = Vec::new();
    let mut remaining = Vec::new();

    for token in tokenize_search_query(raw) {
        let lower = token.to_ascii_lowercase();
        if let Some(rest) = lower.strip_prefix("path:") {
            let val = &token[5..];
            if !rest.is_empty() {
                path_filter = Some(strip_yaml_quotes(val).to_lowercase());
                continue;
            }
        }
        if let Some(rest) = lower.strip_prefix("tag:") {
            let val = strip_yaml_quotes(&token[4..]).trim_start_matches('#');
            if !rest.is_empty() && !val.is_empty() {
                tag_filter = Some(val.to_lowercase());
                continue;
            }
        }
        if lower.starts_with("prop:")
            && let Some(filter) = parse_property_operator_body(&token[5..])
        {
            property_filters.push(filter);
            continue;
        }
        if lower.starts_with("property:")
            && let Some(filter) = parse_property_operator_body(&token[9..])
        {
            property_filters.push(filter);
            continue;
        }
        remaining.push(token);
    }

    ParsedSearchOperators {
        path_filter,
        tag_filter,
        property_filters,
        text: remaining.join(" "),
    }
}

fn find_whole_word_match(haystack_lower: &str, needle_lower: &str) -> Option<(usize, usize)> {
    let mut search_from = 0usize;
    while let Some(pos) = haystack_lower[search_from..].find(needle_lower) {
        let start = search_from + pos;
        let end = start + needle_lower.len();
        let left_ok = haystack_lower[..start]
            .chars()
            .next_back()
            .map(|c| !c.is_alphanumeric() && c != '_')
            .unwrap_or(true);
        let right_ok = haystack_lower[end..]
            .chars()
            .next()
            .map(|c| !c.is_alphanumeric() && c != '_')
            .unwrap_or(true);
        if left_ok && right_ok {
            return Some((
                utf16_len(&haystack_lower[..start]),
                utf16_len(&haystack_lower[..end]),
            ));
        }
        search_from = end.max(start + 1);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_vault(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("inktine-index-test-{label}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::canonicalize(dir).unwrap()
    }

    #[test]
    fn extracts_wikilinks_with_headings_aliases_and_skips_code_and_embeds() {
        let md = r#"---
title: Test
---
See [[Alpha]] and [[folder/Beta#Section One|Custom Label]].
Skip ![[photo.png]] and `[[InlineCode]]` and \[[Escaped]].
```md
[[InsideFence]]
```
Heading link [[#Local Heading]] works too.
"#;
        let links = extract_wikilinks(md);
        assert_eq!(links.len(), 3);
        assert_eq!(links[0].target, "Alpha");
        assert_eq!(links[0].heading, None);
        assert_eq!(links[0].alias, None);

        assert_eq!(links[1].target, "folder/Beta");
        assert_eq!(links[1].heading.as_deref(), Some("Section One"));
        assert_eq!(links[1].alias.as_deref(), Some("Custom Label"));

        assert_eq!(links[2].target, "");
        assert_eq!(links[2].heading.as_deref(), Some("Local Heading"));
    }

    #[test]
    fn searches_with_literal_regex_path_and_tag_filters() {
        let root = make_temp_vault("search");
        fs::create_dir_all(root.join("projects")).unwrap();
        fs::write(
            root.join("projects/rust.md"),
            "# Rust Guide\nAsync runtime with #rust/core and tokio.\n",
        )
        .unwrap();
        fs::write(
            root.join("daily.md"),
            "# Daily\nWorking on Rust today #journal.\n",
        )
        .unwrap();

        let mut index = VaultIndex::default();
        index.rebuild(&root, &VaultSettings::default());

        // Case-insensitive literal search
        let res = index
            .search(&VaultSearchQuery {
                query: "rust".into(),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(res.total_files, 2);

        // Path + tag inline operator search
        let filtered = index
            .search(&VaultSearchQuery {
                query: "path:projects tag:rust runtime".into(),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(filtered.total_files, 1);
        assert_eq!(filtered.files[0].relative_path, "projects/rust.md");

        // Regex search
        let regex_res = index
            .search(&VaultSearchQuery {
                query: "to[a-z]+o".into(),
                use_regex: true,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(regex_res.total_files, 1);
        assert_eq!(regex_res.files[0].matches[0].line_number, 2);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn computes_backlinks_unlinked_mentions_tags_and_local_global_graph() {
        let root = make_temp_vault("graph");
        fs::write(root.join("Alpha.md"), "# Alpha\nLinks to [[Beta]] and [[Ghost]]. #work/dev\n").unwrap();
        fs::write(root.join("Beta.md"), "# Beta\nBack to [[Alpha#Alpha|A]]. #work\n").unwrap();
        fs::write(root.join("Gamma.md"), "# Gamma\nPlain mention of Beta without brackets.\n").unwrap();
        fs::write(root.join("Orphan.md"), "# Orphan\nAlone.\n").unwrap();

        let mut index = VaultIndex::default();
        index.rebuild(&root, &VaultSettings::default());

        let bl = index.backlinks("Beta.md", true);
        assert_eq!(bl.linked.len(), 1);
        assert_eq!(bl.linked[0].source_path, "Alpha.md");
        assert_eq!(bl.unlinked.len(), 1);
        assert_eq!(bl.unlinked[0].source_path, "Gamma.md");

        let tags = index.list_tags();
        assert_eq!(tags.len(), 2);

        let global_no_orphans = index.graph(None, 1, false, None, None);
        assert!(global_no_orphans.nodes.iter().all(|n| n.id != "Orphan.md"));
        assert!(global_no_orphans.nodes.iter().any(|n| !n.exists && n.label == "Ghost"));

        let local = index.graph(Some("Alpha.md"), 1, true, None, None);
        assert!(local.nodes.iter().any(|n| n.id == "Alpha.md" && n.is_center));
        assert!(local.nodes.iter().any(|n| n.id == "Beta.md"));
        assert!(!local.nodes.iter().any(|n| n.id == "Orphan.md"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rewrites_wikilinks_atomically_on_note_rename_preserving_heading_and_alias() {
        let root = make_temp_vault("rewrite");
        fs::write(root.join("OldNote.md"), "# Old\nContent\n").unwrap();
        fs::write(
            root.join("Referrer.md"),
            "Check [[OldNote]] and [[OldNote#Old|My Alias]]!\n",
        )
        .unwrap();

        let mut index = VaultIndex::default();
        index.rebuild(&root, &VaultSettings::default());

        // Simulate filesystem rename before rewrite
        fs::rename(root.join("OldNote.md"), root.join("NewNote.md")).unwrap();

        let report = index
            .rewrite_wikilinks_for_move(&root, "OldNote.md", "NewNote.md", None)
            .unwrap();
        assert_eq!(report.total_replacements, 2);
        assert_eq!(report.updated_files.len(), 1);
        assert_eq!(report.updated_files[0].relative_path, "Referrer.md");

        let updated = fs::read_to_string(root.join("Referrer.md")).unwrap();
        assert_eq!(
            updated,
            "Check [[NewNote]] and [[NewNote#Old|My Alias]]!\n"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn searches_with_frontmatter_property_operators() {
        let root = make_temp_vault("prop-search");
        fs::write(
            root.join("task-done.md"),
            "---\nstatus: Done\npriority: high\nauthors:\n  - Ada\n  - Grace\n---\nShipped Inksync release.\n",
        )
        .unwrap();
        fs::write(
            root.join("task-wip.md"),
            "---\nstatus: \"In Progress\"\npriority: low\nreviewers: [Linus, Ken]\n---\nWorking on diagram studio.\n",
        )
        .unwrap();
        fs::write(root.join("plain.md"), "# No frontmatter\nstatus: Done\n").unwrap();

        let mut index = VaultIndex::default();
        index.rebuild(&root, &VaultSettings::default());

        // Key-only match ignores body text that lacks YAML frontmatter
        let by_key = index
            .search(&VaultSearchQuery {
                query: "prop:status".into(),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(by_key.total_files, 2);

        // Key=value and quoted value with spaces via `property:` alias
        let by_quoted = index
            .search(&VaultSearchQuery {
                query: "property:status=\"in progress\"".into(),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(by_quoted.total_files, 1);
        assert_eq!(by_quoted.files[0].relative_path, "task-wip.md");
        assert_eq!(by_quoted.files[0].matches[0].line_number, 2);

        // Multi-line YAML list + inline YAML array + combined prop + text
        let by_list = index
            .search(&VaultSearchQuery {
                query: "prop:authors=ada prop:priority:high Inksync".into(),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(by_list.total_files, 1);
        assert_eq!(by_list.files[0].relative_path, "task-done.md");

        let by_inline_array = index
            .search(&VaultSearchQuery {
                query: "prop:reviewers=linus".into(),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(by_inline_array.total_files, 1);
        assert_eq!(by_inline_array.files[0].relative_path, "task-wip.md");

        let _ = fs::remove_dir_all(&root);
    }
}
