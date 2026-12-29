//! OS Keyring wrapper (`libsecret` on Linux, Credential Manager on Windows).
//! Never persists session tokens or private identity keys as plaintext JSON on disk.

use crate::crypto::{generate_identity_keypair, PrivateJwk, PublicJwk};
use std::collections::HashMap;
use std::sync::Mutex;
use thiserror::Error;

pub const SERVICE_NAME: &str = "SezarMeet";
const KEY_SERVER_URL: &str = "server_url";
const KEY_SESSION_TOKEN: &str = "session_token";
const KEY_DEVICE_TOKEN: &str = "device_token";
const KEY_IDENTITY_PRIV: &str = "identity_priv_jwk";
const KEY_IDENTITY_PUB: &str = "identity_pub_jwk";

#[derive(Debug, Error)]
pub enum KeystoreError {
    #[error("Keyring error: {0}")]
    Backend(String),
    #[error("Serialization error: {0}")]
    Serde(#[from] serde_json::Error),
}

pub trait Keystore: Send + Sync {
    fn get(&self, key: &str) -> Result<Option<String>, KeystoreError>;
    fn set(&self, key: &str, value: &str) -> Result<(), KeystoreError>;
    fn delete(&self, key: &str) -> Result<(), KeystoreError>;
}

/// Production OS keyring backed by `libsecret` / Windows Credential Manager / macOS Keychain.
pub struct OsKeyringStore {
    service: String,
}

impl OsKeyringStore {
    pub fn new(service: impl Into<String>) -> Self {
        Self { service: service.into() }
    }

    fn entry(&self, key: &str) -> Result<keyring::Entry, KeystoreError> {
        keyring::Entry::new(&self.service, key).map_err(|e| KeystoreError::Backend(e.to_string()))
    }
}

impl Default for OsKeyringStore {
    fn default() -> Self {
        Self::new(SERVICE_NAME)
    }
}

impl Keystore for OsKeyringStore {
    fn get(&self, key: &str) -> Result<Option<String>, KeystoreError> {
        match self.entry(key)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(KeystoreError::Backend(e.to_string())),
        }
    }

    fn set(&self, key: &str, value: &str) -> Result<(), KeystoreError> {
        self.entry(key)?
            .set_password(value)
            .map_err(|e| KeystoreError::Backend(e.to_string()))
    }

    fn delete(&self, key: &str) -> Result<(), KeystoreError> {
        match self.entry(key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(KeystoreError::Backend(e.to_string())),
        }
    }
}

/// In-memory store for deterministic unit tests and headless CI environments.
#[derive(Default)]
pub struct MemoryKeystore {
    map: Mutex<HashMap<String, String>>,
}

impl Keystore for MemoryKeystore {
    fn get(&self, key: &str) -> Result<Option<String>, KeystoreError> {
        Ok(self.map.lock().unwrap().get(key).cloned())
    }

    fn set(&self, key: &str, value: &str) -> Result<(), KeystoreError> {
        self.map.lock().unwrap().insert(key.to_string(), value.to_string());
        Ok(())
    }

    fn delete(&self, key: &str) -> Result<(), KeystoreError> {
        self.map.lock().unwrap().remove(key);
        Ok(())
    }
}

pub struct AuthStore<K: Keystore> {
    store: K,
}

impl<K: Keystore> AuthStore<K> {
    pub fn new(store: K) -> Self {
        Self { store }
    }

    pub fn server_url(&self) -> Result<Option<String>, KeystoreError> {
        self.store.get(KEY_SERVER_URL)
    }

    pub fn set_server_url(&self, url: &str) -> Result<(), KeystoreError> {
        self.store.set(KEY_SERVER_URL, url.trim_end_matches('/'))
    }

    pub fn session_token(&self) -> Result<Option<String>, KeystoreError> {
        self.store.get(KEY_SESSION_TOKEN)
    }

    pub fn set_session_token(&self, token: &str) -> Result<(), KeystoreError> {
        self.store.set(KEY_SESSION_TOKEN, token)
    }

    pub fn clear_session_token(&self) -> Result<(), KeystoreError> {
        self.store.delete(KEY_SESSION_TOKEN)
    }

    pub fn device_token(&self) -> Result<Option<String>, KeystoreError> {
        self.store.get(KEY_DEVICE_TOKEN)
    }

    pub fn set_device_token(&self, token: &str) -> Result<(), KeystoreError> {
        self.store.set(KEY_DEVICE_TOKEN, token)
    }

    /// Loads or lazily generates a persistent ECDH P-256 identity keypair inside the OS keyring.
    pub fn get_or_create_identity_keypair(&self, user_id: &str) -> Result<(PrivateJwk, PublicJwk), KeystoreError> {
        let priv_key = format!("{KEY_IDENTITY_PRIV}:{user_id}");
        let pub_key = format!("{KEY_IDENTITY_PUB}:{user_id}");
        if let (Some(pr), Some(pu)) = (self.store.get(&priv_key)?, self.store.get(&pub_key)?) {
            if let (Ok(priv_jwk), Ok(pub_jwk)) = (
                serde_json::from_str::<PrivateJwk>(&pr),
                serde_json::from_str::<PublicJwk>(&pu),
            ) {
                return Ok((priv_jwk, pub_jwk));
            }
        }
        let (priv_jwk, pub_jwk) = generate_identity_keypair();
        self.store.set(&priv_key, &serde_json::to_string(&priv_jwk)?)?;
        self.store.set(&pub_key, &serde_json::to_string(&pub_jwk)?)?;
        Ok((priv_jwk, pub_jwk))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_auth_store_persists_session_and_identity_keypair() {
        let auth = AuthStore::new(MemoryKeystore::default());
        auth.set_server_url("https://webinar.example.com/").unwrap();
        assert_eq!(auth.server_url().unwrap().as_deref(), Some("https://webinar.example.com"));
        auth.set_session_token("tok_123").unwrap();
        assert_eq!(auth.session_token().unwrap().as_deref(), Some("tok_123"));
        let (_, p1) = auth.get_or_create_identity_keypair("usr_1").unwrap();
        let (_, p2) = auth.get_or_create_identity_keypair("usr_1").unwrap();
        assert_eq!(p1, p2);
        auth.clear_session_token().unwrap();
        assert_eq!(auth.session_token().unwrap(), None);
    }
}
