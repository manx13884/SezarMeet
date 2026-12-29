use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes128Gcm, Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use hkdf::Hkdf;
use p256::elliptic_curve::sec1::ToEncodedPoint;
use p256::{PublicKey, SecretKey};
use pbkdf2::pbkdf2_hmac;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;
use zeroize::{Zeroize, Zeroizing};

pub const MIN_KEY_LENGTH: usize = 16;
pub const LIVEKIT_KEY_SALT: &[u8] = b"LKFrameEncryptionKey";
pub const TURN_KEY_SALT_PREFIX: &str = "turn-e2ee-v2:";
pub const PBKDF2_ITERATIONS: u32 = 100_000;
pub const DM_HKDF_SALT: &[u8] = b"secure-room-dm-v2";
pub const DM_HKDF_INFO: &[u8] = b"aes-256-gcm-companion";
pub const AES_GCM_IV_LEN: usize = 12;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum E2eeKeySize {
    Aes128 = 128,
    Aes256 = 256,
}

impl E2eeKeySize {
    pub fn from_bits(bits: u32) -> Result<Self, CryptoError> {
        match bits {
            128 => Ok(Self::Aes128),
            256 => Ok(Self::Aes256),
            other => Err(CryptoError::UnsupportedKeySize(other)),
        }
    }

    pub fn byte_len(self) -> usize {
        (self as usize) / 8
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Aes128 => "AES-128-GCM",
            Self::Aes256 => "AES-256-GCM",
        }
    }
}

#[derive(Debug, Error)]
pub enum CryptoError {
    #[error("Unsupported E2EE key size: {0}. Expected 128 or 256.")]
    UnsupportedKeySize(u32),
    #[error("E2EE key must be at least {MIN_KEY_LENGTH} characters.")]
    PassphraseTooShort,
    #[error("Invalid base64 encoding: {0}")]
    InvalidBase64(#[from] base64::DecodeError),
    #[error("Invalid JWK: {0}")]
    InvalidJwk(String),
    #[error("Invalid IV length: expected {AES_GCM_IV_LEN}, got {0}")]
    InvalidIvLength(usize),
    #[error("AES-GCM encryption/decryption failed")]
    AeadFailed,
    #[error("HKDF expansion failed")]
    HkdfFailed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PublicJwk {
    pub kty: String,
    pub crv: String,
    pub x: String,
    pub y: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Zeroize)]
#[zeroize(drop)]
pub struct PrivateJwk {
    pub kty: String,
    pub crv: String,
    pub x: String,
    pub y: String,
    pub d: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EncryptedBlob {
    pub ciphertext: String,
    pub iv: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomKeyEnvelope {
    pub ciphertext: String,
    pub iv: String,
    pub sender_pub_jwk: PublicJwk,
}

/// Exact match to `app/public/js/e2ee.js::computeSafetyCode`.
pub fn compute_safety_code(room_name: &str, passphrase: &str) -> String {
    let input = format!("lk-e2ee-v2:{room_name}:{passphrase}");
    let digest = Sha256::digest(input.as_bytes());
    let hex = hex::encode_upper(&digest[..8]);
    format!("{}-{}-{}-{}", &hex[0..4], &hex[4..8], &hex[8..12], &hex[12..16])
}

/// Exact match to `livekit-client` PBKDF2-SHA256 frame key derivation (`LKFrameEncryptionKey`).
pub fn derive_livekit_raw_key(passphrase: &str, key_size: E2eeKeySize) -> Zeroizing<Vec<u8>> {
    let mut out = Zeroizing::new(vec![0u8; key_size.byte_len()]);
    pbkdf2_hmac::<Sha256>(
        passphrase.as_bytes(),
        LIVEKIT_KEY_SALT,
        PBKDF2_ITERATIONS,
        &mut out,
    );
    out
}

/// Exact match to `app/public/js/turn-room.js::deriveRoomAesKey` (`turn-e2ee-v2:<room>`).
pub fn derive_turn_room_key(
    room_name: &str,
    passphrase: &str,
    key_size: E2eeKeySize,
) -> Zeroizing<Vec<u8>> {
    let salt = format!("{TURN_KEY_SALT_PREFIX}{room_name}");
    let mut out = Zeroizing::new(vec![0u8; key_size.byte_len()]);
    pbkdf2_hmac::<Sha256>(
        passphrase.as_bytes(),
        salt.as_bytes(),
        PBKDF2_ITERATIONS,
        &mut out,
    );
    out
}

#[allow(deprecated)]
pub fn aes_gcm_encrypt_with_iv(
    raw_key: &[u8],
    iv: &[u8],
    plaintext: &[u8],
) -> Result<Vec<u8>, CryptoError> {
    if iv.len() != AES_GCM_IV_LEN {
        return Err(CryptoError::InvalidIvLength(iv.len()));
    }
    let nonce = Nonce::from_slice(iv);
    match raw_key.len() {
        16 => {
            let cipher = Aes128Gcm::new_from_slice(raw_key).map_err(|_| CryptoError::AeadFailed)?;
            cipher.encrypt(nonce, plaintext).map_err(|_| CryptoError::AeadFailed)
        }
        32 => {
            let cipher = Aes256Gcm::new_from_slice(raw_key).map_err(|_| CryptoError::AeadFailed)?;
            cipher.encrypt(nonce, plaintext).map_err(|_| CryptoError::AeadFailed)
        }
        other => Err(CryptoError::UnsupportedKeySize((other * 8) as u32)),
    }
}

#[allow(deprecated)]
pub fn aes_gcm_decrypt(
    raw_key: &[u8],
    iv: &[u8],
    ciphertext: &[u8],
) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
    if iv.len() != AES_GCM_IV_LEN {
        return Err(CryptoError::InvalidIvLength(iv.len()));
    }
    let nonce = Nonce::from_slice(iv);
    let plain = match raw_key.len() {
        16 => {
            let cipher = Aes128Gcm::new_from_slice(raw_key).map_err(|_| CryptoError::AeadFailed)?;
            cipher.decrypt(nonce, ciphertext).map_err(|_| CryptoError::AeadFailed)?
        }
        32 => {
            let cipher = Aes256Gcm::new_from_slice(raw_key).map_err(|_| CryptoError::AeadFailed)?;
            cipher.decrypt(nonce, ciphertext).map_err(|_| CryptoError::AeadFailed)?
        }
        other => return Err(CryptoError::UnsupportedKeySize((other * 8) as u32)),
    };
    Ok(Zeroizing::new(plain))
}

pub fn aes_gcm_encrypt_b64(raw_key: &[u8], plaintext: &[u8]) -> Result<EncryptedBlob, CryptoError> {
    let mut iv = [0u8; AES_GCM_IV_LEN];
    rand::rngs::OsRng.fill_bytes(&mut iv);
    let ct = aes_gcm_encrypt_with_iv(raw_key, &iv, plaintext)?;
    Ok(EncryptedBlob {
        ciphertext: B64.encode(ct),
        iv: B64.encode(iv),
    })
}

pub fn aes_gcm_decrypt_b64(
    raw_key: &[u8],
    ciphertext_b64: &str,
    iv_b64: &str,
) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
    let ct = B64.decode(ciphertext_b64)?;
    let iv = B64.decode(iv_b64)?;
    aes_gcm_decrypt(raw_key, &iv, &ct)
}

/// Generates a fresh P-256 identity key pair (JWK) for companion DMs and room-key envelopes.
pub fn generate_identity_keypair() -> (PrivateJwk, PublicJwk) {
    let secret = SecretKey::random(&mut rand::rngs::OsRng);
    let pub_key = secret.public_key();
    let priv_jwk = secret.to_jwk();
    let pub_jwk = pub_key.to_jwk();
    let priv_val: serde_json::Value = serde_json::from_str(&priv_jwk.to_string()).expect("valid jwk");
    let pub_val: serde_json::Value = serde_json::from_str(&pub_jwk.to_string()).expect("valid jwk");
    (
        PrivateJwk {
            kty: "EC".into(),
            crv: "P-256".into(),
            x: priv_val["x"].as_str().unwrap().to_string(),
            y: priv_val["y"].as_str().unwrap().to_string(),
            d: priv_val["d"].as_str().unwrap().to_string(),
        },
        PublicJwk {
            kty: "EC".into(),
            crv: "P-256".into(),
            x: pub_val["x"].as_str().unwrap().to_string(),
            y: pub_val["y"].as_str().unwrap().to_string(),
        },
    )
}

/// Exact match to `app/public/js/e2ee.js::derivePairAesKey` (always AES-256-GCM).
pub fn derive_pair_aes256_key(
    priv_jwk: &PrivateJwk,
    peer_pub_jwk: &PublicJwk,
) -> Result<Zeroizing<[u8; 32]>, CryptoError> {
    let priv_json = serde_json::to_string(priv_jwk)
        .map_err(|e| CryptoError::InvalidJwk(e.to_string()))?;
    let pub_json = serde_json::to_string(peer_pub_jwk)
        .map_err(|e| CryptoError::InvalidJwk(e.to_string()))?;
    let secret = SecretKey::from_jwk_str(&priv_json)
        .map_err(|e| CryptoError::InvalidJwk(e.to_string()))?;
    let peer_pub = PublicKey::from_jwk_str(&pub_json)
        .map_err(|e| CryptoError::InvalidJwk(e.to_string()))?;
    let shared = p256::ecdh::diffie_hellman(secret.to_nonzero_scalar(), peer_pub.as_affine());
    let hk = Hkdf::<Sha256>::new(Some(DM_HKDF_SALT), shared.raw_secret_bytes());
    let mut okm = Zeroizing::new([0u8; 32]);
    hk.expand(DM_HKDF_INFO, &mut *okm)
        .map_err(|_| CryptoError::HkdfFailed)?;
    let _ = peer_pub.to_encoded_point(false);
    Ok(okm)
}

pub fn encrypt_direct_message(
    sender_priv: &PrivateJwk,
    recipient_pub: &PublicJwk,
    plaintext: &str,
) -> Result<EncryptedBlob, CryptoError> {
    let key = derive_pair_aes256_key(sender_priv, recipient_pub)?;
    aes_gcm_encrypt_b64(&*key, plaintext.as_bytes())
}

pub fn decrypt_direct_message(
    recipient_priv: &PrivateJwk,
    peer_pub: &PublicJwk,
    ciphertext_b64: &str,
    iv_b64: &str,
) -> Result<String, CryptoError> {
    let key = derive_pair_aes256_key(recipient_priv, peer_pub)?;
    let plain = aes_gcm_decrypt_b64(&*key, ciphertext_b64, iv_b64)?;
    String::from_utf8(plain.to_vec()).map_err(|_| CryptoError::AeadFailed)
}

pub fn wrap_room_key(
    sender_priv: &PrivateJwk,
    sender_pub: &PublicJwk,
    recipient_pub: &PublicJwk,
    raw_room_key: &str,
) -> Result<RoomKeyEnvelope, CryptoError> {
    let enc = encrypt_direct_message(sender_priv, recipient_pub, raw_room_key)?;
    Ok(RoomKeyEnvelope {
        ciphertext: enc.ciphertext,
        iv: enc.iv,
        sender_pub_jwk: sender_pub.clone(),
    })
}

pub fn unwrap_room_key(
    recipient_priv: &PrivateJwk,
    envelope: &RoomKeyEnvelope,
) -> Result<String, CryptoError> {
    decrypt_direct_message(
        recipient_priv,
        &envelope.sender_pub_jwk,
        &envelope.ciphertext,
        &envelope.iv,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Vectors {
        passphrase: String,
        room_name: String,
        plaintext_utf8: String,
        iv_base64: String,
        sas: String,
        livekit: EngineVec,
        turn_mesh: EngineVec,
        companion_dm: DmVec,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct EngineVec {
        key128_hex: String,
        key256_hex: String,
        ct128_base64: String,
        ct256_base64: String,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct DmVec {
        alice_pub_jwk: PublicJwk,
        alice_priv_jwk: PrivateJwk,
        bob_pub_jwk: PublicJwk,
        bob_priv_jwk: PrivateJwk,
        derived_key256_hex: String,
        plaintext_utf8: String,
        iv_base64: String,
        ciphertext_base64: String,
    }

    #[test]
    fn matches_shared_js_e2ee_vectors() {
        let raw = include_str!("../../contracts/e2ee_vectors.json");
        let v: Vectors = serde_json::from_str(raw).expect("parse e2ee_vectors.json");
        let iv = B64.decode(&v.iv_base64).unwrap();

        // 1. SAS safety code parity
        assert_eq!(compute_safety_code(&v.room_name, &v.passphrase), v.sas);

        // 2. LiveKit PBKDF2 + AES-128/256-GCM parity
        let lk128 = derive_livekit_raw_key(&v.passphrase, E2eeKeySize::Aes128);
        let lk256 = derive_livekit_raw_key(&v.passphrase, E2eeKeySize::Aes256);
        assert_eq!(hex::encode(&*lk128), v.livekit.key128_hex);
        assert_eq!(hex::encode(&*lk256), v.livekit.key256_hex);
        assert_eq!(
            String::from_utf8(aes_gcm_decrypt(&lk128, &iv, &B64.decode(&v.livekit.ct128_base64).unwrap()).unwrap().to_vec()).unwrap(),
            v.plaintext_utf8
        );
        assert_eq!(
            String::from_utf8(aes_gcm_decrypt(&lk256, &iv, &B64.decode(&v.livekit.ct256_base64).unwrap()).unwrap().to_vec()).unwrap(),
            v.plaintext_utf8
        );

        // 3. TURN Mesh PBKDF2 + AES-128/256-GCM parity
        let t128 = derive_turn_room_key(&v.room_name, &v.passphrase, E2eeKeySize::Aes128);
        let t256 = derive_turn_room_key(&v.room_name, &v.passphrase, E2eeKeySize::Aes256);
        assert_eq!(hex::encode(&*t128), v.turn_mesh.key128_hex);
        assert_eq!(hex::encode(&*t256), v.turn_mesh.key256_hex);
        assert_eq!(
            String::from_utf8(aes_gcm_decrypt(&t128, &iv, &B64.decode(&v.turn_mesh.ct128_base64).unwrap()).unwrap().to_vec()).unwrap(),
            v.plaintext_utf8
        );
        assert_eq!(
            String::from_utf8(aes_gcm_decrypt(&t256, &iv, &B64.decode(&v.turn_mesh.ct256_base64).unwrap()).unwrap().to_vec()).unwrap(),
            v.plaintext_utf8
        );

        // 4. Companion DM ECDH P-256 + HKDF-SHA256 + AES-256-GCM parity (both directions!)
        let ab = derive_pair_aes256_key(&v.companion_dm.alice_priv_jwk, &v.companion_dm.bob_pub_jwk).unwrap();
        let ba = derive_pair_aes256_key(&v.companion_dm.bob_priv_jwk, &v.companion_dm.alice_pub_jwk).unwrap();
        assert_eq!(hex::encode(&*ab), v.companion_dm.derived_key256_hex);
        assert_eq!(hex::encode(&*ba), v.companion_dm.derived_key256_hex);
        let dm_plain = decrypt_direct_message(
            &v.companion_dm.bob_priv_jwk,
            &v.companion_dm.alice_pub_jwk,
            &v.companion_dm.ciphertext_base64,
            &v.companion_dm.iv_base64,
        )
        .unwrap();
        assert_eq!(dm_plain, v.companion_dm.plaintext_utf8);

        // 5. Key size validation rejects invalid sizes
        assert!(E2eeKeySize::from_bits(192).is_err());
        assert_eq!(E2eeKeySize::from_bits(128).unwrap(), E2eeKeySize::Aes128);
        assert_eq!(E2eeKeySize::from_bits(256).unwrap(), E2eeKeySize::Aes256);
    }

    #[test]
    fn room_key_envelope_roundtrip() {
        let (a_priv, a_pub) = generate_identity_keypair();
        let (b_priv, b_pub) = generate_identity_keypair();
        let env = wrap_room_key(&a_priv, &a_pub, &b_pub, "super-secret-room-key-123456").unwrap();
        assert_eq!(unwrap_room_key(&b_priv, &env).unwrap(), "super-secret-room-key-123456");
    }
}
