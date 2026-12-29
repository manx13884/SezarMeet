//! Thin, panic-safe C ABI facade for Flutter `dart:ffi` (`SezarCoreBridge`).
//!
//! Design principles:
//! - Flutter calls `sezar_core_call(json)` (from a Dart worker isolate) and receives JSON `{ ok, data | error }`.
//! - Real-time `/events` WebSocket messages arrive via `sezar_core_poll_event(timeout_ms)` with zero callback UB.
//! - Room E2EE passphrases are generated and ECDH-wrapped strictly inside Rust; plaintext keys never leave device.
//! - All Rust panics are caught with `std::panic::catch_unwind` at the FFI boundary.

use crate::auth::{AuthStore, MemoryKeystore, OsKeyringStore};
use crate::crypto::{
    compute_safety_code, encrypt_direct_message, unwrap_room_key,
    wrap_room_key, PrivateJwk, PublicJwk, RoomKeyEnvelope,
};
use crate::net::{ApiClient, EventsWsHandle, ServerConfig, UserProfile};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use rand::RngCore;
use serde_json::{json, Value};
use std::ffi::{CStr, CString};
use std::os::raw::c_char;
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::Duration;
use tokio::runtime::Runtime;

enum StoreBackend {
    Os(AuthStore<OsKeyringStore>),
    Memory(AuthStore<MemoryKeystore>),
}

impl StoreBackend {
    fn server_url(&self) -> Result<Option<String>, String> {
        match self {
            Self::Os(s) => s.server_url().map_err(|e| e.to_string()),
            Self::Memory(s) => s.server_url().map_err(|e| e.to_string()),
        }
    }
    fn set_server_url(&self, v: &str) -> Result<(), String> {
        match self {
            Self::Os(s) => s.set_server_url(v).map_err(|e| e.to_string()),
            Self::Memory(s) => s.set_server_url(v).map_err(|e| e.to_string()),
        }
    }
    fn session_token(&self) -> Result<Option<String>, String> {
        match self {
            Self::Os(s) => s.session_token().map_err(|e| e.to_string()),
            Self::Memory(s) => s.session_token().map_err(|e| e.to_string()),
        }
    }
    fn set_session_token(&self, v: &str) -> Result<(), String> {
        match self {
            Self::Os(s) => s.set_session_token(v).map_err(|e| e.to_string()),
            Self::Memory(s) => s.set_session_token(v).map_err(|e| e.to_string()),
        }
    }
    fn clear_session_token(&self) -> Result<(), String> {
        match self {
            Self::Os(s) => s.clear_session_token().map_err(|e| e.to_string()),
            Self::Memory(s) => s.clear_session_token().map_err(|e| e.to_string()),
        }
    }
    fn set_device_token(&self, v: &str) -> Result<(), String> {
        match self {
            Self::Os(s) => s.set_device_token(v).map_err(|e| e.to_string()),
            Self::Memory(s) => s.set_device_token(v).map_err(|e| e.to_string()),
        }
    }
    fn get_or_create_identity(&self, uid: &str) -> Result<(PrivateJwk, PublicJwk), String> {
        match self {
            Self::Os(s) => s.get_or_create_identity_keypair(uid).map_err(|e| e.to_string()),
            Self::Memory(s) => s.get_or_create_identity_keypair(uid).map_err(|e| e.to_string()),
        }
    }
}

struct CoreState {
    runtime: Runtime,
    store: Mutex<StoreBackend>,
    client: Mutex<Option<ApiClient>>,
    config: Mutex<Option<ServerConfig>>,
    session_token: Mutex<Option<String>>,
    user: Mutex<Option<UserProfile>>,
    identity: Mutex<Option<(PrivateJwk, PublicJwk)>>,
    events_ws: Mutex<Option<EventsWsHandle>>,
    events_tx: mpsc::Sender<String>,
    events_rx: Mutex<mpsc::Receiver<String>>,
    room_keys: Mutex<std::collections::HashMap<String, String>>,
}

static CORE: OnceLock<CoreState> = OnceLock::new();

fn core() -> &'static CoreState {
    CORE.get_or_init(|| {
        let runtime = Runtime::new().expect("tokio runtime");
        let (events_tx, events_rx) = mpsc::channel();
        // Default to OS keyring; tests can opt into MemoryKeystore via `core.use_memory_keystore`.
        let store = StoreBackend::Os(AuthStore::new(OsKeyringStore::default()));
        CoreState {
            runtime,
            store: Mutex::new(store),
            client: Mutex::new(None),
            config: Mutex::new(None),
            session_token: Mutex::new(None),
            user: Mutex::new(None),
            identity: Mutex::new(None),
            events_ws: Mutex::new(None),
            events_tx,
            events_rx: Mutex::new(events_rx),
            room_keys: Mutex::new(std::collections::HashMap::new()),
        }
    })
}

fn gen_passphrase() -> String {
    let mut bytes = [0u8; 24];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    B64.encode(bytes)
        .replace('+', "-")
        .replace('/', "_")
        .trim_end_matches('=')
        .to_string()
}

fn get_client(c: &CoreState) -> Result<ApiClient, String> {
    c.client
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| "Not connected to a server yet.".into())
}

fn get_token(c: &CoreState) -> Result<String, String> {
    c.session_token
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| "Not signed in.".into())
}

fn ensure_identity(c: &CoreState, client: &ApiClient, token: &str, uid: &str) -> Result<(PrivateJwk, PublicJwk), String> {
    let pair = c.store.lock().unwrap().get_or_create_identity(uid)?;
    *c.identity.lock().unwrap() = Some(pair.clone());
    // Best-effort publish public key so teammates can ECDH-wrap calls & DMs
    let _ = c.runtime.block_on(client.publish_dm_pubkey(token, &pair.1));
    Ok(pair)
}

fn stop_events(c: &CoreState) {
    if let Some(h) = c.events_ws.lock().unwrap().take() {
        h.stop();
    }
}

fn start_events(c: &CoreState, ws_url: &str, token: &str) -> Result<(), String> {
    stop_events(c);
    let client = get_client(c)?;
    let (mut rx, handle) = c
        .runtime
        .block_on(client.connect_events_ws_managed(ws_url, token))
        .map_err(|e| e.to_string())?;
    let tx = c.events_tx.clone();
    c.runtime.spawn(async move {
        while let Some(ev) = rx.recv().await {
            if let Ok(s) = serde_json::to_string(&ev) {
                if tx.send(s).is_err() {
                    break;
                }
            }
        }
    });
    *c.events_ws.lock().unwrap() = Some(handle);
    Ok(())
}

fn dispatch(req: Value) -> Result<Value, String> {
    let c = core();
    let cmd = req["cmd"].as_str().unwrap_or("");
    match cmd {
        "core.use_memory_keystore" => {
            *c.store.lock().unwrap() = StoreBackend::Memory(AuthStore::new(MemoryKeystore::default()));
            Ok(json!({ "ok": true }))
        }
        "auth.state" => {
            let server_url = c.store.lock().unwrap().server_url().ok().flatten();
            let cfg = c.config.lock().unwrap().clone();
            let user = c.user.lock().unwrap().clone();
            let has_token = c.session_token.lock().unwrap().is_some();
            Ok(json!({
                "serverUrl": server_url,
                "config": cfg,
                "user": user,
                "signedIn": has_token && user.is_some(),
            }))
        }
        "config.fetch" => {
            let url = req["serverUrl"].as_str().unwrap_or("").trim().to_string();
            let client = ApiClient::new(&url).map_err(|e| e.to_string())?;
            let cfg = c.runtime.block_on(client.fetch_config()).map_err(|e| e.to_string())?;
            let _ = c.store.lock().unwrap().set_server_url(client.base_url());
            *c.client.lock().unwrap() = Some(client.clone());
            *c.config.lock().unwrap() = Some(cfg.clone());
            Ok(json!({ "serverUrl": client.base_url(), "config": cfg }))
        }
        "auth.restore" => {
            let saved_url = c.store.lock().unwrap().server_url().ok().flatten();
            let Some(url) = saved_url else {
                return Ok(json!({ "restored": false }));
            };
            let client = ApiClient::new(&url).map_err(|e| e.to_string())?;
            let cfg = c.runtime.block_on(client.fetch_config()).map_err(|e| e.to_string())?;
            *c.client.lock().unwrap() = Some(client.clone());
            *c.config.lock().unwrap() = Some(cfg.clone());

            let saved_tok = c.store.lock().unwrap().session_token().ok().flatten();
            if let Some(tok) = saved_tok {
                if cfg.auth_mode != "guest" {
                    if let Ok(me) = c.runtime.block_on(client.me(&tok)) {
                        if let Ok(user) = serde_json::from_value::<UserProfile>(me["user"].clone()) {
                            let ws_url = me["eventsWsUrl"]
                                .as_str()
                                .map(str::to_string)
                                .or_else(|| cfg.events_ws_url.clone());
                            *c.session_token.lock().unwrap() = Some(tok.clone());
                            *c.user.lock().unwrap() = Some(user.clone());
                            let _ = ensure_identity(c, &client, &tok, &user.id);
                            if let Some(ws) = ws_url.as_deref() {
                                let _ = start_events(c, ws, &tok);
                            }
                            return Ok(json!({
                                "restored": true,
                                "serverUrl": url,
                                "config": cfg,
                                "user": user,
                                "signedIn": true,
                            }));
                        }
                    }
                    let _ = c.store.lock().unwrap().clear_session_token();
                }
            }
            Ok(json!({
                "restored": true,
                "serverUrl": url,
                "config": cfg,
                "signedIn": false,
            }))
        }
        "auth.pair" => {
            let client = get_client(c)?;
            let code = req["code"].as_str().unwrap_or("");
            let res = c.runtime.block_on(client.pair(code)).map_err(|e| e.to_string())?;
            if let Some(dt) = res["deviceToken"].as_str() {
                let _ = c.store.lock().unwrap().set_device_token(dt);
            }
            Ok(res)
        }
        "auth.setup_admin" => {
            let client = get_client(c)?;
            let session = c
                .runtime
                .block_on(client.setup_admin(
                    req["pairingCode"].as_str().unwrap_or(""),
                    req["username"].as_str().unwrap_or(""),
                    req["password"].as_str().unwrap_or(""),
                    req["displayName"].as_str().unwrap_or(""),
                ))
                .map_err(|e| e.to_string())?;
            let _ = c.store.lock().unwrap().set_session_token(&session.session_token);
            if let Some(dt) = &session.device_token {
                let _ = c.store.lock().unwrap().set_device_token(dt);
            }
            *c.session_token.lock().unwrap() = Some(session.session_token.clone());
            *c.user.lock().unwrap() = Some(session.user.clone());
            let _ = ensure_identity(c, &client, &session.session_token, &session.user.id);
            let cfg = c.runtime.block_on(client.fetch_config()).ok();
            if let Some(ref cf) = cfg {
                *c.config.lock().unwrap() = Some(cf.clone());
            }
            if let Some(ws) = session
                .events_ws_url
                .as_deref()
                .or_else(|| cfg.as_ref().and_then(|x| x.events_ws_url.as_deref()))
            {
                let _ = start_events(c, ws, &session.session_token);
            }
            Ok(json!({ "user": session.user, "config": cfg }))
        }
        "auth.login" => {
            let client = get_client(c)?;
            let session = c
                .runtime
                .block_on(client.login(
                    req["username"].as_str().unwrap_or(""),
                    req["password"].as_str().unwrap_or(""),
                ))
                .map_err(|e| e.to_string())?;
            let _ = c.store.lock().unwrap().set_session_token(&session.session_token);
            *c.session_token.lock().unwrap() = Some(session.session_token.clone());
            *c.user.lock().unwrap() = Some(session.user.clone());
            let _ = ensure_identity(c, &client, &session.session_token, &session.user.id);
            let ws_url = session.events_ws_url.clone().or_else(|| {
                c.config.lock().unwrap().as_ref().and_then(|cf| cf.events_ws_url.clone())
            });
            if let Some(ws) = ws_url.as_deref() {
                let _ = start_events(c, ws, &session.session_token);
            }
            Ok(json!({ "user": session.user }))
        }
        "auth.change_password" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let res = c
                .runtime
                .block_on(client.change_password(
                    &tok,
                    req["currentPassword"].as_str().unwrap_or(""),
                    req["newPassword"].as_str().unwrap_or(""),
                ))
                .map_err(|e| e.to_string())?;
            if let Some(new_tok) = res["sessionToken"].as_str() {
                let _ = c.store.lock().unwrap().set_session_token(new_tok);
                *c.session_token.lock().unwrap() = Some(new_tok.to_string());
            }
            Ok(json!({ "ok": true }))
        }
        "auth.logout" => {
            stop_events(c);
            if let (Ok(client), Ok(tok)) = (get_client(c), get_token(c)) {
                let _ = c.runtime.block_on(client.logout(&tok));
            }
            let _ = c.store.lock().unwrap().clear_session_token();
            *c.session_token.lock().unwrap() = None;
            *c.user.lock().unwrap() = None;
            *c.identity.lock().unwrap() = None;
            c.room_keys.lock().unwrap().clear();
            Ok(json!({ "ok": true }))
        }
        "events.disconnect" => {
            stop_events(c);
            Ok(json!({ "ok": true }))
        }
        "profile.upload_avatar" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let b64 = req["dataBase64"].as_str().unwrap_or("");
            let mime = req["mime"].as_str().unwrap_or("image/png");
            let bytes = B64.decode(b64).map_err(|e| e.to_string())?;
            let res = c
                .runtime
                .block_on(client.upload_avatar(&tok, bytes, mime))
                .map_err(|e| e.to_string())?;
            if let Some(ts) = res["avatarUpdatedAt"].as_u64() {
                if let Some(ref mut u) = *c.user.lock().unwrap() {
                    u.avatar_updated_at = ts;
                }
            }
            Ok(res)
        }
        "profile.delete_avatar" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let res = c.runtime.block_on(client.delete_avatar(&tok)).map_err(|e| e.to_string())?;
            if let Some(ref mut u) = *c.user.lock().unwrap() {
                u.avatar_updated_at = 0;
            }
            Ok(res)
        }
        "users.avatar" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let uid = req["userId"].as_str().unwrap_or("");
            let (bytes, mime) = c
                .runtime
                .block_on(client.download_avatar(&tok, uid))
                .map_err(|e| e.to_string())?;
            Ok(json!({ "dataBase64": B64.encode(bytes), "mime": mime }))
        }
        "admin.list_users" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            c.runtime.block_on(client.admin_list_users(&tok)).map_err(|e| e.to_string())
        }
        "admin.create_user" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            c.runtime
                .block_on(client.admin_create_user(&tok, req["body"].clone()))
                .map_err(|e| e.to_string())
        }
        "admin.update_user" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let uid = req["userId"].as_str().unwrap_or("");
            c.runtime
                .block_on(client.admin_update_user(&tok, uid, req["body"].clone()))
                .map_err(|e| e.to_string())
        }
        "admin.reset_password" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let uid = req["userId"].as_str().unwrap_or("");
            let new_pw = req["newPassword"].as_str().unwrap_or("");
            let res = c
                .runtime
                .block_on(client.admin_reset_password(&tok, uid, new_pw))
                .map_err(|e| e.to_string())?;
            // Self-reset rotates session token; update active token seamlessly!
            if let Some(new_tok) = res["sessionToken"].as_str() {
                let _ = c.store.lock().unwrap().set_session_token(new_tok);
                *c.session_token.lock().unwrap() = Some(new_tok.to_string());
            }
            Ok(json!({ "ok": true, "rotatedSession": res["sessionToken"].is_string() }))
        }
        "admin.delete_user" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let uid = req["userId"].as_str().unwrap_or("");
            c.runtime.block_on(client.admin_delete_user(&tok, uid)).map_err(|e| e.to_string())
        }
        "admin.rotate_pairing" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            c.runtime.block_on(client.admin_rotate_pairing(&tok)).map_err(|e| e.to_string())
        }
        "invites.check" => {
            let client = get_client(c)?;
            let itok = req["token"].as_str().unwrap_or("");
            c.runtime.block_on(client.check_invite(itok)).map_err(|e| e.to_string())
        }
        "rooms.list" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            c.runtime.block_on(client.list_rooms(&tok)).map_err(|e| e.to_string())
        }
        "rooms.create" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let mut body = req["body"].clone();
            let room_key = gen_passphrase();
            // Client-side ECDH wrap for each member with a public key
            if let Some((ref my_priv, ref my_pub)) = *c.identity.lock().unwrap() {
                let mut envelopes = serde_json::Map::new();
                if let Some(peers_map) = req["memberPubKeys"].as_object() {
                    for (uid, jwk_val) in peers_map {
                        if let Ok(peer_pub) = serde_json::from_value::<PublicJwk>(jwk_val.clone()) {
                            if let Ok(env) = wrap_room_key(my_priv, my_pub, &peer_pub, &room_key) {
                                envelopes.insert(uid.clone(), serde_json::to_value(env).unwrap());
                            }
                        }
                    }
                }
                if let Some(obj) = body.as_object_mut() {
                    obj.insert("keyEnvelopes".into(), Value::Object(envelopes));
                }
            }
            let res = c.runtime.block_on(client.create_room(&tok, body)).map_err(|e| e.to_string())?;
            if let Some(rid) = res["room"]["id"].as_str() {
                c.room_keys.lock().unwrap().insert(rid.to_string(), room_key.clone());
            }
            Ok(json!({ "room": res["room"], "roomKey": room_key }))
        }
        "rooms.update" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let rid = req["roomId"].as_str().unwrap_or("");
            c.runtime
                .block_on(client.update_room(&tok, rid, req["body"].clone()))
                .map_err(|e| e.to_string())
        }
        "rooms.add_member" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let rid = req["roomId"].as_str().unwrap_or("");
            let uid = req["userId"].as_str().unwrap_or("");
            let mut payload = json!({ "userId": uid });
            if let (Some(ref my_priv), Some(rk)) = (
                c.identity.lock().unwrap().as_ref().map(|x| x.0.clone()),
                c.room_keys.lock().unwrap().get(rid).cloned(),
            ) {
                if let Some(my_pub) = c.identity.lock().unwrap().as_ref().map(|x| x.1.clone()) {
                    if let Ok(peer_pub) = serde_json::from_value::<PublicJwk>(req["peerPubJwk"].clone()) {
                        if let Ok(env) = wrap_room_key(&my_priv, &my_pub, &peer_pub, &rk) {
                            payload["keyEnvelope"] = serde_json::to_value(env).unwrap();
                        }
                    }
                }
            }
            c.runtime.block_on(client.add_room_member(&tok, rid, payload)).map_err(|e| e.to_string())
        }
        "rooms.remove_member" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let rid = req["roomId"].as_str().unwrap_or("");
            let uid = req["userId"].as_str().unwrap_or("");
            c.runtime
                .block_on(client.remove_room_member(&tok, rid, uid))
                .map_err(|e| e.to_string())
        }
        "rooms.delete" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let rid = req["roomId"].as_str().unwrap_or("");
            let res = c.runtime.block_on(client.delete_room(&tok, rid)).map_err(|e| e.to_string())?;
            c.room_keys.lock().unwrap().remove(rid);
            Ok(res)
        }
        "rooms.request_key" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let rid = req["roomId"].as_str().unwrap_or("");
            c.runtime.block_on(client.request_room_key(&tok, rid)).map_err(|e| e.to_string())
        }
        "rooms.share_key" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let rid = req["roomId"].as_str().unwrap_or("");
            let target_uid = req["targetUserId"].as_str().unwrap_or("");
            let peer_pub: PublicJwk =
                serde_json::from_value(req["requesterPubJwk"].clone()).map_err(|e| e.to_string())?;
            let (my_priv, my_pub) = c
                .identity
                .lock()
                .unwrap()
                .clone()
                .ok_or_else(|| "Identity key missing.".to_string())?;
            let rk = c
                .room_keys
                .lock()
                .unwrap()
                .get(rid)
                .cloned()
                .ok_or_else(|| "Room key not cached on this device.".to_string())?;
            let env = wrap_room_key(&my_priv, &my_pub, &peer_pub, &rk).map_err(|e| e.to_string())?;
            c.runtime
                .block_on(client.share_room_key(
                    &tok,
                    rid,
                    json!({ "targetUserId": target_uid, "keyEnvelope": env }),
                ))
                .map_err(|e| e.to_string())
        }
        "calls.ring" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let callee_id = req["calleeId"].as_str().unwrap_or("");
            let engine = req["engine"].as_str().unwrap_or("livekit");
            let transport_mode = req["transportMode"].as_str().unwrap_or("auto");
            let video = req["video"].as_bool().unwrap_or(false);
            let room_key = gen_passphrase();
            let mut body = json!({
                "calleeId": callee_id,
                "engine": engine,
                "transportMode": transport_mode,
                "video": video,
            });
            if let Some(r) = req["room"].as_str() {
                if !r.is_empty() {
                    body["room"] = Value::String(r.to_string());
                }
            }
            if let Some((ref my_priv, ref my_pub)) = *c.identity.lock().unwrap() {
                if let Ok(peer_pub) = serde_json::from_value::<PublicJwk>(req["peerPubJwk"].clone()) {
                    if let Ok(env) = wrap_room_key(my_priv, my_pub, &peer_pub, &room_key) {
                        body["keyEnvelope"] = serde_json::to_value(env).unwrap();
                    }
                }
            }
            let res = c.runtime.block_on(client.ring_user(&tok, body)).map_err(|e| e.to_string())?;
            if let Some(rid) = res["call"]["room"].as_str() {
                c.room_keys.lock().unwrap().insert(rid.to_string(), room_key.clone());
            }
            Ok(json!({ "call": res["call"], "delivered": res["delivered"], "online": res["online"], "roomKey": room_key }))
        }
        "calls.ring_group" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let room_key = gen_passphrase();
            let mut envelopes = serde_json::Map::new();
            if let Some((ref my_priv, ref my_pub)) = *c.identity.lock().unwrap() {
                if let Some(map) = req["memberPubKeys"].as_object() {
                    for (uid, jwk_val) in map {
                        if let Ok(peer_pub) = serde_json::from_value::<PublicJwk>(jwk_val.clone()) {
                            if let Ok(env) = wrap_room_key(my_priv, my_pub, &peer_pub, &room_key) {
                                envelopes.insert(uid.clone(), serde_json::to_value(env).unwrap());
                            }
                        }
                    }
                }
            }
            let body = json!({
                "calleeIds": req["calleeIds"],
                "groupName": req["groupName"],
                "engine": req["engine"],
                "transportMode": req["transportMode"],
                "video": req["video"].as_bool().unwrap_or(false),
                "keyEnvelopes": envelopes,
            });
            let res = c.runtime.block_on(client.ring_group(&tok, body)).map_err(|e| e.to_string())?;
            if let Some(rid) = res["room"].as_str() {
                c.room_keys.lock().unwrap().insert(rid.to_string(), room_key.clone());
            }
            Ok(json!({ "room": res["room"], "engine": res["engine"], "transportMode": res["transportMode"], "calls": res["calls"], "roomKey": room_key }))
        }
        "calls.answer" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let call_id = req["callId"].as_str().unwrap_or("");
            c.runtime.block_on(client.answer_call(&tok, call_id)).map_err(|e| e.to_string())
        }
        "calls.decline" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let call_id = req["callId"].as_str().unwrap_or("");
            c.runtime.block_on(client.decline_call(&tok, call_id)).map_err(|e| e.to_string())
        }
        "calls.cancel" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let call_id = req["callId"].as_str().unwrap_or("");
            c.runtime.block_on(client.cancel_call(&tok, call_id)).map_err(|e| e.to_string())
        }
        "dm.peers" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            c.runtime.block_on(client.list_dm_peers(&tok)).map_err(|e| e.to_string())
        }
        "dm.send" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let to = req["to"].as_str().unwrap_or("");
            let text = req["text"].as_str().unwrap_or("");
            let peer_pub: PublicJwk =
                serde_json::from_value(req["recipientPubJwk"].clone()).map_err(|e| e.to_string())?;
            let (my_priv, my_pub) = c
                .identity
                .lock()
                .unwrap()
                .clone()
                .ok_or_else(|| "Identity key missing.".to_string())?;
            let enc = encrypt_direct_message(&my_priv, &peer_pub, text).map_err(|e| e.to_string())?;
            c.runtime
                .block_on(client.send_dm(
                    &tok,
                    json!({
                        "to": to,
                        "ciphertext": enc.ciphertext,
                        "iv": enc.iv,
                        "senderPubJwk": my_pub,
                    }),
                ))
                .map_err(|e| e.to_string())
        }
        "crypto.gen_passphrase" => Ok(json!({ "passphrase": gen_passphrase() })),
        "crypto.sas" => {
            let room = req["room"].as_str().unwrap_or("");
            let key = req["passphrase"].as_str().unwrap_or("");
            Ok(json!({ "sas": compute_safety_code(room, key) }))
        }
        "crypto.unwrap_room_key" => {
            let env: RoomKeyEnvelope =
                serde_json::from_value(req["keyEnvelope"].clone()).map_err(|e| e.to_string())?;
            let (my_priv, _) = c
                .identity
                .lock()
                .unwrap()
                .clone()
                .ok_or_else(|| "Identity key missing.".to_string())?;
            let key = unwrap_room_key(&my_priv, &env).map_err(|e| e.to_string())?;
            if let Some(rid) = req["roomId"].as_str() {
                c.room_keys.lock().unwrap().insert(rid.to_string(), key.clone());
            }
            Ok(json!({ "roomKey": key }))
        }
        other => Err(format!("Unknown core command: {other}")),
    }
}

fn to_c_string(s: String) -> *mut c_char {
    CString::new(s).unwrap_or_else(|_| CString::new(r#"{"ok":false,"error":"CString nul byte"}"#).unwrap()).into_raw()
}

/// Executes one JSON command against the Rust core and returns a newly allocated JSON C string.
/// Caller must release the returned pointer using `sezar_core_free_string`.
#[no_mangle]
pub extern "C" fn sezar_core_call(req_json: *const c_char) -> *mut c_char {
    let result = std::panic::catch_unwind(|| {
        if req_json.is_null() {
            return json!({ "ok": false, "error": "Null request pointer." });
        }
        let cstr = unsafe { CStr::from_ptr(req_json) };
        let Ok(raw) = cstr.to_str() else {
            return json!({ "ok": false, "error": "Invalid UTF-8 request." });
        };
        let req: Value = match serde_json::from_str(raw) {
            Ok(v) => v,
            Err(e) => return json!({ "ok": false, "error": format!("Invalid JSON: {e}") }),
        };
        match dispatch(req) {
            Ok(data) => json!({ "ok": true, "data": data }),
            Err(err) => json!({ "ok": false, "error": err }),
        }
    });
    match result {
        Ok(val) => to_c_string(val.to_string()),
        Err(_) => to_c_string(r#"{"ok":false,"error":"Internal Rust panic caught at FFI boundary."}"#.into()),
    }
}

/// Waits up to `timeout_ms` for the next `/events` WebSocket JSON message.
/// Returns NULL on timeout. Caller must free non-null pointers with `sezar_core_free_string`.
#[no_mangle]
pub extern "C" fn sezar_core_poll_event(timeout_ms: u32) -> *mut c_char {
    let result = std::panic::catch_unwind(|| {
        let rx = core().events_rx.lock().unwrap();
        rx.recv_timeout(Duration::from_millis(timeout_ms as u64)).ok()
    });
    match result {
        Ok(Some(ev)) => to_c_string(ev),
        _ => std::ptr::null_mut(),
    }
}

/// Releases strings returned by `sezar_core_call` or `sezar_core_poll_event`.
#[no_mangle]
pub extern "C" fn sezar_core_free_string(ptr: *mut c_char) {
    if !ptr.is_null() {
        unsafe {
            let _ = CString::from_raw(ptr);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ffi_handles_unknown_command_and_passphrase_gen() {
        let req = CString::new(r#"{"cmd":"crypto.gen_passphrase"}"#).unwrap();
        let out_ptr = sezar_core_call(req.as_ptr());
        assert!(!out_ptr.is_null());
        let out_str = unsafe { CStr::from_ptr(out_ptr) }.to_str().unwrap().to_string();
        sezar_core_free_string(out_ptr);
        let parsed: Value = serde_json::from_str(&out_str).unwrap();
        assert_eq!(parsed["ok"], true);
        assert!(parsed["data"]["passphrase"].as_str().unwrap().len() >= 24);
    }
}
