use crate::security::strip_windows_verbatim_prefix;
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const MAX_REMOTE_URL_CHARS: usize = 1024;
const MAX_BRANCH_CHARS: usize = 128;
const LOCAL_GIT_TIMEOUT: Duration = Duration::from_secs(30);
const NETWORK_GIT_TIMEOUT: Duration = Duration::from_secs(90);

#[cfg(target_os = "windows")]
fn configure_hidden_windows_command(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(target_os = "windows"))]
fn configure_hidden_windows_command(_cmd: &mut Command) {}

pub fn check_git_available() -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.arg("--version").stdin(Stdio::null());
    configure_hidden_windows_command(&mut cmd);
    let out = cmd.output().map_err(|_| {
        String::from("Git is not installed or not found on PATH. Install Git to use Inksync.")
    })?;
    if !out.status.success() {
        return Err(String::from("Git binary returned an error during version check"));
    }
    let version = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    if version.is_empty() {
        Ok(String::from("git"))
    } else {
        Ok(version)
    }
}

/// Strictly validate remote Git URLs.
/// Allows only `https://`, `ssh://`, and SCP-style `user@host:path` endpoints.
/// Blocks `file://`, `ext::`, local paths, option injection (`-`), and embedded credentials.
pub fn validate_remote_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(String::from("Remote Git repository URL cannot be empty"));
    }
    if trimmed.chars().count() > MAX_REMOTE_URL_CHARS {
        return Err(String::from("Remote Git repository URL is too long"));
    }
    if trimmed.starts_with('-')
        || trimmed
            .chars()
            .any(|ch| ch.is_control() || ch.is_whitespace() || matches!(ch, '"' | '\'' | '`'))
    {
        return Err(String::from("Remote Git repository URL contains invalid characters"));
    }

    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("ext::") || lower.starts_with("file://") || lower.starts_with("fd::") {
        return Err(String::from(
            "Only https://, ssh://, or git@host:repo URLs are allowed",
        ));
    }

    if let Some(rest) = lower.strip_prefix("https://") {
        if rest.is_empty() || rest.starts_with('/') {
            return Err(String::from("Invalid https:// repository URL"));
        }
        let authority = rest.split('/').next().unwrap_or("");
        if authority.contains('@') {
            return Err(String::from(
                "Do not embed tokens or passwords inside the HTTPS URL; use the Personal Access Token field instead",
            ));
        }
        return Ok(trimmed.to_owned());
    }

    if let Some(rest) = lower.strip_prefix("ssh://") {
        if rest.is_empty() || rest.starts_with('/') {
            return Err(String::from("Invalid ssh:// repository URL"));
        }
        return Ok(trimmed.to_owned());
    }

    // SCP-style SSH URL: `git@github.com:owner/repo.git`
    if let Some((user_host, repo_path)) = trimmed.split_once(':')
        && !user_host.contains('/')
        && !repo_path.is_empty()
        && let Some((user, host)) = user_host.split_once('@')
        && !user.is_empty()
        && !host.is_empty()
        && user
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-'))
    {
        return Ok(trimmed.to_owned());
    }

    Err(String::from(
        "Unsupported Git URL. Use https://..., ssh://..., or git@host:owner/repo.git",
    ))
}

pub fn validate_branch_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(String::from("Branch name cannot be empty"));
    }
    if trimmed.chars().count() > MAX_BRANCH_CHARS {
        return Err(String::from("Branch name is too long"));
    }
    if trimmed.starts_with('-')
        || trimmed.starts_with('/')
        || trimmed.ends_with('/')
        || trimmed.ends_with('.')
        || trimmed.ends_with(".lock")
        || trimmed.contains("..")
        || trimmed.contains("//")
        || trimmed.contains("@{")
        || trimmed.chars().any(|ch| {
            ch.is_control()
                || ch.is_whitespace()
                || matches!(ch, '~' | '^' | ':' | '?' | '*' | '[' | '\\')
        })
    {
        return Err(String::from("Invalid Git branch name"));
    }
    Ok(trimmed.to_owned())
}

fn redact_secrets(raw: &str, token: Option<&str>) -> String {
    let mut cleaned = raw.trim().to_owned();
    if let Some(secret) = token
        && !secret.is_empty()
    {
        cleaned = cleaned.replace(secret, "[REDACTED]");
        let basic = BASE64_STD.encode(format!("x-access-token:{secret}"));
        cleaned = cleaned.replace(&basic, "[REDACTED]");
    }
    cleaned
}

fn ensure_empty_hooks_dir(repo_dir: &Path) -> Result<PathBuf, String> {
    let hooks_dir = repo_dir.join(".inksync-no-hooks");
    if !hooks_dir.exists() {
        fs::create_dir_all(&hooks_dir)
            .map_err(|e| format!("Failed to prepare isolated git hooks directory: {e}"))?;
    }
    Ok(hooks_dir)
}

#[derive(Debug, Clone)]
pub struct GitOutput {
    pub stdout: String,
    pub stderr: String,
    pub success: bool,
}

fn git_timeout_for_args(args: &[&str]) -> Duration {
    match args.first().copied() {
        Some("fetch" | "push" | "ls-remote" | "clone") => NETWORK_GIT_TIMEOUT,
        _ => LOCAL_GIT_TIMEOUT,
    }
}

pub fn run_git_raw(
    repo_dir: &Path,
    args: &[&str],
    https_token: Option<&str>,
    allow_local_file_protocol: bool,
) -> Result<GitOutput, String> {
    let hooks_dir = ensure_empty_hooks_dir(repo_dir)?;
    let clean_repo_dir = PathBuf::from(strip_windows_verbatim_prefix(&repo_dir.to_string_lossy()));
    let clean_hooks_dir = strip_windows_verbatim_prefix(&hooks_dir.to_string_lossy());
    let hooks_arg = format!("core.hooksPath={clean_hooks_dir}");
    let file_protocol_arg = if allow_local_file_protocol {
        "protocol.file.allow=always"
    } else {
        "protocol.file.allow=never"
    };

    let mut cmd = Command::new("git");
    cmd.current_dir(&clean_repo_dir)
        .args([
            "-c",
            &hooks_arg,
            "-c",
            "protocol.ext.allow=never",
            "-c",
            file_protocol_arg,
            "-c",
            "credential.interactive=never",
        ])
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never");

    // Prevent OpenSSH from hanging indefinitely waiting for interactive passphrase
    // or unknown host-key confirmation on `/dev/tty`.
    if std::env::var_os("GIT_SSH_COMMAND").is_none() {
        cmd.env(
            "GIT_SSH_COMMAND",
            "ssh -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=10 -o ServerAliveCountMax=2",
        );
    }

    // Pass HTTPS PAT via Git environment config (never in argv, never persisted in .git/config).
    if let Some(token) = https_token
        && !token.trim().is_empty()
    {
        let encoded = BASE64_STD.encode(format!("x-access-token:{}", token.trim()));
        cmd.env("GIT_CONFIG_COUNT", "1")
            .env("GIT_CONFIG_KEY_0", "http.extraheader")
            .env("GIT_CONFIG_VALUE_0", format!("AUTHORIZATION: basic {encoded}"));
    }

    configure_hidden_windows_command(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to execute git: {e}"))?;

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let stdout_reader = thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut pipe) = stdout_pipe {
            let _ = pipe.read_to_end(&mut buf);
        }
        buf
    });
    let stderr_reader = thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut pipe) = stderr_pipe {
            let _ = pipe.read_to_end(&mut buf);
        }
        buf
    });

    let timeout = git_timeout_for_args(args);
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if started.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = stdout_reader.join();
                    let _ = stderr_reader.join();
                    return Err(format!(
                        "Git command timed out after {}s. Check your network, SSH key (ssh-agent), or HTTPS token.",
                        timeout.as_secs()
                    ));
                }
                thread::sleep(Duration::from_millis(50));
            }
            Err(err) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("Failed while waiting for git process: {err}"));
            }
        }
    };

    let stdout_bytes = stdout_reader.join().unwrap_or_default();
    let stderr_bytes = stderr_reader.join().unwrap_or_default();

    Ok(GitOutput {
        stdout: redact_secrets(&String::from_utf8_lossy(&stdout_bytes), https_token),
        stderr: redact_secrets(&String::from_utf8_lossy(&stderr_bytes), https_token),
        success: status.success(),
    })
}

pub fn run_git_checked(
    repo_dir: &Path,
    args: &[&str],
    https_token: Option<&str>,
    allow_local_file_protocol: bool,
) -> Result<String, String> {
    let out = run_git_raw(repo_dir, args, https_token, allow_local_file_protocol)?;
    if out.success {
        return Ok(out.stdout);
    }
    let detail = if !out.stderr.is_empty() {
        out.stderr
    } else if !out.stdout.is_empty() {
        out.stdout
    } else {
        String::from("Git command failed without output")
    };
    Err(detail)
}

pub fn detect_repo_object_format(
    repo_dir: &Path,
    allow_local_file_protocol: bool,
) -> Option<String> {
    if !repo_dir.join(".git").exists() {
        return None;
    }
    let out = run_git_raw(
        repo_dir,
        &["rev-parse", "--show-object-format"],
        None,
        allow_local_file_protocol,
    )
    .ok()?;
    if out.success {
        let fmt = out.stdout.trim().to_ascii_lowercase();
        if fmt == "sha1" || fmt == "sha256" {
            return Some(fmt);
        }
    }
    None
}

pub fn ensure_shadow_repo(
    repo_dir: &Path,
    remote_url: &str,
    branch: &str,
    preferred_object_format: Option<&str>,
    allow_local_file_protocol: bool,
) -> Result<(), String> {
    if !repo_dir.exists() {
        fs::create_dir_all(repo_dir)
            .map_err(|e| format!("Failed to create Inksync shadow repository directory: {e}"))?;
    }

    if let Some(target_fmt) = preferred_object_format
        && repo_dir.join(".git").exists()
        && let Some(current_fmt) = detect_repo_object_format(repo_dir, allow_local_file_protocol)
        && !current_fmt.eq_ignore_ascii_case(target_fmt)
    {
        fs::remove_dir_all(repo_dir)
            .map_err(|e| format!("Failed to reset shadow repository for {target_fmt}: {e}"))?;
        fs::create_dir_all(repo_dir)
            .map_err(|e| format!("Failed to recreate shadow repository directory: {e}"))?;
    }

    if !repo_dir.join(".git").exists() {
        let init_fmt = preferred_object_format.unwrap_or("sha1");
        let fmt_arg = format!("--object-format={init_fmt}");
        let init_with_fmt = run_git_raw(
            repo_dir,
            &["init", &fmt_arg, "-b", branch],
            None,
            allow_local_file_protocol,
        )?;
        if !init_with_fmt.success {
            let init_try = run_git_raw(
                repo_dir,
                &["init", "-b", branch],
                None,
                allow_local_file_protocol,
            )?;
            if !init_try.success {
                run_git_checked(repo_dir, &["init"], None, allow_local_file_protocol)?;
                let head_ref = format!("refs/heads/{branch}");
                let _ = run_git_raw(
                    repo_dir,
                    &["symbolic-ref", "HEAD", &head_ref],
                    None,
                    allow_local_file_protocol,
                );
            }
        }
    }

    // Set neutral commit identity inside the shadow repo so commits never fail on fresh machines
    // and never leak personal emails into encrypted Git commit metadata.
    run_git_checked(
        repo_dir,
        &["config", "user.name", "inksync"],
        None,
        allow_local_file_protocol,
    )?;
    run_git_checked(
        repo_dir,
        &["config", "user.email", "inksync@local.invalid"],
        None,
        allow_local_file_protocol,
    )?;
    // Avoid CRLF rewriting of binary `.enc` blobs on Windows.
    run_git_checked(
        repo_dir,
        &["config", "core.autocrlf", "false"],
        None,
        allow_local_file_protocol,
    )?;

    let existing = run_git_raw(
        repo_dir,
        &["remote", "get-url", "origin"],
        None,
        allow_local_file_protocol,
    )?;
    if existing.success {
        if existing.stdout.trim() != remote_url {
            run_git_checked(
                repo_dir,
                &["remote", "set-url", "origin", "--", remote_url],
                None,
                allow_local_file_protocol,
            )?;
        }
    } else {
        run_git_checked(
            repo_dir,
            &["remote", "add", "origin", "--", remote_url],
            None,
            allow_local_file_protocol,
        )?;
    }

    // Keep the isolated hooks placeholder out of git status.
    let exclude_path = repo_dir.join(".git").join("info").join("exclude");
    if let Some(parent) = exclude_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let existing_exclude = fs::read_to_string(&exclude_path).unwrap_or_default();
    if !existing_exclude
        .lines()
        .any(|line| line.trim() == ".inksync-no-hooks/")
    {
        let mut next = existing_exclude;
        if !next.is_empty() && !next.ends_with('\n') {
            next.push('\n');
        }
        next.push_str(".inksync-no-hooks/\n");
        let _ = fs::write(&exclude_path, next);
    }

    Ok(())
}

/// Fetch `origin/<branch>`. Returns `Ok(Some(commit_sha))` when the remote branch exists,
/// or `Ok(None)` when the remote repository is empty / branch does not exist yet.
pub fn fetch_remote_branch(
    repo_dir: &Path,
    branch: &str,
    https_token: Option<&str>,
    allow_local_file_protocol: bool,
) -> Result<Option<String>, String> {
    let ref_pattern = format!("refs/heads/{branch}");
    let ls = run_git_checked(
        repo_dir,
        &["ls-remote", "--heads", "origin", &ref_pattern],
        https_token,
        allow_local_file_protocol,
    )?;

    if ls.trim().is_empty() {
        return Ok(None);
    }

    let refspec = format!("+refs/heads/{branch}:refs/remotes/origin/{branch}");
    run_git_checked(
        repo_dir,
        &["fetch", "--depth=1", "origin", &refspec],
        https_token,
        allow_local_file_protocol,
    )?;

    let remote_ref = format!("refs/remotes/origin/{branch}");
    let sha = run_git_checked(
        repo_dir,
        &["rev-parse", &remote_ref],
        https_token,
        allow_local_file_protocol,
    )?;
    Ok(Some(sha.trim().to_owned()))
}

pub fn checkout_remote_tip(
    repo_dir: &Path,
    branch: &str,
    allow_local_file_protocol: bool,
) -> Result<(), String> {
    let remote_ref = format!("refs/remotes/origin/{branch}");
    run_git_checked(
        repo_dir,
        &["checkout", "-B", branch, &remote_ref],
        None,
        allow_local_file_protocol,
    )?;
    // Clean any untracked leftovers inside shadow working tree (except .inksync-no-hooks).
    let _ = run_git_raw(
        repo_dir,
        &["clean", "-fd"],
        None,
        allow_local_file_protocol,
    );
    Ok(())
}

pub fn commit_all_and_push(
    repo_dir: &Path,
    branch: &str,
    commit_message: &str,
    https_token: Option<&str>,
    allow_local_file_protocol: bool,
) -> Result<(String, bool), String> {
    run_git_checked(repo_dir, &["add", "-A"], None, allow_local_file_protocol)?;

    let status = run_git_checked(
        repo_dir,
        &["status", "--porcelain"],
        None,
        allow_local_file_protocol,
    )?;

    let mut pushed = false;
    if !status.trim().is_empty() {
        run_git_checked(
            repo_dir,
            &["commit", "-m", commit_message],
            None,
            allow_local_file_protocol,
        )?;
        let refspec = format!("HEAD:refs/heads/{branch}");
        run_git_checked(
            repo_dir,
            &["push", "origin", &refspec],
            https_token,
            allow_local_file_protocol,
        )?;
        pushed = true;
    }

    let head = run_git_checked(
        repo_dir,
        &["rev-parse", "HEAD"],
        None,
        allow_local_file_protocol,
    )?;
    Ok((head.trim().to_owned(), pushed))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remote_url_validator_enforces_safe_protocols() {
        assert!(validate_remote_url("https://github.com/org/vault-sync.git").is_ok());
        assert!(validate_remote_url("ssh://git@example.com/org/vault.git").is_ok());
        assert!(validate_remote_url("git@github.com:org/vault-sync.git").is_ok());

        assert!(validate_remote_url("").is_err());
        assert!(validate_remote_url("file:///tmp/repo").is_err());
        assert!(validate_remote_url("ext::sh -c whoami").is_err());
        assert!(validate_remote_url("--upload-pack=evil").is_err());
        assert!(validate_remote_url("https://token@github.com/org/repo.git").is_err());
        assert!(validate_remote_url("http://github.com/org/repo.git").is_err());
    }

    #[test]
    fn branch_validator_rejects_unsafe_refs() {
        assert!(validate_branch_name("main").is_ok());
        assert!(validate_branch_name("sync/vault-1").is_ok());

        assert!(validate_branch_name("").is_err());
        assert!(validate_branch_name("-evil").is_err());
        assert!(validate_branch_name("a..b").is_err());
        assert!(validate_branch_name("bad name").is_err());
        assert!(validate_branch_name("main.lock").is_err());
    }
}
