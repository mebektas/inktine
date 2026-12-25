use std::collections::HashMap;
use std::sync::Mutex;
use zeroize::Zeroizing;

const KEYRING_SERVICE: &str = "com.inktine.app.inksync";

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
    let entry = keyring::Entry::new(KEYRING_SERVICE, &account)
        .map_err(|e| format!("OS keyring unavailable: {e}"))?;
    entry
        .set_password(value)
        .map_err(|e| format!("Failed to save secret in OS keyring: {e}"))
}

pub fn load_os_secret(vault_key: &str, kind: SecretKind) -> Result<Option<Zeroizing<String>>, String> {
    let account = kind.account_key(vault_key);
    let entry = keyring::Entry::new(KEYRING_SERVICE, &account)
        .map_err(|e| format!("OS keyring unavailable: {e}"))?;
    match entry.get_password() {
        Ok(secret) => Ok(Some(Zeroizing::new(secret))),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(err) => Err(format!("Failed to read secret from OS keyring: {err}")),
    }
}

pub fn delete_os_secret(vault_key: &str, kind: SecretKind) -> Result<(), String> {
    let account = kind.account_key(vault_key);
    let entry = keyring::Entry::new(KEYRING_SERVICE, &account)
        .map_err(|e| format!("OS keyring unavailable: {e}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(err) => Err(format!("Failed to remove secret from OS keyring: {err}")),
    }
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
