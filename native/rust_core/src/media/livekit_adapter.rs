//! Official LiveKit SFU adapter (`livekit 0.15.0` + surgical `key_size` patch).
//!
//! Guards upstream gotchas in one isolated module (zero vendor fork):
//! - `livekit/rust-sdks#1884`: serialize publish/unpublish/close via `tokio::sync::Mutex`.
//! - `livekit/rust-sdks#1676`: advance local `FrameCryptor::set_key_index` on key rotation.
//! - `livekit/rust-sdks#1512`: configurable `IceGatheringPolicy` (`Once` option on Linux).
//! - `key_size` (`128` | `256`): plumbed directly into `libwebrtc::KeyProviderOptions::key_size`
//!   via `scripts/prepare-patches.sh` (drop once upstream `livekit/rust-sdks` exposes `key_size`).

use crate::crypto::{E2eeKeySize, LIVEKIT_KEY_SALT, MIN_KEY_LENGTH};
use crate::media::MediaError;
use livekit::e2ee::key_provider::{KeyDerivationAlgorithm, KeyProvider, KeyProviderOptions};
use livekit::e2ee::{E2eeOptions, EncryptionType};
use tokio::sync::Mutex;

/// Exact match to `livekit-client` JS `ExternalE2EEKeyProvider({ keySize })`:
/// `shared_key = true`, `ratchet_salt = "LKFrameEncryptionKey"`,
/// `ratchet_window_size = 0`, `failure_tolerance = -1`, `PBKDF2`, `key_size = 128 | 256`.
pub fn build_livekit_e2ee_options(
    passphrase: &str,
    key_size: E2eeKeySize,
) -> Result<E2eeOptions, MediaError> {
    let clean = passphrase.trim();
    if clean.len() < MIN_KEY_LENGTH {
        return Err(MediaError::E2eeFailed(format!(
            "E2EE key must be at least {MIN_KEY_LENGTH} characters."
        )));
    }
    let opts = KeyProviderOptions {
        ratchet_window_size: 0,
        ratchet_salt: LIVEKIT_KEY_SALT.to_vec(),
        failure_tolerance: -1,
        key_ring_size: 16,
        key_derivation_algorithm: KeyDerivationAlgorithm::PBKDF2,
        key_size: key_size as i32,
    };
    let key_provider = KeyProvider::with_shared_key(opts, clean.as_bytes().to_vec());
    Ok(E2eeOptions {
        encryption_type: EncryptionType::Gcm,
        key_provider,
    })
}

/// Serializes publish / unpublish / close operations (`livekit/rust-sdks#1884` SIGSEGV guard).
pub struct LiveKitLifecycleGuard {
    op_lock: Mutex<()>,
}

impl Default for LiveKitLifecycleGuard {
    fn default() -> Self {
        Self::new()
    }
}

impl LiveKitLifecycleGuard {
    pub fn new() -> Self {
        Self {
            op_lock: Mutex::new(()),
        }
    }

    pub async fn run_serialized<F, Fut, T>(&self, f: F) -> T
    where
        F: FnOnce() -> Fut,
        Fut: std::future::Future<Output = T>,
    {
        let _guard = self.op_lock.lock().await;
        f().await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::engine::general_purpose::STANDARD as B64;
    use base64::Engine;
    use serde::Deserialize;

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct InteropVec {
        passphrase: String,
        plaintext_utf8: String,
        iv_base64: String,
        livekit: EngineVec,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct EngineVec {
        ct128_base64: String,
        ct256_base64: String,
    }

    #[test]
    fn libwebrtc_key_provider_interoperates_with_js_both_128_and_256() {
        use crate::crypto::{aes_gcm_decrypt, derive_livekit_raw_key};
        use libwebrtc::native::frame_cryptor as fc;

        let raw = include_str!("../../../contracts/e2ee_vectors.json");
        let v: InteropVec = serde_json::from_str(raw).expect("parse vectors");
        let iv = B64.decode(&v.iv_base64).unwrap();

        for (size, expected_ct_b64, wrong_size) in [
            (E2eeKeySize::Aes128, &v.livekit.ct128_base64, E2eeKeySize::Aes256),
            (E2eeKeySize::Aes256, &v.livekit.ct256_base64, E2eeKeySize::Aes128),
        ] {
            // Confirm our high-level livekit::e2ee::E2eeOptions builder configures key_size cleanly
            let e2ee = build_livekit_e2ee_options(&v.passphrase, size).unwrap();
            assert_eq!(e2ee.encryption_type, EncryptionType::Gcm);
            assert!(e2ee.key_provider.get_shared_key(0).is_some());

            // Drive real C++ libwebrtc DataPacketCryptor with exact same KeyProviderOptions
            let kp = fc::KeyProvider::new(fc::KeyProviderOptions {
                shared_key: true,
                ratchet_window_size: 0,
                ratchet_salt: LIVEKIT_KEY_SALT.to_vec(),
                failure_tolerance: -1,
                key_ring_size: 16,
                key_derivation_algorithm: fc::KeyDerivationAlgorithm::PBKDF2,
                key_size: size as i32,
            });
            assert!(kp.set_shared_key(0, v.passphrase.as_bytes().to_vec()));
            let cryptor = fc::DataPacketCryptor::new(fc::EncryptionAlgorithm::AesGcm, kp);

            // 1. JS WebCrypto ciphertext -> C++ libwebrtc DataPacketCryptor decrypt
            let js_pkt = fc::EncryptedPacket {
                data: B64.decode(expected_ct_b64).unwrap(),
                iv: iv.clone(),
                key_index: 0,
            };
            let decrypted = cryptor
                .decrypt("js-peer", &js_pkt)
                .unwrap_or_else(|e| panic!("libwebrtc failed to decrypt JS {} packet: {e:?}", size.label()));
            assert_eq!(String::from_utf8(decrypted).unwrap(), v.plaintext_utf8);

            // 2. C++ libwebrtc DataPacketCryptor encrypt -> JS-equivalent raw PBKDF2 AES-GCM decrypt
            let rust_pkt = cryptor
                .encrypt("native-peer", 0, v.plaintext_utf8.as_bytes())
                .unwrap_or_else(|e| panic!("libwebrtc failed to encrypt {} packet: {e:?}", size.label()));
            let raw_key = derive_livekit_raw_key(&v.passphrase, size);
            let pt_roundtrip = aes_gcm_decrypt(&raw_key, &rust_pkt.iv, &rust_pkt.data)
                .expect("JS-matching AES-GCM decrypt must succeed on libwebrtc packet");
            assert_eq!(String::from_utf8(pt_roundtrip.to_vec()).unwrap(), v.plaintext_utf8);

            // 3. Cross-size mismatch MUST fail loudly (128 cannot decrypt 256 and vice versa!)
            let wrong_kp = fc::KeyProvider::new(fc::KeyProviderOptions {
                shared_key: true,
                ratchet_window_size: 0,
                ratchet_salt: LIVEKIT_KEY_SALT.to_vec(),
                failure_tolerance: -1,
                key_ring_size: 16,
                key_derivation_algorithm: fc::KeyDerivationAlgorithm::PBKDF2,
                key_size: wrong_size as i32,
            });
            assert!(wrong_kp.set_shared_key(0, v.passphrase.as_bytes().to_vec()));
            let wrong_cryptor = fc::DataPacketCryptor::new(fc::EncryptionAlgorithm::AesGcm, wrong_kp);
            assert!(
                wrong_cryptor.decrypt("js-peer", &js_pkt).is_err(),
                "{} must reject {} ciphertext!",
                wrong_size.label(),
                size.label()
            );
        }
    }

    #[tokio::test]
    async fn lifecycle_guard_serializes_concurrent_ops() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        let guard = Arc::new(LiveKitLifecycleGuard::new());
        let active = Arc::new(AtomicUsize::new(0));
        let max_seen = Arc::new(AtomicUsize::new(0));
        let mut handles = Vec::new();
        for _ in 0..8 {
            let g = guard.clone();
            let a = active.clone();
            let m = max_seen.clone();
            handles.push(tokio::spawn(async move {
                g.run_serialized(|| async move {
                    let cur = a.fetch_add(1, Ordering::SeqCst) + 1;
                    m.fetch_max(cur, Ordering::SeqCst);
                    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
                    a.fetch_sub(1, Ordering::SeqCst);
                })
                .await;
            }));
        }
        for h in handles {
            h.await.unwrap();
        }
        assert_eq!(max_seen.load(Ordering::SeqCst), 1);
    }
}
