//! REST `ApiClient` (rustls) and `/events` WebSocket client (using Authorization Bearer header).
//! Enforces zero-knowledge rule: room E2EE passphrases/keys are NEVER serialized outbound.

use crate::crypto::{CryptoError, E2eeKeySize, PublicJwk};
use futures_util::{SinkExt, StreamExt};
use reqwest::{Client, Method};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use thiserror::Error;
use tokio::sync::{mpsc, oneshot};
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

pub const MAX_AVATAR_BYTES: usize = 4 * 1024 * 1024;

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
    #[error("Avatar exceeds 4 MB limit")]
    AvatarTooLarge,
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
    pub key_fingerprint: String,
    #[serde(default)]
    pub avatar_updated_at: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthSession {
    pub session_token: String,
    #[serde(default)]
    pub device_token: Option<String>,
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

pub struct EventsWsHandle {
    stop_tx: Option<oneshot::Sender<()>>,
}

impl EventsWsHandle {
    pub fn stop(mut self) {
        if let Some(tx) = self.stop_tx.take() {
            let _ = tx.send(());
        }
    }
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

    // ==================== CONFIG & AUTH ====================
    pub async fn fetch_config(&self) -> Result<ServerConfig, NetError> {
        let val = self.request_json(Method::GET, "/api/config", None, None).await?;
        let cfg: ServerConfig = serde_json::from_value(val)?;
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

    // ==================== AVATARS (<= 4 MB) ====================
    pub async fn upload_avatar(
        &self,
        bearer: &str,
        bytes: Vec<u8>,
        content_type: &str,
    ) -> Result<Value, NetError> {
        if bytes.len() > MAX_AVATAR_BYTES {
            return Err(NetError::AvatarTooLarge);
        }
        let url = format!("{}/api/profile/avatar", self.base_url);
        let resp = self
            .http
            .post(url)
            .bearer_auth(bearer)
            .header("Content-Type", content_type)
            .body(bytes)
            .send()
            .await?;
        let status = resp.status();
        let text = resp.text().await?;
        if !status.is_success() {
            let msg = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|v| v["error"].as_str().map(str::to_string))
                .unwrap_or(text);
            return Err(NetError::Server { status: status.as_u16(), message: msg });
        }
        Ok(serde_json::from_str(&text)?)
    }

    pub async fn delete_avatar(&self, bearer: &str) -> Result<Value, NetError> {
        self.request_json(Method::DELETE, "/api/profile/avatar", Some(bearer), None).await
    }

    pub async fn download_avatar(
        &self,
        bearer: &str,
        user_id: &str,
    ) -> Result<(Vec<u8>, String), NetError> {
        let url = format!("{}/api/users/{}/avatar", self.base_url, user_id);
        let resp = self.http.get(url).bearer_auth(bearer).send().await?;
        let status = resp.status();
        if !status.is_success() {
            return Err(NetError::Server {
                status: status.as_u16(),
                message: "Avatar not found.".into(),
            });
        }
        let mime = resp
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_string();
        let bytes = resp.bytes().await?.to_vec();
        Ok((bytes, mime))
    }

    // ==================== ADMIN USER MANAGEMENT ====================
    pub async fn admin_list_users(&self, bearer: &str) -> Result<Value, NetError> {
        self.request_json(Method::GET, "/api/admin/users", Some(bearer), None).await
    }

    pub async fn admin_create_user(&self, bearer: &str, body: Value) -> Result<Value, NetError> {
        self.request_json(Method::POST, "/api/admin/users", Some(bearer), Some(body)).await
    }

    pub async fn admin_update_user(
        &self,
        bearer: &str,
        user_id: &str,
        body: Value,
    ) -> Result<Value, NetError> {
        self.request_json(
            Method::POST,
            &format!("/api/admin/users/{user_id}/update"),
            Some(bearer),
            Some(body),
        )
        .await
    }

    pub async fn admin_reset_password(
        &self,
        bearer: &str,
        user_id: &str,
        new_password: &str,
    ) -> Result<Value, NetError> {
        self.request_json(
            Method::POST,
            &format!("/api/admin/users/{user_id}/reset-password"),
            Some(bearer),
            Some(json!({ "newPassword": new_password })),
        )
        .await
    }

    pub async fn admin_delete_user(&self, bearer: &str, user_id: &str) -> Result<Value, NetError> {
        self.request_json(
            Method::DELETE,
            &format!("/api/admin/users/{user_id}"),
            Some(bearer),
            None,
        )
        .await
    }

    pub async fn admin_rotate_pairing(&self, bearer: &str) -> Result<Value, NetError> {
        self.request_json(Method::POST, "/api/admin/pairing/rotate", Some(bearer), None).await
    }

    // ==================== INVITES ====================
    pub async fn check_invite(&self, token: &str) -> Result<Value, NetError> {
        let encoded: String = url::form_urlencoded::byte_serialize(token.as_bytes()).collect();
        self.request_json(Method::GET, &format!("/api/invites/check?token={encoded}"), None, None)
            .await
    }

    pub async fn create_invite(&self, host_token: &str, body: Value) -> Result<Value, NetError> {
        self.request_json(Method::POST, "/api/invites", Some(host_token), Some(body)).await
    }

    pub async fn list_invites(&self, host_token: &str) -> Result<Value, NetError> {
        self.request_json(Method::GET, "/api/invites", Some(host_token), None).await
    }

    pub async fn revoke_invite(&self, host_token: &str, id: &str) -> Result<Value, NetError> {
        self.request_json(Method::DELETE, &format!("/api/invites/{id}"), Some(host_token), None)
            .await
    }

    // ==================== ROOMS & RBAC ====================
    pub async fn list_rooms(&self, bearer: &str) -> Result<Value, NetError> {
        self.request_json(Method::GET, "/api/rooms", Some(bearer), None).await
    }

    pub async fn create_room(&self, bearer: &str, body: Value) -> Result<Value, NetError> {
        self.request_json(Method::POST, "/api/rooms", Some(bearer), Some(body)).await
    }

    pub async fn update_room(
        &self,
        bearer: &str,
        room_id: &str,
        body: Value,
    ) -> Result<Value, NetError> {
        self.request_json(
            Method::POST,
            &format!("/api/rooms/{room_id}/update"),
            Some(bearer),
            Some(body),
        )
        .await
    }

    pub async fn add_room_member(
        &self,
        bearer: &str,
        room_id: &str,
        body: Value,
    ) -> Result<Value, NetError> {
        self.request_json(
            Method::POST,
            &format!("/api/rooms/{room_id}/members"),
            Some(bearer),
            Some(body),
        )
        .await
    }

    pub async fn remove_room_member(
        &self,
        bearer: &str,
        room_id: &str,
        user_id: &str,
    ) -> Result<Value, NetError> {
        self.request_json(
            Method::DELETE,
            &format!("/api/rooms/{room_id}/members/{user_id}"),
            Some(bearer),
            None,
        )
        .await
    }

    pub async fn request_room_key(&self, bearer: &str, room_id: &str) -> Result<Value, NetError> {
        self.request_json(
            Method::POST,
            &format!("/api/rooms/{room_id}/request-key"),
            Some(bearer),
            Some(json!({})),
        )
        .await
    }

    pub async fn share_room_key(
        &self,
        bearer: &str,
        room_id: &str,
        body: Value,
    ) -> Result<Value, NetError> {
        self.request_json(
            Method::POST,
            &format!("/api/rooms/{room_id}/share-key"),
            Some(bearer),
            Some(body),
        )
        .await
    }

    pub async fn delete_room(&self, bearer: &str, room_id: &str) -> Result<Value, NetError> {
        self.request_json(Method::DELETE, &format!("/api/rooms/{room_id}"), Some(bearer), None)
            .await
    }

    // ==================== RINGING ====================
    pub async fn ring_user(&self, bearer: &str, body: Value) -> Result<Value, NetError> {
        self.request_json(Method::POST, "/api/calls/ring", Some(bearer), Some(body)).await
    }

    pub async fn ring_group(&self, bearer: &str, body: Value) -> Result<Value, NetError> {
        self.request_json(Method::POST, "/api/calls/ring-group", Some(bearer), Some(body)).await
    }

    pub async fn answer_call(&self, bearer: &str, call_id: &str) -> Result<Value, NetError> {
        self.request_json(
            Method::POST,
            "/api/calls/answer",
            Some(bearer),
            Some(json!({ "callId": call_id })),
        )
        .await
    }

    pub async fn decline_call(&self, bearer: &str, call_id: &str) -> Result<Value, NetError> {
        self.request_json(
            Method::POST,
            "/api/calls/decline",
            Some(bearer),
            Some(json!({ "callId": call_id })),
        )
        .await
    }

    pub async fn cancel_call(&self, bearer: &str, call_id: &str) -> Result<Value, NetError> {
        self.request_json(
            Method::POST,
            "/api/calls/cancel",
            Some(bearer),
            Some(json!({ "callId": call_id })),
        )
        .await
    }

    // ==================== COMPANION E2EE DM ====================
    pub async fn publish_dm_pubkey(
        &self,
        bearer: &str,
        pub_key_jwk: &PublicJwk,
    ) -> Result<Value, NetError> {
        self.request_json(
            Method::POST,
            "/api/messages/pubkey",
            Some(bearer),
            Some(json!({ "pubKeyJwk": pub_key_jwk })),
        )
        .await
    }

    pub async fn list_dm_peers(&self, bearer: &str) -> Result<Value, NetError> {
        self.request_json(Method::GET, "/api/messages/peers", Some(bearer), None).await
    }

    pub async fn send_dm(&self, bearer: &str, body: Value) -> Result<Value, NetError> {
        self.request_json(Method::POST, "/api/messages/send", Some(bearer), Some(body)).await
    }

    pub async fn fetch_dm_inbox(
        &self,
        bearer: &str,
        peer_id: &str,
        since: u64,
    ) -> Result<Value, NetError> {
        let encoded: String = url::form_urlencoded::byte_serialize(peer_id.as_bytes()).collect();
        self.request_json(
            Method::GET,
            &format!("/api/messages/inbox?with={encoded}&since={since}"),
            Some(bearer),
            None,
        )
        .await
    }

    // ==================== MEDIA SESSIONS ====================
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

    /// Posts to `/api/token` or `/api/turn/session` and returns `(status, json)` so callers
    /// can inspect `409 { engineConflict | escalateTo, activeEngine, activeTransportMode }`.
    pub async fn post_media_session_raw(
        &self,
        path: &str,
        bearer: Option<&str>,
        body: Value,
    ) -> Result<(u16, Value), NetError> {
        assert_zero_knowledge_payload(&body)?;
        let url = format!("{}{}", self.base_url, path);
        let mut req = self.http.request(Method::POST, url).json(&body);
        if let Some(tok) = bearer {
            req = req.bearer_auth(tok);
        }
        let resp = req.send().await?;
        let status = resp.status().as_u16();
        let text = resp.text().await?;
        let val = serde_json::from_str::<Value>(&text)
            .unwrap_or_else(|_| json!({ "error": text }));
        Ok((status, val))
    }

    // ==================== HOST MODERATION ====================
    pub async fn host_lock(&self, host_token: &str, locked: bool) -> Result<Value, NetError> {
        self.request_json(
            Method::POST,
            "/api/host/lock",
            Some(host_token),
            Some(json!({ "locked": locked })),
        )
        .await
    }

    pub async fn host_mute(
        &self,
        host_token: &str,
        identity: &str,
        track_sid: Option<&str>,
        muted: bool,
    ) -> Result<Value, NetError> {
        let mut body = json!({ "identity": identity, "muted": muted });
        if let Some(sid) = track_sid {
            if !sid.is_empty() {
                body["trackSid"] = Value::String(sid.to_string());
            }
        }
        self.request_json(Method::POST, "/api/host/mute", Some(host_token), Some(body))
            .await
    }

    pub async fn host_mute_all(&self, host_token: &str) -> Result<Value, NetError> {
        self.request_json(Method::POST, "/api/host/mute-all", Some(host_token), Some(json!({})))
            .await
    }

    pub async fn host_kick(&self, host_token: &str, identity: &str) -> Result<Value, NetError> {
        self.request_json(
            Method::POST,
            "/api/host/kick",
            Some(host_token),
            Some(json!({ "identity": identity })),
        )
        .await
    }

    // ==================== /events WS (BEARER HEADER) ====================
    pub async fn connect_events_ws(
        &self,
        events_ws_url: &str,
        bearer_token: &str,
    ) -> Result<mpsc::Receiver<Value>, NetError> {
        let (rx, _handle) = self.connect_events_ws_managed(events_ws_url, bearer_token).await?;
        Ok(rx)
    }

    pub async fn connect_events_ws_managed(
        &self,
        events_ws_url: &str,
        bearer_token: &str,
    ) -> Result<(mpsc::Receiver<Value>, EventsWsHandle), NetError> {
        let mut req = events_ws_url
            .into_client_request()
            .map_err(|e| NetError::WebSocket(e.to_string()))?;
        let header_val = HeaderValue::from_str(&format!("Bearer {bearer_token}"))
            .map_err(|e| NetError::WebSocket(e.to_string()))?;
        req.headers_mut().insert("Authorization", header_val);

        let (ws_stream, _resp) = connect_async(req)
            .await
            .map_err(|e| NetError::WebSocket(e.to_string()))?;
        let (mut write, mut read) = ws_stream.split();
        let (tx, rx) = mpsc::channel(128);
        let (stop_tx, mut stop_rx) = oneshot::channel::<()>();

        tokio::spawn(async move {
            let mut ping = tokio::time::interval(std::time::Duration::from_secs(20));
            ping.tick().await;
            loop {
                tokio::select! {
                    _ = &mut stop_rx => {
                        let _ = write.close().await;
                        break;
                    }
                    _ = ping.tick() => {
                        let _ = write.send(Message::Text(r#"{"t":"ping"}"#.into())).await;
                    }
                    msg = read.next() => {
                        match msg {
                            Some(Ok(Message::Text(txt))) => {
                                if let Ok(val) = serde_json::from_str::<Value>(&txt) {
                                    if tx.send(val).await.is_err() {
                                        break;
                                    }
                                }
                            }
                            Some(Ok(Message::Ping(p))) => {
                                let _ = write.send(Message::Pong(p)).await;
                            }
                            Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                            _ => {}
                        }
                    }
                }
            }
            let _ = tx.send(json!({ "t": "events:closed" })).await;
        });

        Ok((rx, EventsWsHandle { stop_tx: Some(stop_tx) }))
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
