use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::state::CssSnippet;

pub const VAULT_META_DIR: &str = ".scription";
pub const VAULT_SNIPPETS_DIR: &str = "snippets";
pub const ATTACHMENTS_DIR: &str = "attachments";
pub const MAX_NOTE_BYTES: u64 = 10 * 1024 * 1024;
pub const MAX_ATTACHMENT_BYTES: u64 = 25 * 1024 * 1024;
pub const MAX_SETTINGS_BYTES: u64 = 64 * 1024;
pub const MAX_SNIPPET_BYTES: u64 = 128 * 1024;
pub const MAX_SNIPPET_COUNT: usize = 32;
pub const MAX_TREE_DEPTH: usize = 32;
const MAX_SNIPPET_NAME_CHARS: usize = 128;

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

fn is_windows_reserved_name(segment: &str) -> bool {
    let stem = segment.split('.').next().unwrap_or(segment);
    matches!(
        stem.to_ascii_uppercase().as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

/// Validate and split a user-facing relative path into safe path segments.
/// Rejects absolute paths, traversal (`..`), current-dir (`.`), backslashes,
/// NUL/control characters, Windows reserved device names, and direct access to `.scription`.
pub fn parse_safe_relative_components(rel_path: &str) -> Result<Vec<String>, String> {
    if rel_path.is_empty() {
        return Err(String::from("Path cannot be empty"));
    }
    if rel_path.contains('\0') || rel_path.contains('\\') {
        return Err(String::from("Invalid path characters"));
    }

    let path = Path::new(rel_path);
    if path.is_absolute() {
        return Err(String::from("Absolute paths are not allowed"));
    }

    let mut segments = Vec::new();
    for component in path.components() {
        match component {
            Component::Normal(os_str) => {
                let segment = os_str
                    .to_str()
                    .ok_or_else(|| String::from("Path must be valid UTF-8"))?;
                if segment.is_empty()
                    || segment == "."
                    || segment == ".."
                    || segment.ends_with('.')
                    || segment.ends_with(' ')
                    || segment.chars().any(|c| c.is_control())
                {
                    return Err(String::from("Invalid path segment"));
                }
                if is_windows_reserved_name(segment) {
                    return Err(String::from("Reserved system filename is not allowed"));
                }
                segments.push(segment.to_owned());
            }
            Component::Prefix(_) | Component::RootDir | Component::ParentDir | Component::CurDir => {
                return Err(String::from("Invalid path traversal or root component"));
            }
        }
    }

    let Some(first) = segments.first() else {
        return Err(String::from("Path cannot refer to the vault root"));
    };

    // Case-insensitive: `.SCRIPTION` is the same directory on Windows/macOS filesystems.
    if first.eq_ignore_ascii_case(VAULT_META_DIR) {
        return Err(String::from("Access to internal .scription directory is restricted"));
    }

    Ok(segments)
}

/// A snippet name is a plain, visible `*.css` file name without separators or control chars.
pub fn is_valid_snippet_file_name(name: &str) -> bool {
    if name.is_empty() || name.starts_with('.') || name.chars().count() > MAX_SNIPPET_NAME_CHARS {
        return false;
    }
    if name
        .chars()
        .any(|c| c.is_control() || matches!(c, '/' | '\\' | ':'))
    {
        return false;
    }
    name.to_ascii_lowercase().ends_with(".css")
}

/// Inspect an internal directory (e.g. `.scription`, `.scription/snippets`).
/// Returns `Ok(None)` when it does not exist, the canonical path when it is a real
/// directory inside the vault, and an error for symlinks or foreign file types.
fn inspect_internal_dir(vault_root: &Path, dir: &Path) -> Result<Option<PathBuf>, String> {
    match fs::symlink_metadata(dir) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err(String::from("Internal vault directory must be a regular directory"));
            }
            let canonical = fs::canonicalize(dir)
                .map_err(|e| format!("Failed to resolve internal directory: {e}"))?;
            if !canonical.starts_with(vault_root) {
                return Err(String::from("Internal directory escapes vault boundary"));
            }
            Ok(Some(canonical))
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("Failed to inspect internal directory: {err}")),
    }
}

fn read_snippet_file(vault_root: &Path, path: &Path) -> Result<String, String> {
    let canonical =
        fs::canonicalize(path).map_err(|e| format!("Failed to resolve snippet: {e}"))?;
    if !canonical.starts_with(vault_root) {
        return Err(String::from("Snippet escapes vault boundary"));
    }
    read_bounded_utf8(path, MAX_SNIPPET_BYTES)
}

/// Read `.scription/snippets/*.css`. Missing directories yield an empty list; a single
/// unreadable snippet is reported through its `error` field instead of failing the list.
pub fn read_vault_css_snippets(vault_root: &Path) -> Result<Vec<CssSnippet>, String> {
    let Some(meta_dir) = inspect_internal_dir(vault_root, &vault_root.join(VAULT_META_DIR))? else {
        return Ok(Vec::new());
    };
    let Some(snippets_dir) =
        inspect_internal_dir(vault_root, &meta_dir.join(VAULT_SNIPPETS_DIR))?
    else {
        return Ok(Vec::new());
    };

    let entries = fs::read_dir(&snippets_dir)
        .map_err(|e| format!("Failed to read snippets directory: {e}"))?;

    let mut names: Vec<String> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            // `DirEntry::file_type` does not follow symlinks, so links are never `is_file()`.
            let file_type = entry.file_type().ok()?;
            if !file_type.is_file() {
                return None;
            }
            let name = entry.file_name().into_string().ok()?;
            is_valid_snippet_file_name(&name).then_some(name)
        })
        .collect();
    names.sort();
    names.truncate(MAX_SNIPPET_COUNT);

    let snippets = names
        .into_iter()
        .map(|name| {
            let path = snippets_dir.join(&name);
            match read_snippet_file(vault_root, &path) {
                Ok(content) => CssSnippet { name, content, error: None },
                Err(err) => CssSnippet { name, content: String::new(), error: Some(err) },
            }
        })
        .collect();

    Ok(snippets)
}

fn ensure_not_symlink(path: &Path) -> Result<fs::Metadata, String> {
    let meta = fs::symlink_metadata(path)
        .map_err(|e| format!("Failed to inspect path metadata: {e}"))?;
    if meta.file_type().is_symlink() {
        return Err(String::from("Symbolic links are not allowed inside the vault"));
    }
    Ok(meta)
}

/// Resolve an existing file or folder inside `vault_root`.
/// Verifies every path segment is free of symlinks, canonicalizes, and checks `starts_with(vault_root)`.
pub fn resolve_existing_path(vault_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let segments = parse_safe_relative_components(rel_path)?;
    let mut current = vault_root.to_path_buf();

    for segment in &segments {
        current.push(segment);
        ensure_not_symlink(&current)?;
    }

    let canonical = fs::canonicalize(&current)
        .map_err(|e| format!("Failed to resolve path: {e}"))?;
    if !canonical.starts_with(vault_root) || canonical == vault_root {
        return Err(String::from("Path escapes vault boundary"));
    }

    Ok(canonical)
}

/// Resolve a non-existing target path inside `vault_root` for creation or rename destination.
/// Canonicalizes the nearest existing ancestor, ensures no symlinks along the existing prefix,
/// verifies `starts_with(vault_root)`, and ensures the target does not already exist.
pub fn resolve_new_path(vault_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let segments = parse_safe_relative_components(rel_path)?;

    let mut existing_prefix = vault_root.to_path_buf();
    let mut split_idx = 0;

    for (idx, segment) in segments.iter().enumerate() {
        let candidate = existing_prefix.join(segment);
        match fs::symlink_metadata(&candidate) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err(String::from("Symbolic links are not allowed inside the vault"));
                }
                existing_prefix = candidate;
                split_idx = idx + 1;
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                break;
            }
            Err(err) => {
                return Err(format!("Failed to inspect target path: {err}"));
            }
        }
    }

    if split_idx == segments.len() {
        return Err(String::from("Target already exists"));
    }

    let canonical_ancestor = fs::canonicalize(&existing_prefix)
        .map_err(|e| format!("Failed to resolve ancestor directory: {e}"))?;
    if !canonical_ancestor.starts_with(vault_root) {
        return Err(String::from("Target escapes vault boundary"));
    }

    let mut target = canonical_ancestor;
    for segment in &segments[split_idx..] {
        target.push(segment);
    }

    if !target.starts_with(vault_root) || target == vault_root {
        return Err(String::from("Target escapes vault boundary"));
    }

    Ok(target)
}

/// Resolve `.scription/<filename>` safely inside `vault_root`.
pub fn resolve_vault_meta_file(vault_root: &Path, filename: &str) -> Result<PathBuf, String> {
    if filename.is_empty()
        || filename == "."
        || filename == ".."
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains('\0')
    {
        return Err(String::from("Invalid metadata filename"));
    }

    let meta_dir = vault_root.join(VAULT_META_DIR);
    inspect_internal_dir(vault_root, &meta_dir)?;

    let target = meta_dir.join(filename);
    match fs::symlink_metadata(&target) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_file() {
                return Err(String::from("Invalid vault settings file"));
            }
            let canonical_file = fs::canonicalize(&target)
                .map_err(|e| format!("Failed to resolve vault settings file: {e}"))?;
            if !canonical_file.starts_with(vault_root) {
                return Err(String::from("Vault settings file escapes vault boundary"));
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => return Err(format!("Failed to inspect vault settings file: {err}")),
    }

    Ok(target)
}

/// Remove Windows extended-length verbatim prefixes (`\\?\` / `\\?\UNC\`)
/// from canonicalized paths when presenting paths to the user or external OS tools.
pub fn strip_windows_verbatim_prefix(raw: &str) -> String {
    if let Some(unc_rest) = raw.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{unc_rest}");
    }
    if let Some(rest) = raw.strip_prefix(r"\\?\") {
        return rest.to_owned();
    }
    raw.to_owned()
}

pub fn metadata_modified_ms(meta: &fs::Metadata) -> Option<u64> {
    meta.modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .and_then(|dur| u64::try_from(dur.as_millis()).ok())
}

pub fn file_modified_ms(path: &Path) -> Option<u64> {
    fs::symlink_metadata(path)
        .ok()
        .and_then(|meta| metadata_modified_ms(&meta))
}

/// Pure-Rust FIPS 180-4 SHA-256 digest returned as lowercase 64-char hex.
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity((data.len() + 9).div_ceil(64) * 64);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in padded.as_chunks::<64>().0 {
        let mut w = [0u32; 64];
        for (i, &word) in chunk.as_chunks::<4>().0.iter().enumerate() {
            w[i] = u32::from_be_bytes(word);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = String::with_capacity(64);
    for word in h {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{word:08x}");
    }
    out
}

/// Read a regular non-symlink file as raw bytes up to `max_bytes`.
pub fn read_bounded_bytes(path: &Path, max_bytes: u64) -> Result<Vec<u8>, String> {
    let meta = ensure_not_symlink(path)?;
    if !meta.is_file() {
        return Err(String::from("Target is not a regular file"));
    }
    if meta.len() > max_bytes {
        return Err(format!("File exceeds maximum allowed size ({max_bytes} bytes)"));
    }

    let file = fs::File::open(path).map_err(|e| format!("Failed to open file: {e}"))?;
    let mut buf = Vec::with_capacity(meta.len().min(max_bytes) as usize);
    file.take(max_bytes + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("Failed to read file: {e}"))?;

    if buf.len() as u64 > max_bytes {
        return Err(format!("File exceeds maximum allowed size ({max_bytes} bytes)"));
    }

    Ok(buf)
}

/// Read a regular non-symlink UTF-8 file up to `max_bytes`.
pub fn read_bounded_utf8(path: &Path, max_bytes: u64) -> Result<String, String> {
    let buf = read_bounded_bytes(path, max_bytes)?;
    String::from_utf8(buf).map_err(|_| String::from("File is not valid UTF-8"))
}

/// Atomically write `contents` to `target_path` by creating a unique temporary file
/// in the same directory with `create_new(true)`, syncing it, and renaming over `target_path`.
pub fn atomic_write_file(target_path: &Path, contents: &[u8]) -> Result<(), String> {
    let parent = target_path
        .parent()
        .ok_or_else(|| String::from("Target has no parent directory"))?;

    let parent_meta = ensure_not_symlink(parent)?;
    if !parent_meta.is_dir() {
        return Err(String::from("Target parent is not a directory"));
    }

    if let Ok(existing_meta) = fs::symlink_metadata(target_path) {
        if existing_meta.file_type().is_symlink() {
            return Err(String::from("Cannot overwrite a symbolic link"));
        }
        if !existing_meta.is_file() {
            return Err(String::from("Target exists and is not a regular file"));
        }
    }

    let pid = std::process::id();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);

    let mut tmp_path_opt: Option<PathBuf> = None;
    let mut tmp_file_opt: Option<fs::File> = None;

    for _ in 0..16 {
        let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let tmp_name = format!(".scription-tmp-{pid}-{nanos}-{seq}");
        let candidate = parent.join(tmp_name);
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(file) => {
                tmp_path_opt = Some(candidate);
                tmp_file_opt = Some(file);
                break;
            }
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(format!("Failed to create temporary file: {err}")),
        }
    }

    let tmp_path = tmp_path_opt.ok_or_else(|| String::from("Failed to allocate temporary file"))?;
    let mut tmp_file = tmp_file_opt.ok_or_else(|| String::from("Failed to open temporary file"))?;

    let write_result = (|| -> Result<(), String> {
        tmp_file
            .write_all(contents)
            .map_err(|e| format!("Failed to write temporary file: {e}"))?;
        tmp_file
            .sync_all()
            .map_err(|e| format!("Failed to sync temporary file: {e}"))?;
        drop(tmp_file);
        fs::rename(&tmp_path, target_path)
            .map_err(|e| format!("Failed to commit file rename: {e}"))?;
        Ok(())
    })();

    if write_result.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }

    write_result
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
        let dir = std::env::temp_dir().join(format!("scription-test-{label}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::canonicalize(dir).unwrap()
    }

    #[test]
    fn rejects_traversal_and_absolute_paths() {
        let root = make_temp_dir("traversal");
        assert!(parse_safe_relative_components("").is_err());
        assert!(parse_safe_relative_components(".").is_err());
        assert!(parse_safe_relative_components("..").is_err());
        assert!(parse_safe_relative_components("../outside.md").is_err());
        assert!(parse_safe_relative_components("folder/../../outside.md").is_err());
        assert!(parse_safe_relative_components("/etc/passwd").is_err());
        assert!(parse_safe_relative_components("folder\\note.md").is_err());
        assert!(parse_safe_relative_components(".scription/settings.json").is_err());
        assert!(parse_safe_relative_components(".SCRIPTION/settings.json").is_err());
        assert!(parse_safe_relative_components("CON.md").is_err());
        assert!(parse_safe_relative_components("notes/nul").is_err());
        assert!(parse_safe_relative_components("notes/com1.txt").is_err());
        assert!(parse_safe_relative_components("notes/trailing.").is_err());
        assert!(parse_safe_relative_components("notes/trailing ").is_err());
        assert!(parse_safe_relative_components("notes/console.md").is_ok());
        assert!(parse_safe_relative_components("notes/com10.md").is_ok());
        assert!(parse_safe_relative_components(".gitignore").is_ok());
        assert!(resolve_existing_path(&root, "../outside.md").is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn scription_access_reports_restricted_error() {
        assert_eq!(
            parse_safe_relative_components(".scription").unwrap_err(),
            "Access to internal .scription directory is restricted"
        );
        assert_eq!(
            parse_safe_relative_components(".Scription/theme.json").unwrap_err(),
            "Access to internal .scription directory is restricted"
        );
        assert!(parse_safe_relative_components("notes/.scription").is_ok());
    }

    #[test]
    fn snippet_file_name_validation() {
        assert!(is_valid_snippet_file_name("theme.css"));
        assert!(is_valid_snippet_file_name("Wide Editor.CSS"));
        assert!(!is_valid_snippet_file_name(".hidden.css"));
        assert!(!is_valid_snippet_file_name("notes.txt"));
        assert!(!is_valid_snippet_file_name("../evil.css"));
        assert!(!is_valid_snippet_file_name("dir\\evil.css"));
        assert!(!is_valid_snippet_file_name("bad\nname.css"));
        assert!(!is_valid_snippet_file_name(""));
    }

    #[test]
    fn snippets_missing_directories_return_empty_list() {
        let root = make_temp_dir("snippets-missing");
        assert!(read_vault_css_snippets(&root).unwrap().is_empty());
        fs::create_dir_all(root.join(VAULT_META_DIR)).unwrap();
        assert!(read_vault_css_snippets(&root).unwrap().is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn snippets_are_filtered_sorted_and_errors_are_isolated() {
        let root = make_temp_dir("snippets-read");
        let dir = root.join(VAULT_META_DIR).join(VAULT_SNIPPETS_DIR);
        fs::create_dir_all(dir.join("nested.css")).unwrap();
        fs::write(dir.join("b.css"), "body { color: red; }").unwrap();
        fs::write(dir.join("a.css"), ".x {}").unwrap();
        fs::write(dir.join(".hidden.css"), "hidden").unwrap();
        fs::write(dir.join("readme.md"), "not css").unwrap();
        fs::write(dir.join("big.css"), vec![b'a'; (MAX_SNIPPET_BYTES + 1) as usize]).unwrap();
        fs::write(dir.join("broken.css"), [0xff, 0xfe]).unwrap();

        let snippets = read_vault_css_snippets(&root).unwrap();
        let names: Vec<&str> = snippets.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, vec!["a.css", "b.css", "big.css", "broken.css"]);

        assert_eq!(snippets[0].content, ".x {}");
        assert!(snippets[0].error.is_none());
        assert!(snippets[2].error.as_deref().unwrap().contains("maximum allowed size"));
        assert!(snippets[2].content.is_empty());
        assert!(snippets[3].error.as_deref().unwrap().contains("UTF-8"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn snippets_respect_count_limit() {
        let root = make_temp_dir("snippets-count");
        let dir = root.join(VAULT_META_DIR).join(VAULT_SNIPPETS_DIR);
        fs::create_dir_all(&dir).unwrap();
        for i in 0..(MAX_SNIPPET_COUNT + 5) {
            fs::write(dir.join(format!("s{i:03}.css")), "").unwrap();
        }
        let snippets = read_vault_css_snippets(&root).unwrap();
        assert_eq!(snippets.len(), MAX_SNIPPET_COUNT);
        assert_eq!(snippets[0].name, "s000.css");
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn snippets_reject_symlinked_files_and_directories() {
        use std::os::unix::fs::symlink;

        let root = make_temp_dir("snippets-symlink");
        let outside = make_temp_dir("snippets-outside");
        fs::write(outside.join("leak.css"), "secret").unwrap();

        let meta = root.join(VAULT_META_DIR);
        let dir = meta.join(VAULT_SNIPPETS_DIR);
        fs::create_dir_all(&dir).unwrap();
        symlink(outside.join("leak.css"), dir.join("leak.css")).unwrap();
        fs::write(dir.join("ok.css"), "ok").unwrap();

        let snippets = read_vault_css_snippets(&root).unwrap();
        assert_eq!(snippets.len(), 1);
        assert_eq!(snippets[0].name, "ok.css");

        fs::remove_dir_all(&dir).unwrap();
        symlink(&outside, &dir).unwrap();
        assert!(read_vault_css_snippets(&root).is_err());

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn resolves_new_and_existing_paths_within_vault() {
        let root = make_temp_dir("resolve");
        let sub = root.join("notes");
        fs::create_dir_all(&sub).unwrap();

        let new_file = resolve_new_path(&root, "notes/hello.md").unwrap();
        assert_eq!(new_file, sub.join("hello.md"));

        atomic_write_file(&new_file, b"# Hello").unwrap();
        let existing = resolve_existing_path(&root, "notes/hello.md").unwrap();
        assert_eq!(existing, new_file);

        // Creating or resolving new path over an existing file must fail
        assert!(resolve_new_path(&root, "notes/hello.md").is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinks_pointing_outside_or_inside() {
        use std::os::unix::fs::symlink;

        let root = make_temp_dir("symlink-vault");
        let outside = make_temp_dir("symlink-outside");
        let secret = outside.join("secret.md");
        fs::write(&secret, "top secret").unwrap();

        let link_file = root.join("leak.md");
        symlink(&secret, &link_file).unwrap();
        assert!(resolve_existing_path(&root, "leak.md").is_err());
        assert!(read_bounded_utf8(&link_file, MAX_NOTE_BYTES).is_err());

        let link_dir = root.join("escape_dir");
        symlink(&outside, &link_dir).unwrap();
        assert!(resolve_existing_path(&root, "escape_dir/secret.md").is_err());
        assert!(resolve_new_path(&root, "escape_dir/new.md").is_err());

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn enforces_size_limit_and_utf8_on_read() {
        let root = make_temp_dir("read-limits");
        let big = root.join("big.md");
        fs::write(&big, vec![b'a'; 128]).unwrap();
        assert!(read_bounded_utf8(&big, 64).is_err());
        assert_eq!(read_bounded_utf8(&big, 128).unwrap().len(), 128);

        let bad_utf8 = root.join("bad.md");
        fs::write(&bad_utf8, [0xff, 0xfe, 0xfd]).unwrap();
        assert!(read_bounded_utf8(&bad_utf8, 128).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn atomic_write_overwrites_cleanly_without_temp_leftovers() {
        let root = make_temp_dir("atomic");
        let note = root.join("note.md");

        atomic_write_file(&note, b"v1").unwrap();
        assert_eq!(fs::read_to_string(&note).unwrap(), "v1");

        atomic_write_file(&note, b"v2-updated").unwrap();
        assert_eq!(fs::read_to_string(&note).unwrap(), "v2-updated");

        let entries: Vec<_> = fs::read_dir(&root)
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        assert_eq!(entries.len(), 1);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sha256_hex_matches_known_vectors() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn strip_windows_verbatim_prefix_normalizes_drive_and_unc_paths() {
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\C:\vault\note.md"),
            r"C:\vault\note.md"
        );
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\UNC\server\share\vault\note.md"),
            r"\\server\share\vault\note.md"
        );
        assert_eq!(
            strip_windows_verbatim_prefix("/vault/note.md"),
            "/vault/note.md"
        );
    }
}
