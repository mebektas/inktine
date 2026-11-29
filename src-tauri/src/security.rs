use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub const VAULT_META_DIR: &str = ".vaultn";
pub const MAX_NOTE_BYTES: u64 = 10 * 1024 * 1024;
pub const MAX_SETTINGS_BYTES: u64 = 64 * 1024;
pub const MAX_TREE_DEPTH: usize = 32;

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Validate and split a user-facing relative path into safe path segments.
/// Rejects absolute paths, traversal (`..`), current-dir (`.`), backslashes,
/// NUL/control characters, and direct access to `.vaultn`.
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
                    || segment.chars().any(|c| c.is_control())
                {
                    return Err(String::from("Invalid path segment"));
                }
                segments.push(segment.to_owned());
            }
            Component::Prefix(_) | Component::RootDir | Component::ParentDir | Component::CurDir => {
                return Err(String::from("Invalid path traversal or root component"));
            }
        }
    }

    if segments[0].eq_ignore_ascii_case(VAULT_META_DIR) {
        return Err(String::from("Path cannot refer to the vault root"));
    }

    if segments[0] == VAULT_META_DIR {
        return Err(String::from("Access to internal .vaultn directory is restricted"));
    }

    Ok(segments)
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

/// Resolve `.vaultn/<filename>` safely inside `vault_root`.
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
    match fs::symlink_metadata(&meta_dir) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err(String::from("Invalid .vaultn directory"));
            }
            let canonical_dir = fs::canonicalize(&meta_dir)
                .map_err(|e| format!("Failed to resolve .vaultn directory: {e}"))?;
            if !canonical_dir.starts_with(vault_root) {
                return Err(String::from(".vaultn directory escapes vault boundary"));
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => return Err(format!("Failed to inspect .vaultn directory: {err}")),
    }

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

/// Read a regular non-symlink UTF-8 file up to `max_bytes`.
pub fn read_bounded_utf8(path: &Path, max_bytes: u64) -> Result<String, String> {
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
        let tmp_name = format!(".vaultn-tmp-{pid}-{nanos}-{seq}");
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
        let dir = std::env::temp_dir().join(format!("vaultn-test-{label}-{nanos}"));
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
        assert!(parse_safe_relative_components(".vaultn/settings.json").is_err());
        assert!(parse_safe_relative_components(".VAULTN/settings.json").is_err());
        assert!(resolve_existing_path(&root, "../outside.md").is_err());
        let _ = fs::remove_dir_all(&root);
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
}
