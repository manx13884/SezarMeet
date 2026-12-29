//! REST `ApiClient` (rustls) and `/events` WebSocket client (using Authorization Bearer header).
//! Enforces zero-knowledge rule: room E2EE passphrases/keys are NEVER serialized outbound.

use crate::crypto::{CryptoError, E2eeKeySize};
use futures_util::StreamExt;
use reqwest::{Client, Method};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use thiserror::Error;
use tokio::sync::mpsc;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message;

const FORBIDDEN_E2EE_FIELDS: &[&str] = &[
    "e2eeKey",
    "passphrase",
    "roomKey",
    "encryptionKey",
    "rawKey",
    "sharedKey",
];

#[derive(Debug, Error)]
pub enum NetError {
    #[error("HTTP error: {0}")]
    Http(#[from] reqwest::Error),
    #[error("Server returned status {status}: {message}")]
    Server { status: u16, message: String },
    #[error("Invalid server URL: {0}")]
    InvalidUrl(String),
    #[error("Cipher validation failed: {0}")]
    Cipher(#[from] CryptoError),
    #[error("Zero-knowledge guard blocked forbidden field '{0}' from leaving client")]
    ForbiddenField(String),
    #[error("WebSocket error: {0}")]
    WebSocket(String),
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerConfig {
    pub version: String,
    pub server_name: String,
    pub web_client_enabled: bool,
    pub auth_mode: String,
    pub needs_admin_setup: bool,
    #[serde(default)]
    pub setup_requires_pairing: bool,
    pub default_room: String,
    pub allow_custom_rooms: bool,
    pub max_participants: u32,
    pub e2ee_required: bool,
    pub e2ee_key_size: u32,
    #[serde(default = "default_min_key_len")]
    pub e2ee_min_key_length: u32,
    pub default_engine: String,
    pub events_ws_url: Option<String>,
    pub engines: Value,
    pub transport: Value,
}

fn default_min_key_len() -> u32 {
    16
}

impl ServerConfig {
    pub fn validated_key_size(&self) -> Result<E2eeKeySize, NetError> {
        Ok(E2eeKeySize::from_bits(self.e2ee_key_size)?)
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub role: String,
    #[serde(default)]
    pub has_avatar: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthSession {
    pub session_token: String,
    pub user: UserProfile,
    pub events_ws_url: Option<String>,
}

pub fn assert_zero_knowledge_payload(body: &Value) -> Result<(), NetError> {
    if let Some(obj) = body.as_object() {
        for key in FORBIDDEN_E2EE_FIELDS {
            if obj.contains_key(*key) {
                return Err(NetError::ForbiddenField((*key).to_string()));
            }
        }
    }
    Ok(())
}

#[derive(Clone)]
pub struct ApiClient {
    base_url: String,
    http: Client,
}

impl ApiClient {
    pub fn new(base_url: impl Into<String>) -> Result<Self, NetError> {
        let trimmed = base_url.into().trim().trim_end_matches('/').to_string();
        if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
            return Err(NetError::InvalidUrl(trimmed));
        }
        let http = Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .build()?;
        Ok(Self { base_url: trimmed, http })
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    async fn request_json(
        &self,
        method: Method,
        path: &str,
        bearer: Option<&str>,
        body: Option<Value>,
    ) -> Result<Value, NetError> {
        let url = format!("{}{}", self.base_url, path);
        let mut req = self.http.request(method, url);
        if let Some(tok) = bearer {
            req = req.bearer_auth(tok);
        }
        if let Some(payload) = body {
            assert_zero_knowledge_payload(&payload)?;
            req = req.json(&payload);
        }
        let resp = req.send().await?;
        let status = resp.status();
        let text = resp.text().await?;
        if !status.is_success() {
            let msg = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|v| v["error"].as_str().map(str::to_string))
                .unwrap_or(text);
            return Err(NetError::Server { status: status.as_u16(), message: msg });
        }
        if text.is_empty() {
            return Ok(Value::Null);
        }
        Ok(serde_json::from_str(&text)?)
    }

    pub async fn fetch_config(&self) -> Result<ServerConfig, NetError> {
        let val = self.request_json(Method::GET, "/api/config", None, None).await?;
        let cfg: ServerConfig = serde_json::from_value(val)?;
        // Fail loudly if server advertises an unsupported cipher key size.
        let _ = cfg.validated_key_size()?;
        Ok(cfg)
    }

    pub async fn pair(&self, code: &str) -> Result<Value, NetError> {
        self.request_json(Method::POST, "/api/auth/pair", None, Some(json!({ "code": code }))).await
    }

    pub async fn setup_admin(
        &self,
        pairing_code: &str,
        username: &str,
        password: &str,
        display_name: &str,
    ) -> Result<AuthSession, NetError> {
        let val = self
            .request_json(
                Method::POST,
                "/api/auth/setup-admin",
                None,
                Some(json!({
                    "pairingCode": pairing_code,
                    "username": username,
                    "password": password,
                    "displayName": display_name,
                })),
            )
            .await?;
        Ok(serde_json::from_value(val)?)
    }

    pub async fn login(&self, username: &str, password: &str) -> Result<AuthSession, NetError> {
        let val = self
            .request_json(
                Method::POST,
                "/api/auth/login",
                None,
                Some(json!({ "username": username, "password": password })),
            )
            .await?;
        Ok(serde_json::from_value(val)?)
    }

    pub async fn me(&self, bearer: &str) -> Result<Value, NetError> {
        self.request_json(Method::GET, "/api/auth/me", Some(bearer), None).await
    }

    pub async fn change_password(
        &self,
        bearer: &str,
        current_password: &str,
        new_password: &str,
    ) -> Result<Value, NetError> {
        self.request_json(
            Method::POST,
            "/api/auth/change-password",
            Some(bearer),
            Some(json!({
                "currentPassword": current_password,
                "newPassword": new_password,
            })),
        )
        .await
    }

    pub async fn logout(&self, bearer: &str) -> Result<(), NetError> {
        let _ = self.request_json(Method::POST, "/api/auth/logout", Some(bearer), None).await?;
        Ok(())
    }

    pub async fn list_rooms(&self, bearer: &str) -> Result<Value, NetError> {
        self.request_json(Method::GET, "/api/rooms", Some(bearer), None).await
    }

    pub async fn request_turn_session(
        &self,
        bearer: Option<&str>,
        body: Value,
    ) -> Result<(Value, E2eeKeySize), NetError> {
        let val = self.request_json(Method::POST, "/api/turn/session", bearer, Some(body)).await?;
        let ks_bits = val["roomSettings"]["e2eeKeySize"]
            .as_u64()
            .or_else(|| val["e2eeKeySize"].as_u64())
            .ok_or_else(|| NetError::Cipher(CryptoError::UnsupportedKeySize(0)))? as u32;
        Ok((val, E2eeKeySize::from_bits(ks_bits)?))
    }

    pub async fn request_livekit_token(
        &self,
        bearer: Option<&str>,
        body: Value,
    ) -> Result<(Value, E2eeKeySize), NetError> {
        let val = self.request_json(Method::POST, "/api/token", bearer, Some(body)).await?;
        let ks_bits = val["roomSettings"]["e2eeKeySize"]
            .as_u64()
            .or_else(|| val["e2eeKeySize"].as_u64())
            .ok_or_else(|| NetError::Cipher(CryptoError::UnsupportedKeySize(0)))? as u32;
        Ok((val, E2eeKeySize::from_bits(ks_bits)?))
    }

    /// Connects to `/events` authenticating via `Authorization: Bearer <token>` header
    /// (keeps session token out of query strings & Nginx access logs!).
    pub async fn connect_events_ws(
        &self,
        events_ws_url: &str,
        bearer_token: &str,
    ) -> Result<mpsc::Receiver<Value>, NetError> {
        let mut req = events_ws_url
            .into_client_request()
            .map_err(|e| NetError::WebSocket(e.to_string()))?;
        let header_val = HeaderValue::from_str(&format!("Bearer {bearer_token}"))
            .map_err(|e| NetError::WebSocket(e.to_string()))?;
        req.headers_mut().insert("Authorization", header_val);

        let (ws_stream, _resp) = connect_async(req)
            .await
            .map_err(|e| NetError::WebSocket(e.to_string()))?;
        let (_write, mut read) = ws_stream.split();
        let (tx, rx) = mpsc::channel(64);
        tokio::spawn(async move {
            while let Some(msg) = read.next().await {
                match msg {
                    Ok(Message::Text(txt)) => {
                        if let Ok(val) = serde_json::from_str::<Value>(&txt) {
                            if tx.send(val).await.is_err() {
                                break;
                            }
                        }
                    }
                    Ok(Message::Close(_)) | Err(_) => break,
                    _ => {}
                }
            }
        });
        Ok(rx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zero_knowledge_guard_blocks_passphrase_fields() {
        assert!(assert_zero_knowledge_payload(&json!({ "room": "team-room" })).is_ok());
        assert!(assert_zero_knowledge_payload(&json!({ "e2eeKey": "secret" })).is_err());
        assert!(assert_zero_knowledge_payload(&json!({ "passphrase": "secret" })).is_err());
        assert!(assert_zero_knowledge_payload(&json!({ "roomKey": "secret" })).is_err());
    }

    #[test]
    fn server_config_rejects_invalid_cipher_key_size() {
        let bad = ServerConfig {
            version: "4.0.0".into(),
            server_name: "SezarMeet".into(),
            web_client_enabled: true,
            auth_mode: "both".into(),
            needs_admin_setup: false,
            setup_requires_pairing: false,
            default_room: "team-room".into(),
            allow_custom_rooms: true,
            max_participants: 10,
            e2ee_required: true,
            e2ee_key_size: 192,
            e2ee_min_key_length: 16,
            default_engine: "livekit".into(),
            events_ws_url: None,
            engines: json!({}),
            transport: json!({}),
        };
        assert!(bad.validated_key_size().is_err());
    }
}
