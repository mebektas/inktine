use argon2::{Algorithm, Argon2, Params, Version};
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use chacha20poly1305::aead::rand_core::{OsRng, RngCore};
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, ZeroizeOnDrop};

pub const INKSYNC_FORMAT_VERSION: u32 = 1;
pub const INKSYNC_CIPHER_NAME: &str = "XChaCha20-Poly1305";
pub const INKSYNC_KDF_NAME: &str = "Argon2id";

const ENVELOPE_MAGIC: &[u8; 4] = b"IKS1";
const KEY_LEN: usize = 32;
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 24;
const TAG_LEN: usize = 16;
const MIN_ENVELOPE_LEN: usize = ENVELOPE_MAGIC.len() + NONCE_LEN + TAG_LEN;

/// OWASP-aligned Argon2id defaults: 64 MiB memory, 3 iterations, 1 lane.
pub const DEFAULT_ARGON2_MEMORY_KIB: u32 = 65_536;
pub const DEFAULT_ARGON2_ITERATIONS: u32 = 3;
pub const DEFAULT_ARGON2_PARALLELISM: u32 = 1;

/// Safety bounds preventing malicious remote headers from triggering OOM or CPU DoS.
const MIN_ARGON2_MEMORY_KIB: u32 = 8_192;
const MAX_ARGON2_MEMORY_KIB: u32 = 262_144;
const MIN_ARGON2_ITERATIONS: u32 = 1;
const MAX_ARGON2_ITERATIONS: u32 = 12;
const MIN_ARGON2_PARALLELISM: u32 = 1;
const MAX_ARGON2_PARALLELISM: u32 = 8;

pub const MIN_PASSPHRASE_CHARS: usize = 8;
pub const MAX_PASSPHRASE_CHARS: usize = 512;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KdfParams {
    pub algorithm: String,
    pub memory_kib: u32,
    pub iterations: u32,
    pub parallelism: u32,
    pub salt_b64: String,
}

impl KdfParams {
    pub fn generate_default() -> Self {
        let mut salt = [0u8; SALT_LEN];
        OsRng.fill_bytes(&mut salt);
        Self {
            algorithm: String::from(INKSYNC_KDF_NAME),
            memory_kib: DEFAULT_ARGON2_MEMORY_KIB,
            iterations: DEFAULT_ARGON2_ITERATIONS,
            parallelism: DEFAULT_ARGON2_PARALLELISM,
            salt_b64: BASE64_STD.encode(salt),
        }
    }

    #[cfg(test)]
    pub fn generate_fast_for_test() -> Self {
        let mut salt = [0u8; SALT_LEN];
        OsRng.fill_bytes(&mut salt);
        Self {
            algorithm: String::from(INKSYNC_KDF_NAME),
            memory_kib: MIN_ARGON2_MEMORY_KIB,
            iterations: 1,
            parallelism: 1,
            salt_b64: BASE64_STD.encode(salt),
        }
    }

    pub fn validate(&self) -> Result<Vec<u8>, String> {
        if self.algorithm != INKSYNC_KDF_NAME {
            return Err(format!("Unsupported KDF algorithm: {}", self.algorithm));
        }
        if !(MIN_ARGON2_MEMORY_KIB..=MAX_ARGON2_MEMORY_KIB).contains(&self.memory_kib) {
            return Err(format!(
                "Argon2id memory parameter out of safe range ({}..={} KiB)",
                MIN_ARGON2_MEMORY_KIB, MAX_ARGON2_MEMORY_KIB
            ));
        }
        if !(MIN_ARGON2_ITERATIONS..=MAX_ARGON2_ITERATIONS).contains(&self.iterations) {
            return Err(format!(
                "Argon2id iterations out of safe range ({}..={})",
                MIN_ARGON2_ITERATIONS, MAX_ARGON2_ITERATIONS
            ));
        }
        if !(MIN_ARGON2_PARALLELISM..=MAX_ARGON2_PARALLELISM).contains(&self.parallelism) {
            return Err(format!(
                "Argon2id parallelism out of safe range ({}..={})",
                MIN_ARGON2_PARALLELISM, MAX_ARGON2_PARALLELISM
            ));
        }
        let salt = BASE64_STD
            .decode(self.salt_b64.trim())
            .map_err(|_| String::from("Invalid base64 salt in inksync.json"))?;
        if salt.len() < SALT_LEN || salt.len() > 64 {
            return Err(String::from("Invalid salt length in inksync.json"));
        }
        Ok(salt)
    }
}

/// 256-bit symmetric master key derived from the user's passphrase via Argon2id.
/// Automatically zeroized on drop and intentionally omits Debug/Serialize.
#[derive(Zeroize, ZeroizeOnDrop)]
pub struct MasterKey([u8; KEY_LEN]);

impl MasterKey {
    pub fn as_bytes(&self) -> &[u8; KEY_LEN] {
        &self.0
    }
}

pub fn validate_passphrase(passphrase: &str) -> Result<(), String> {
    let char_count = passphrase.chars().count();
    if char_count < MIN_PASSPHRASE_CHARS {
        return Err(format!(
            "Encryption passphrase must be at least {MIN_PASSPHRASE_CHARS} characters"
        ));
    }
    if char_count > MAX_PASSPHRASE_CHARS {
        return Err(format!(
            "Encryption passphrase cannot exceed {MAX_PASSPHRASE_CHARS} characters"
        ));
    }
    Ok(())
}

pub fn derive_master_key(passphrase: &str, kdf: &KdfParams) -> Result<MasterKey, String> {
    if passphrase.is_empty() {
        return Err(String::from("Encryption passphrase is required"));
    }
    if passphrase.chars().count() > MAX_PASSPHRASE_CHARS {
        return Err(String::from("Encryption passphrase is too long"));
    }
    let salt = kdf.validate()?;
    let params = Params::new(
        kdf.memory_kib,
        kdf.iterations,
        kdf.parallelism,
        Some(KEY_LEN),
    )
    .map_err(|e| format!("Invalid Argon2id parameters: {e}"))?;

    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key_bytes = [0u8; KEY_LEN];
    argon2
        .hash_password_into(passphrase.as_bytes(), &salt, &mut key_bytes)
        .map_err(|e| format!("Failed to derive encryption key: {e}"))?;
    Ok(MasterKey(key_bytes))
}

pub fn encrypt_envelope(
    key: &MasterKey,
    aad: &[u8],
    plaintext: &[u8],
) -> Result<Vec<u8>, String> {
    let cipher = XChaCha20Poly1305::new(key.as_bytes().into());
    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = XNonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| String::from("Failed to encrypt payload"))?;

    let mut out = Vec::with_capacity(ENVELOPE_MAGIC.len() + NONCE_LEN + ciphertext.len());
    out.extend_from_slice(ENVELOPE_MAGIC);
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

pub fn decrypt_envelope(
    key: &MasterKey,
    aad: &[u8],
    envelope: &[u8],
) -> Result<Vec<u8>, String> {
    if envelope.len() < MIN_ENVELOPE_LEN {
        return Err(String::from("Encrypted payload is truncated or invalid"));
    }
    if &envelope[..ENVELOPE_MAGIC.len()] != ENVELOPE_MAGIC {
        return Err(String::from(
            "Unrecognized Inksync envelope header (unsupported format version)",
        ));
    }
    let nonce_start = ENVELOPE_MAGIC.len();
    let ciphertext_start = nonce_start + NONCE_LEN;
    let nonce = XNonce::from_slice(&envelope[nonce_start..ciphertext_start]);
    let ciphertext = &envelope[ciphertext_start..];

    let cipher = XChaCha20Poly1305::new(key.as_bytes().into());
    cipher
        .decrypt(
            nonce,
            Payload {
                msg: ciphertext,
                aad,
            },
        )
        .map_err(|_| {
            String::from(
                "Decryption failed: wrong encryption passphrase or tampered encrypted data",
            )
        })
}

pub fn generate_random_hex(byte_len: usize) -> String {
    let mut buf = vec![0u8; byte_len];
    OsRng.fill_bytes(&mut buf);
    let mut hex = String::with_capacity(byte_len * 2);
    for byte in buf {
        hex.push_str(&format!("{byte:02x}"));
    }
    hex
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypt_decrypt_roundtrip_and_nonce_uniqueness() {
        let kdf = KdfParams::generate_fast_for_test();
        let key = derive_master_key("correct horse battery staple", &kdf).unwrap();
        let aad = b"inksync:v1:blob:abc123";
        let plaintext = b"# Secret note\nLocal-first encrypted Markdown.";

        let env1 = encrypt_envelope(&key, aad, plaintext).unwrap();
        let env2 = encrypt_envelope(&key, aad, plaintext).unwrap();
        assert_ne!(env1, env2, "Fresh random nonce must produce distinct ciphertexts");

        let dec1 = decrypt_envelope(&key, aad, &env1).unwrap();
        let dec2 = decrypt_envelope(&key, aad, &env2).unwrap();
        assert_eq!(dec1, plaintext);
        assert_eq!(dec2, plaintext);
    }

    #[test]
    fn decrypt_rejects_wrong_passphrase_tampered_bytes_and_swapped_aad() {
        let kdf = KdfParams::generate_fast_for_test();
        let key_ok = derive_master_key("right-passphrase-123", &kdf).unwrap();
        let key_bad = derive_master_key("wrong-passphrase-123", &kdf).unwrap();
        let aad = b"inksync:v1:blob:id-1";
        let mut envelope = encrypt_envelope(&key_ok, aad, b"hello world").unwrap();

        assert!(decrypt_envelope(&key_bad, aad, &envelope).is_err());
        assert!(decrypt_envelope(&key_ok, b"inksync:v1:blob:id-2", &envelope).is_err());

        // Flip a single ciphertext bit to verify Poly1305 authentication tag.
        let last_idx = envelope.len() - 1;
        envelope[last_idx] ^= 0x01;
        assert!(decrypt_envelope(&key_ok, aad, &envelope).is_err());
    }

    #[test]
    fn kdf_validation_rejects_out_of_bounds_params() {
        let mut kdf = KdfParams::generate_fast_for_test();
        kdf.memory_kib = 999_999_999;
        assert!(kdf.validate().is_err());

        let mut kdf2 = KdfParams::generate_fast_for_test();
        kdf2.iterations = 0;
        assert!(kdf2.validate().is_err());

        let mut kdf3 = KdfParams::generate_fast_for_test();
        kdf3.salt_b64 = String::from("short");
        assert!(kdf3.validate().is_err());
    }
}
