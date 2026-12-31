use std::collections::HashMap;
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;
use zeroize::Zeroizing;

const KEYRING_SERVICE: &str = "com.inktine.app.inksync";
const KEYRING_OP_TIMEOUT: Duration = Duration::from_secs(4);

fn build_platform_store() -> Result<Arc<keyring_core::CredentialStore>, String> {
    #[cfg(target_os = "linux")]
    {
        let config = HashMap::from([("connect-timeout", "3")]);
        let store: Arc<keyring_core::CredentialStore> =
            dbus_secret_service_keyring_store::Store::new_with_configuration(&config)
                .map_err(|e| format!("OS keyring unavailable: {e}"))?;
        Ok(store)
    }
    #[cfg(target_os = "macos")]
    {
        let store: Arc<keyring_core::CredentialStore> =
            apple_native_keyring_store::keychain::Store::new()
                .map_err(|e| format!("OS keyring unavailable: {e}"))?;
        Ok(store)
    }
    #[cfg(target_os = "windows")]
    {
        let store: Arc<keyring_core::CredentialStore> =
            windows_native_keyring_store::Store::new()
                .map_err(|e| format!("OS keyring unavailable: {e}"))?;
        Ok(store)
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        Err(String::from("OS keyring is not supported on this platform"))
    }
}

fn open_entry(account: &str) -> Result<keyring_core::Entry, String> {
    if keyring_core::get_default_store().is_none() {
        let store = build_platform_store()?;
        keyring_core::set_default_store(store);
    }
    keyring_core::Entry::new(KEYRING_SERVICE, account)
        .map_err(|e| format!("OS keyring unavailable: {e}"))
}

fn run_with_timeout<T: Send + 'static>(
    op: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = tx.send(op());
    });
    match rx.recv_timeout(KEYRING_OP_TIMEOUT) {
        Ok(result) => result,
        Err(mpsc::RecvTimeoutError::Timeout) => {
            Err(String::from("OS keyring timed out (keyring may be locked)"))
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            Err(String::from("OS keyring worker terminated unexpectedly"))
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SecretKind {
    Passphrase,
    HttpsToken,
}

impl SecretKind {
    fn account_key(self, vault_key: &str) -> String {
        match self {
            Self::Passphrase => format!("passphrase:{vault_key}"),
            Self::HttpsToken => format!("token:{vault_key}"),
        }
    }
}

/// In-memory session secret cache (zeroized on drop/clear) used both to avoid
/// repeated OS keyring prompts and as a session-only fallback when a Linux
/// desktop has no Secret Service daemon running.
#[derive(Default)]
pub struct InksyncSecretCache {
    secrets: Mutex<HashMap<String, Zeroizing<String>>>,
}

impl InksyncSecretCache {
    pub fn get(&self, vault_key: &str, kind: SecretKind) -> Option<Zeroizing<String>> {
        let key = kind.account_key(vault_key);
        let guard = self.secrets.lock().ok()?;
        guard.get(&key).cloned()
    }

    pub fn set(&self, vault_key: &str, kind: SecretKind, value: String) {
        let key = kind.account_key(vault_key);
        if let Ok(mut guard) = self.secrets.lock() {
            guard.insert(key, Zeroizing::new(value));
        }
    }

    pub fn remove(&self, vault_key: &str, kind: SecretKind) {
        let key = kind.account_key(vault_key);
        if let Ok(mut guard) = self.secrets.lock() {
            guard.remove(&key);
        }
    }

    pub fn clear_vault(&self, vault_key: &str) {
        self.remove(vault_key, SecretKind::Passphrase);
        self.remove(vault_key, SecretKind::HttpsToken);
    }
}

pub fn store_os_secret(vault_key: &str, kind: SecretKind, value: &str) -> Result<(), String> {
    let account = kind.account_key(vault_key);
    let owned_value = Zeroizing::new(value.to_owned());
    run_with_timeout(move || {
        let entry = open_entry(&account)?;
        entry
            .set_password(owned_value.as_str())
            .map_err(|e| format!("Failed to save secret in OS keyring: {e}"))
    })
}

pub fn load_os_secret(vault_key: &str, kind: SecretKind) -> Result<Option<Zeroizing<String>>, String> {
    let account = kind.account_key(vault_key);
    run_with_timeout(move || {
        let entry = open_entry(&account)?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(Zeroizing::new(secret))),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(err) => Err(format!("Failed to read secret from OS keyring: {err}")),
        }
    })
}

pub fn delete_os_secret(vault_key: &str, kind: SecretKind) -> Result<(), String> {
    let account = kind.account_key(vault_key);
    run_with_timeout(move || {
        let entry = open_entry(&account)?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
            Err(err) => Err(format!("Failed to remove secret from OS keyring: {err}")),
        }
    })
}

pub fn resolve_secret(
    cache: &InksyncSecretCache,
    vault_key: &str,
    kind: SecretKind,
    provided: Option<&str>,
    persist_to_keyring: bool,
) -> Result<Option<Zeroizing<String>>, String> {
    if let Some(raw) = provided {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            cache.set(vault_key, kind, trimmed.to_owned());
            if persist_to_keyring {
                // Best-effort persist; if keyring fails we report it clearly to caller.
                store_os_secret(vault_key, kind, trimmed)?;
            }
            return Ok(Some(Zeroizing::new(trimmed.to_owned())));
        }
    }

    if let Some(cached) = cache.get(vault_key, kind) {
        return Ok(Some(cached));
    }

    match load_os_secret(vault_key, kind) {
        Ok(Some(secret)) => {
            cache.set(vault_key, kind, secret.as_str().to_owned());
            Ok(Some(secret))
        }
        Ok(None) => Ok(None),
        Err(_) => Ok(None),
    }
}

pub fn has_saved_secret(cache: &InksyncSecretCache, vault_key: &str, kind: SecretKind) -> bool {
    if cache.get(vault_key, kind).is_some() {
        return true;
    }
    matches!(load_os_secret(vault_key, kind), Ok(Some(_)))
}
