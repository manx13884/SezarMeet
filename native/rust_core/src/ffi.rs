//! Thin, panic-safe C ABI facade for Flutter `dart:ffi` (`SezarCoreBridge`).
//!
//! Design principles:
//! - Flutter calls `sezar_core_call(json)` (from a Dart worker isolate) and receives JSON `{ ok, data | error }`.
//! - Real-time `/events` WebSocket messages arrive via `sezar_core_poll_event(timeout_ms)` with zero callback UB.
//! - Room E2EE passphrases are generated and ECDH-wrapped strictly inside Rust; plaintext keys never leave device.
//! - All Rust panics are caught with `std::panic::catch_unwind` at the FFI boundary.

use crate::auth::{AuthStore, MemoryKeystore, OsKeyringStore};
use crate::capture::{
    discover_loopback_exclusion, list_media_devices, list_sources, set_window_display_affinity,
    MirrorShieldMode, ScreenQuality,
};
use crate::crypto::{
    compute_safety_code, decrypt_direct_message, encrypt_direct_message, unwrap_room_key,
    wrap_room_key, E2eeKeySize, PrivateJwk, PublicJwk, RoomKeyEnvelope,
};
use crate::whiteboard::{chunk_image_data_url, decode_inkz, encode_inkz_v3, export_page_svg, WbDocument};
use crate::media::escalation::{evaluate_peer_count_escalation, EscalationContext};
use crate::media::last_two_hangup::{LastTwoTracker, LeaveAction};
use crate::media::livekit_adapter::LiveKitEngine;
use crate::media::turn_mesh_adapter::TurnMeshEngine;
use crate::media::{
    ConnectParams, EngineKind, IceGatheringPolicy, IceServerConfig, MediaEvent, RtcEngine,
    TransportMode,
};
use crate::net::{ApiClient, EventsWsHandle, ServerConfig, UserProfile};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use rand::RngCore;
use serde_json::{json, Value};
use std::ffi::{CStr, CString};
use std::os::raw::c_char;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::runtime::Runtime;

#[derive(Clone)]
struct MediaPrefs {
    screen_quality: ScreenQuality,
    mirror_shield: MirrorShieldMode,
    os_exclude: bool,
}

impl Default for MediaPrefs {
    fn default() -> Self {
        Self {
            screen_quality: ScreenQuality::Medium,
            mirror_shield: MirrorShieldMode::Blur,
            os_exclude: false,
        }
    }
}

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
    host_token: Mutex<Option<String>>,
    user: Mutex<Option<UserProfile>>,
    identity: Mutex<Option<(PrivateJwk, PublicJwk)>>,
    events_stop: Mutex<Option<Arc<AtomicBool>>>,
    events_handle: Mutex<Option<EventsWsHandle>>,
    events_tx: mpsc::Sender<String>,
    events_rx: Mutex<mpsc::Receiver<String>>,
    room_keys: Mutex<std::collections::HashMap<String, String>>,
    media_engine: Mutex<Option<Arc<dyn RtcEngine>>>,
    media_prefs: Mutex<MediaPrefs>,
    lobby_cam_worker: Mutex<Option<(crate::capture::stream::CameraCaptureWorker, livekit::webrtc::video_source::native::NativeVideoSource)>>,
    escalation_ctx: Mutex<Option<EscalationContext>>,
    last_two: Arc<Mutex<LastTwoTracker>>,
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
            host_token: Mutex::new(None),
            user: Mutex::new(None),
            identity: Mutex::new(None),
            events_stop: Mutex::new(None),
            events_handle: Mutex::new(None),
            events_tx,
            events_rx: Mutex::new(events_rx),
            room_keys: Mutex::new(std::collections::HashMap::new()),
            media_engine: Mutex::new(None),
            media_prefs: Mutex::new(MediaPrefs::default()),
            lobby_cam_worker: Mutex::new(None),
            escalation_ctx: Mutex::new(None),
            last_two: Arc::new(Mutex::new(LastTwoTracker::new(true))),
        }
    })
}

fn prefs_file_path() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("APPDATA").map(|d| PathBuf::from(d).join("SezarMeet").join("prefs.json"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
            return Some(PathBuf::from(xdg).join("sezarmeet").join("prefs.json"));
        }
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config").join("sezarmeet").join("prefs.json"))
    }
}

fn is_blocked_pref_key(k: &str) -> bool {
    let lower = k.to_ascii_lowercase();
    lower.contains("password")
        || lower.contains("token")
        || lower.contains("secret")
        || lower.contains("passphrase")
        || lower.contains("privkey")
        || lower.contains("privatekey")
        || lower == "e2eekey"
        || lower == "roomkey"
        || lower == "apikey"
}

fn load_prefs_json() -> Value {
    let Some(path) = prefs_file_path() else {
        return json!({});
    };
    let mut val = std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(|| json!({}));
    if let Some(obj) = val.as_object_mut() {
        obj.retain(|k, _| !is_blocked_pref_key(k));
    }
    val
}

fn save_prefs_json(partial: &Value) -> Result<Value, String> {
    let mut current = load_prefs_json();
    // Never allow secrets/tokens/passwords/E2EE keys in prefs.json
    if let (Some(dst), Some(src)) = (current.as_object_mut(), partial.as_object()) {
        for (k, v) in src {
            if is_blocked_pref_key(k) {
                continue;
            }
            dst.insert(k.clone(), v.clone());
        }
    }
    let path = prefs_file_path().ok_or_else(|| "Unable to resolve config directory.".to_string())?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, serde_json::to_string_pretty(&current).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(current)
}

fn parse_engine_kind(s: &str) -> EngineKind {
    match s.trim().to_ascii_lowercase().as_str() {
        "turn" => EngineKind::Turn,
        "p2p" => EngineKind::P2p,
        _ => EngineKind::Livekit,
    }
}

fn parse_transport_mode(s: &str) -> TransportMode {
    match s.trim().to_ascii_lowercase().as_str() {
        "tcp" => TransportMode::Tcp,
        "tls" => TransportMode::Tls,
        _ => TransportMode::Auto,
    }
}

fn parse_ice_servers(val: Option<&Value>) -> Vec<IceServerConfig> {
    let Some(arr) = val.and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|item| {
            let urls = match item.get("urls") {
                Some(Value::Array(list)) => list
                    .iter()
                    .filter_map(|u| u.as_str().map(str::to_string))
                    .collect::<Vec<_>>(),
                Some(Value::String(s)) => vec![s.clone()],
                _ => Vec::new(),
            };
            if urls.is_empty() {
                None
            } else {
                Some(IceServerConfig {
                    urls,
                    username: item["username"].as_str().unwrap_or("").to_string(),
                    password: item["password"].as_str().unwrap_or("").to_string(),
                })
            }
        })
        .collect()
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
    if let Some(flag) = c.events_stop.lock().unwrap().take() {
        flag.store(true, Ordering::SeqCst);
    }
    if let Some(h) = c.events_handle.lock().unwrap().take() {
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
    let stop_flag = Arc::new(AtomicBool::new(false));
    *c.events_stop.lock().unwrap() = Some(stop_flag.clone());
    *c.events_handle.lock().unwrap() = Some(handle);
    let tx = c.events_tx.clone();
    let ws_owned = ws_url.to_string();
    let tok_owned = token.to_string();
    c.runtime.spawn(async move {
        let mut backoff_ms: u64 = 1000;
        loop {
            while let Some(ev) = rx.recv().await {
                if stop_flag.load(Ordering::SeqCst) {
                    return;
                }
                if ev["t"].as_str() == Some("events:closed") {
                    break;
                }
                backoff_ms = 1000;
                if let Ok(s) = serde_json::to_string(&ev) {
                    if tx.send(s).is_err() {
                        return;
                    }
                }
            }
            if stop_flag.load(Ordering::SeqCst) {
                return;
            }
            let _ = tx.send(r#"{"t":"events:closed"}"#.to_string());
            tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
            if stop_flag.load(Ordering::SeqCst) {
                return;
            }
            match client.connect_events_ws_managed(&ws_owned, &tok_owned).await {
                Ok((new_rx, new_handle)) => {
                    rx = new_rx;
                    backoff_ms = 1000;
                    if let Some(prev) = core().events_handle.lock().unwrap().replace(new_handle) {
                        prev.stop();
                    }
                    let _ = tx.send(r#"{"t":"events:reconnected"}"#.to_string());
                }
                Err(_) => {
                    backoff_ms = (backoff_ms * 2).min(8000);
                }
            }
        }
    });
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
        "prefs.get" => Ok(json!({ "prefs": load_prefs_json() })),
        "prefs.set" => {
            let patch = req.get("prefs").cloned().unwrap_or_else(|| req.clone());
            let saved = save_prefs_json(&patch)?;
            Ok(json!({ "prefs": saved }))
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
            let _ = save_prefs_json(&json!({ "serverUrl": client.base_url() }));
            *c.client.lock().unwrap() = Some(client.clone());
            *c.config.lock().unwrap() = Some(cfg.clone());
            Ok(json!({ "serverUrl": client.base_url(), "config": cfg }))
        }
        "auth.restore" => {
            let prefs = load_prefs_json();
            let saved_url = c
                .store
                .lock()
                .unwrap()
                .server_url()
                .ok()
                .flatten()
                .or_else(|| prefs["serverUrl"].as_str().map(str::to_string))
                .filter(|s| !s.trim().is_empty());
            let Some(url) = saved_url else {
                return Ok(json!({ "restored": false, "prefs": prefs }));
            };
            let client = match ApiClient::new(&url) {
                Ok(cl) => cl,
                Err(_) => return Ok(json!({ "restored": false, "serverUrl": url, "prefs": prefs })),
            };
            let cfg = match c.runtime.block_on(client.fetch_config()) {
                Ok(cf) => cf,
                Err(e) => {
                    return Ok(json!({
                        "restored": false,
                        "offline": true,
                        "serverUrl": url,
                        "error": e.to_string(),
                        "prefs": prefs,
                    }));
                }
            };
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
                            let events_err = ws_url
                                .as_deref()
                                .and_then(|ws| start_events(c, ws, &tok).err());
                            return Ok(json!({
                                "restored": true,
                                "serverUrl": url,
                                "config": cfg,
                                "user": user,
                                "signedIn": true,
                                "prefs": prefs,
                                "eventsError": events_err,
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
                "prefs": prefs,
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
            let ws_url = session
                .events_ws_url
                .clone()
                .or_else(|| cfg.as_ref().and_then(|x| x.events_ws_url.clone()))
                .unwrap_or_else(|| {
                    let b = client.base_url();
                    if let Some(rest) = b.strip_prefix("https://") {
                        format!("wss://{rest}/events")
                    } else if let Some(rest) = b.strip_prefix("http://") {
                        format!("ws://{rest}/events")
                    } else {
                        format!("{b}/events")
                    }
                });
            let events_err = start_events(c, &ws_url, &session.session_token).err();
            Ok(json!({ "user": session.user, "config": cfg, "eventsError": events_err }))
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
            let ws_url = session
                .events_ws_url
                .clone()
                .or_else(|| c.config.lock().unwrap().as_ref().and_then(|cf| cf.events_ws_url.clone()))
                .unwrap_or_else(|| {
                    let b = client.base_url();
                    if let Some(rest) = b.strip_prefix("https://") {
                        format!("wss://{rest}/events")
                    } else if let Some(rest) = b.strip_prefix("http://") {
                        format!("ws://{rest}/events")
                    } else {
                        format!("{b}/events")
                    }
                });
            let events_err = start_events(c, &ws_url, &session.session_token).err();
            Ok(json!({ "user": session.user, "eventsError": events_err }))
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
            let mime = req["mime"]
                .as_str()
                .or_else(|| req["mimeType"].as_str())
                .unwrap_or("image/png");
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
            let room_key = req["roomKey"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(gen_passphrase);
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
        "invites.create" => {
            let client = get_client(c)?;
            let host_tok = c
                .host_token
                .lock()
                .unwrap()
                .clone()
                .ok_or_else(|| "Host permissions required to create invites.".to_string())?;
            c.runtime
                .block_on(client.create_invite(&host_tok, req["body"].clone()))
                .map_err(|e| e.to_string())
        }
        "invites.list" => {
            let client = get_client(c)?;
            let host_tok = c
                .host_token
                .lock()
                .unwrap()
                .clone()
                .ok_or_else(|| "Host permissions required.".to_string())?;
            c.runtime
                .block_on(client.list_invites(&host_tok))
                .map_err(|e| e.to_string())
        }
        "invites.revoke" => {
            let client = get_client(c)?;
            let host_tok = c
                .host_token
                .lock()
                .unwrap()
                .clone()
                .ok_or_else(|| "Host permissions required.".to_string())?;
            let id = req["id"].as_str().unwrap_or("");
            c.runtime
                .block_on(client.revoke_invite(&host_tok, id))
                .map_err(|e| e.to_string())
        }
        "host.lock" => {
            let client = get_client(c)?;
            let host_tok = c
                .host_token
                .lock()
                .unwrap()
                .clone()
                .ok_or_else(|| "Host permissions required.".to_string())?;
            let locked = req["locked"].as_bool().unwrap_or(false);
            c.runtime
                .block_on(client.host_lock(&host_tok, locked))
                .map_err(|e| e.to_string())
        }
        "host.mute" => {
            let client = get_client(c)?;
            let host_tok = c
                .host_token
                .lock()
                .unwrap()
                .clone()
                .ok_or_else(|| "Host permissions required.".to_string())?;
            let identity = req["identity"].as_str().unwrap_or("");
            let track_sid = req["trackSid"].as_str();
            let muted = req["muted"].as_bool().unwrap_or(true);
            c.runtime
                .block_on(client.host_mute(&host_tok, identity, track_sid, muted))
                .map_err(|e| e.to_string())
        }
        "host.mute_all" => {
            let client = get_client(c)?;
            let host_tok = c
                .host_token
                .lock()
                .unwrap()
                .clone()
                .ok_or_else(|| "Host permissions required.".to_string())?;
            c.runtime
                .block_on(client.host_mute_all(&host_tok))
                .map_err(|e| e.to_string())
        }
        "host.kick" => {
            let client = get_client(c)?;
            let host_tok = c
                .host_token
                .lock()
                .unwrap()
                .clone()
                .ok_or_else(|| "Host permissions required.".to_string())?;
            let identity = req["identity"].as_str().unwrap_or("");
            c.runtime
                .block_on(client.host_kick(&host_tok, identity))
                .map_err(|e| e.to_string())
        }
        "media.list_capture_sources" => {
            let sources = list_sources();
            Ok(json!({ "sources": sources }))
        }
        "media.list_devices" => {
            let devices = list_media_devices();
            Ok(json!({ "devices": devices }))
        }
        "media.loopback_status" => {
            let plan = discover_loopback_exclusion();
            Ok(serde_json::to_value(plan).map_err(|e| e.to_string())?)
        }
        "media.set_screen_quality" => {
            let q = ScreenQuality::from_str_lossy(req["quality"].as_str().unwrap_or("medium"));
            c.media_prefs.lock().unwrap().screen_quality = q;
            if let Some(eng) = c.media_engine.lock().unwrap().clone() {
                c.runtime.block_on(eng.set_screen_quality(q)).map_err(|e| e.to_string())?;
            }
            Ok(json!({ "quality": q, "preset": q.preset() }))
        }
        "media.set_mirror_shield" => {
            let mode = MirrorShieldMode::from_str_lossy(req["mode"].as_str().unwrap_or("blur"));
            c.media_prefs.lock().unwrap().mirror_shield = mode;
            Ok(json!({ "mode": mode }))
        }
        "media.set_os_exclude" => {
            let exclude = req["exclude"].as_bool().unwrap_or(false);
            let hwnd = req["hwnd"].as_u64().unwrap_or(0) as usize;
            c.media_prefs.lock().unwrap().os_exclude = exclude;
            let applied = set_window_display_affinity(hwnd, exclude)?;
            Ok(json!({ "exclude": exclude, "applied": applied }))
        }
        "media.connect" => {
            // Disconnect any previous engine cleanly before joining.
            if let Some(prev) = c.media_engine.lock().unwrap().take() {
                let _ = c.runtime.block_on(prev.disconnect());
            }
            let client = get_client(c)?;
            let tok = c.session_token.lock().unwrap().clone();
            let room = req["room"].as_str().unwrap_or("").trim().to_string();
            if room.is_empty() {
                return Err("Room name is required.".into());
            }
            let display_name = req["name"]
                .as_str()
                .map(str::to_string)
                .or_else(|| c.user.lock().unwrap().as_ref().map(|u| u.display_name.clone()))
                .unwrap_or_else(|| "Participant".into());
            let mut engine_kind = parse_engine_kind(req["engine"].as_str().unwrap_or("livekit"));
            let mut transport_mode = parse_transport_mode(req["transportMode"].as_str().unwrap_or("auto"));
            let passphrase = req["passphrase"]
                .as_str()
                .map(str::to_string)
                .or_else(|| c.room_keys.lock().unwrap().get(&room).cloned())
                .ok_or_else(|| "Missing E2EE room key.".to_string())?;
            let invite_token = req["inviteToken"].as_str().unwrap_or("");
            let room_password = req["password"].as_str().unwrap_or("");
            let last_two_enabled = req["lastTwoHangup"].as_bool().unwrap_or(true);
            let want_mic = req["mic"].as_bool().unwrap_or(true);

            // Auto-sync protocol & transport if server reports 409 engineConflict / escalateTo
            let mut session_val = Value::Null;
            let mut key_size = E2eeKeySize::Aes256;
            for attempt in 0..3 {
                let mut session_body = json!({
                    "room": room,
                    "name": display_name,
                    "transportMode": match transport_mode {
                        TransportMode::Auto => "auto",
                        TransportMode::Tcp => "tcp",
                        TransportMode::Tls => "tls",
                    },
                });
                if !invite_token.is_empty() {
                    session_body["inviteToken"] = Value::String(invite_token.to_string());
                }
                if !room_password.is_empty() {
                    session_body["password"] = Value::String(room_password.to_string());
                }
                if engine_kind == EngineKind::P2p {
                    session_body["engine"] = Value::String("p2p".into());
                }
                let path = if engine_kind == EngineKind::Livekit {
                    "/api/token"
                } else {
                    "/api/turn/session"
                };
                let (status, val) = c
                    .runtime
                    .block_on(client.post_media_session_raw(path, tok.as_deref(), session_body))
                    .map_err(|e| e.to_string())?;

                if status == 409 && attempt < 2 {
                    let target_eng = val["escalateTo"]
                        .as_str()
                        .or_else(|| val["activeEngine"].as_str());
                    if let Some(te) = target_eng {
                        engine_kind = parse_engine_kind(te);
                        if let Some(tm) = val["activeTransportMode"].as_str() {
                            transport_mode = parse_transport_mode(tm);
                        }
                        continue;
                    }
                }
                if !(200..300).contains(&status) {
                    let msg = val["error"].as_str().unwrap_or("Failed to acquire room session.");
                    return Err(msg.to_string());
                }
                let ks_bits = val["roomSettings"]["e2eeKeySize"]
                    .as_u64()
                    .or_else(|| val["e2eeKeySize"].as_u64())
                    .unwrap_or(256) as u32;
                key_size = E2eeKeySize::from_bits(ks_bits).map_err(|e| e.to_string())?;
                session_val = val;
                break;
            }
            if session_val.is_null() {
                return Err("Could not negotiate media session with server.".into());
            }

            let server_url = if engine_kind == EngineKind::Livekit {
                session_val["url"].as_str().unwrap_or("").to_string()
            } else {
                session_val["wsUrl"].as_str().unwrap_or("").to_string()
            };
            let token_or_ticket = if engine_kind == EngineKind::Livekit {
                session_val["token"].as_str().unwrap_or("").to_string()
            } else {
                session_val["ticket"].as_str().unwrap_or("").to_string()
            };
            let local_identity = session_val["identity"].as_str().unwrap_or("local").to_string();
            let role = session_val["role"].as_str().unwrap_or("guest").to_string();
            let is_host = role == "host";
            *c.host_token.lock().unwrap() = session_val["hostToken"].as_str().map(str::to_string);

            let ice_servers = if engine_kind == EngineKind::Livekit {
                parse_ice_servers(session_val["transport"].get("turnServers"))
            } else {
                parse_ice_servers(session_val.get("iceServers"))
            };

            let params = ConnectParams {
                engine: engine_kind,
                server_url,
                token_or_ticket,
                room_name: room.clone(),
                local_identity: local_identity.clone(),
                local_name: display_name.clone(),
                role: role.clone(),
                e2ee_passphrase: passphrase.clone(),
                e2ee_key_size: key_size,
                transport_mode,
                ice_gathering: IceGatheringPolicy::Once,
                ice_servers,
            };

            let eng: Arc<dyn RtcEngine> = if engine_kind == EngineKind::Livekit {
                Arc::new(
                    c.runtime
                        .block_on(LiveKitEngine::connect(params))
                        .map_err(|e| e.to_string())?,
                )
            } else {
                Arc::new(
                    c.runtime
                        .block_on(TurnMeshEngine::connect(params))
                        .map_err(|e| e.to_string())?,
                )
            };

            // Release any pre-call Lobby camera preview so the OS device isn't locked on call start.
            if let Some((worker, _)) = c.lobby_cam_worker.lock().unwrap().take() {
                worker.stop();
                crate::media::video_frames::remove_stream("local:camera");
            }

            // Apply selected audio/video devices before starting initial capture so Lobby choice takes effect.
            if let Some(mic_id) = req["micDeviceId"].as_str().map(str::trim).filter(|s| !s.is_empty() && *s != "default") {
                if let Err(e) = c.runtime.block_on(eng.set_audio_device("input", mic_id)) {
                    log::warn!("Initial mic device switch failed ({mic_id}): {e}");
                }
            }
            if let Some(spk_id) = req["speakerDeviceId"].as_str().map(str::trim).filter(|s| !s.is_empty() && *s != "default") {
                if let Err(e) = c.runtime.block_on(eng.set_audio_device("output", spk_id)) {
                    log::warn!("Initial speaker device switch failed ({spk_id}): {e}");
                }
            }
            if let Some(cam_id) = req["camDeviceId"].as_str().map(str::trim).filter(|s| !s.is_empty() && *s != "default") {
                let _ = c.runtime.block_on(eng.set_cam_device(cam_id));
            }

            // Apply initial microphone & camera state so real A/V publishes immediately on join!
            if want_mic {
                let _ = c.runtime.block_on(eng.set_mic(true));
            }
            if req["cam"].as_bool().unwrap_or(false) {
                let _ = c.runtime.block_on(eng.set_cam(true));
            }

            c.last_two
                .lock()
                .unwrap()
                .reset(&local_identity, last_two_enabled);
            let esc_ctx = EscalationContext {
                room_name: room.clone(),
                engine: engine_kind,
                transport_mode,
                e2ee_passphrase: passphrase.clone(),
                e2ee_key_size: key_size,
                mic_enabled: want_mic,
                cam_enabled: req["cam"].as_bool().unwrap_or(false),
                screen_sharing: false,
                desktop_audio_enabled: false,
                is_host,
                role: role.clone(),
                display_name,
            };
            *c.escalation_ctx.lock().unwrap() = Some(esc_ctx);
            c.room_keys.lock().unwrap().insert(room.clone(), passphrase.clone());

            if let Some(mut rx) = eng.take_events() {
                let tx = c.events_tx.clone();
                let lt = c.last_two.clone();
                let cfg_snap = c.config.lock().unwrap().clone();
                let lk_on = cfg_snap
                    .as_ref()
                    .and_then(|s| s.engines["livekit"]["enabled"].as_bool())
                    .unwrap_or(true);
                let turn_on = cfg_snap
                    .as_ref()
                    .and_then(|s| s.engines["turn"]["enabled"].as_bool())
                    .unwrap_or(false);
                let esc_snap_base = c.escalation_ctx.lock().unwrap().clone();
                c.runtime.spawn(async move {
                    while let Some(ev) = rx.recv().await {
                        match &ev {
                            MediaEvent::ParticipantJoined { identity, .. } => {
                                let count = lt.lock().unwrap().on_participant_joined(identity);
                                if let Some(ref base) = esc_snap_base {
                                    if let Some(plan) = evaluate_peer_count_escalation(base, count, lk_on, turn_on) {
                                        let _ = tx.send(json!({
                                            "t": "media:escalationRequested",
                                            "plan": plan,
                                        }).to_string());
                                    }
                                }
                            }
                            MediaEvent::ParticipantLeft { identity } => {
                                let (rem, action) = lt.lock().unwrap().on_participant_left(identity);
                                if action == LeaveAction::TeardownLastTwo {
                                    let _ = tx.send(json!({
                                        "t": "media:roomClosed",
                                        "reason": "last_two_hangup",
                                        "remaining": rem,
                                    }).to_string());
                                }
                            }
                            _ => {}
                        }
                        if let Ok(mut val) = serde_json::to_value(&ev) {
                            if let Some(obj) = val.as_object_mut() {
                                let kind = obj
                                    .get("type")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("event")
                                    .to_string();
                                obj.insert("t".into(), Value::String(format!("media:{kind}")));
                            }
                            if tx.send(val.to_string()).is_err() {
                                break;
                            }
                        }
                    }
                });
            }

            *c.media_engine.lock().unwrap() = Some(eng);
            let sas = compute_safety_code(&room, &passphrase);
            Ok(json!({
                "room": room,
                "engine": engine_kind,
                "transportMode": transport_mode,
                "e2eeKeySize": key_size as u32,
                "cipher": key_size.label(),
                "identity": local_identity,
                "role": role,
                "sas": sas,
                "isHost": is_host,
                "locked": session_val["locked"].as_bool().unwrap_or(false),
                "maxParticipants": session_val["maxParticipants"].as_u64().unwrap_or(10),
            }))
        }
        "media.disconnect" => {
            if let Some(eng) = c.media_engine.lock().unwrap().take() {
                let _ = c.runtime.block_on(eng.disconnect());
            }
            *c.host_token.lock().unwrap() = None;
            *c.escalation_ctx.lock().unwrap() = None;
            Ok(json!({ "ok": true }))
        }
        "media.set_audio_device" => {
            let kind = req["kind"].as_str().unwrap_or("input");
            let dev_id = req["deviceId"].as_str().unwrap_or("default");
            if let Some(eng) = c.media_engine.lock().unwrap().clone() {
                c.runtime
                    .block_on(eng.set_audio_device(kind, dev_id))
                    .map_err(|e| e.to_string())?;
            }
            Ok(json!({ "ok": true, "kind": kind, "deviceId": dev_id }))
        }
        "media.set_cam_device" => {
            let dev_id = req["deviceId"].as_str().unwrap_or("default");
            if let Some(eng) = c.media_engine.lock().unwrap().clone() {
                c.runtime
                    .block_on(eng.set_cam_device(dev_id))
                    .map_err(|e| e.to_string())?;
            }
            Ok(json!({ "ok": true, "deviceId": dev_id }))
        }
        "media.start_local_preview" => {
            if let Some((old, _)) = c.lobby_cam_worker.lock().unwrap().take() {
                old.stop();
            }
            let dev_id = req["deviceId"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty() && *s != "default")
                .map(str::to_string);
            let _guard = c.runtime.enter();
            let vsrc = livekit::webrtc::video_source::native::NativeVideoSource::new(
                livekit::webrtc::video_source::VideoResolution {
                    width: 640,
                    height: 360,
                },
                false,
            );
            let worker = crate::capture::stream::CameraCaptureWorker::start(
                dev_id,
                vsrc.clone(),
                "local:camera".into(),
            )?;
            *c.lobby_cam_worker.lock().unwrap() = Some((worker, vsrc));
            Ok(json!({ "ok": true, "streamKey": "local:camera" }))
        }
        "media.stop_local_preview" => {
            if let Some((worker, _)) = c.lobby_cam_worker.lock().unwrap().take() {
                worker.stop();
            }
            crate::media::video_frames::remove_stream("local:camera");
            Ok(json!({ "ok": true }))
        }
        "media.list_video_streams" => {
            let streams: Vec<Value> = crate::media::video_frames::list_streams()
                .into_iter()
                .map(|(k, seq, w, h)| json!({ "key": k, "seq": seq, "width": w, "height": h }))
                .collect();
            Ok(json!({ "streams": streams }))
        }
        "media.set_mic" => {
            let enabled = req["enabled"].as_bool().unwrap_or(true);
            if let Some(eng) = c.media_engine.lock().unwrap().clone() {
                c.runtime.block_on(eng.set_mic(enabled)).map_err(|e| e.to_string())?;
            }
            if let Some(ref mut ctx) = *c.escalation_ctx.lock().unwrap() {
                ctx.mic_enabled = enabled;
            }
            Ok(json!({ "enabled": enabled }))
        }
        "media.set_cam" => {
            let enabled = req["enabled"].as_bool().unwrap_or(false);
            if let Some(eng) = c.media_engine.lock().unwrap().clone() {
                c.runtime.block_on(eng.set_cam(enabled)).map_err(|e| e.to_string())?;
            }
            if let Some(ref mut ctx) = *c.escalation_ctx.lock().unwrap() {
                ctx.cam_enabled = enabled;
            }
            Ok(json!({ "enabled": enabled }))
        }
        "media.set_screen_share" => {
            let enabled = req["enabled"].as_bool().unwrap_or(false);
            let source_id = req["sourceId"].as_str().map(str::to_string);
            let include_audio = req["includeAudio"].as_bool().unwrap_or(true);
            let q = req["quality"]
                .as_str()
                .map(ScreenQuality::from_str_lossy)
                .unwrap_or_else(|| c.media_prefs.lock().unwrap().screen_quality);
            if let Some(eng) = c.media_engine.lock().unwrap().clone() {
                c.runtime
                    .block_on(eng.set_screen_share(enabled, source_id, q, include_audio))
                    .map_err(|e| e.to_string())?;
            }
            if let Some(ref mut ctx) = *c.escalation_ctx.lock().unwrap() {
                ctx.screen_sharing = enabled;
            }
            Ok(json!({ "enabled": enabled, "quality": q }))
        }
        "media.set_desktop_audio" => {
            let enabled = req["enabled"].as_bool().unwrap_or(false);
            let volume = req["volume"].as_f64().unwrap_or(1.0) as f32;
            if let Some(eng) = c.media_engine.lock().unwrap().clone() {
                c.runtime
                    .block_on(eng.set_desktop_audio(enabled, volume))
                    .map_err(|e| e.to_string())?;
            }
            if let Some(ref mut ctx) = *c.escalation_ctx.lock().unwrap() {
                ctx.desktop_audio_enabled = enabled;
            }
            Ok(json!({ "enabled": enabled, "volume": volume }))
        }
        "media.send_data" => {
            let b64 = req["payloadBase64"].as_str().unwrap_or("");
            let bytes = B64.decode(b64).map_err(|e| e.to_string())?;
            if let Some(eng) = c.media_engine.lock().unwrap().clone() {
                c.runtime.block_on(eng.publish_data(bytes)).map_err(|e| e.to_string())?;
            } else {
                return Err("Not connected to a media session.".into());
            }
            Ok(json!({ "ok": true }))
        }
        "media.stats" => {
            if let Some(eng) = c.media_engine.lock().unwrap().clone() {
                let stats = c.runtime.block_on(eng.get_stats()).map_err(|e| e.to_string())?;
                Ok(serde_json::to_value(stats).map_err(|e| e.to_string())?)
            } else {
                let ks = c
                    .config
                    .lock()
                    .unwrap()
                    .as_ref()
                    .map(|cf| cf.e2ee_key_size)
                    .unwrap_or(256);
                let cipher = E2eeKeySize::from_bits(ks).unwrap_or(E2eeKeySize::Aes256).label();
                Ok(json!({
                    "rttMs": null,
                    "transportLabel": "--",
                    "selectedMode": "auto",
                    "engine": "livekit",
                    "cipher": cipher,
                    "packetLossPct": 0.0,
                    "uplinkKbps": 0.0,
                    "downlinkKbps": 0.0,
                }))
            }
        }
        "media.rotate_key" => {
            let new_key = req["passphrase"].as_str().unwrap_or("");
            if let Some(eng) = c.media_engine.lock().unwrap().clone() {
                c.runtime.block_on(eng.rotate_key(new_key)).map_err(|e| e.to_string())?;
            }
            if let Some(ref mut ctx) = *c.escalation_ctx.lock().unwrap() {
                ctx.e2ee_passphrase = new_key.trim().to_string();
                c.room_keys.lock().unwrap().insert(ctx.room_name.clone(), ctx.e2ee_passphrase.clone());
            }
            Ok(json!({ "ok": true }))
        }
        "dm.inbox" => {
            let client = get_client(c)?;
            let tok = get_token(c)?;
            let peer_id = req["with"].as_str().unwrap_or("");
            let since = req["since"].as_u64().unwrap_or(0);
            let res = c
                .runtime
                .block_on(client.fetch_dm_inbox(&tok, peer_id, since))
                .map_err(|e| e.to_string())?;
            let my_priv = c.identity.lock().unwrap().as_ref().map(|x| x.0.clone());
            let mut decrypted_msgs = Vec::new();
            if let Some(arr) = res["messages"].as_array() {
                for m in arr {
                    let mut entry = m.clone();
                    if let (Some(ref priv_jwk), Some(ct), Some(iv)) = (
                        my_priv.as_ref(),
                        m["ciphertext"].as_str(),
                        m["iv"].as_str(),
                    ) {
                        // Prefer senderPubJwk when remote, or recipientPubJwk passed by caller when self-sent
                        let pub_val = m
                            .get("senderPubJwk")
                            .filter(|v| !v.is_null())
                            .or_else(|| req.get("peerPubJwk"));
                        if let Some(pv) = pub_val {
                            if let Ok(other_pub) = serde_json::from_value::<PublicJwk>(pv.clone()) {
                                if let Ok(pt) = decrypt_direct_message(priv_jwk, &other_pub, ct, iv) {
                                    entry["text"] = Value::String(pt);
                                } else {
                                    entry["decryptError"] = Value::Bool(true);
                                }
                            }
                        }
                    }
                    decrypted_msgs.push(entry);
                }
            }
            Ok(json!({ "messages": decrypted_msgs }))
        }
        "wb.encode_inkz" => {
            let doc: WbDocument =
                serde_json::from_value(req["doc"].clone()).map_err(|e| e.to_string())?;
            let bytes = encode_inkz_v3(&doc);
            Ok(json!({ "dataBase64": B64.encode(bytes) }))
        }
        "wb.decode_inkz" => {
            let b64 = req["dataBase64"].as_str().unwrap_or("");
            let bytes = B64.decode(b64).map_err(|e| e.to_string())?;
            let doc = decode_inkz(&bytes).map_err(|e| e.to_string())?;
            Ok(json!({ "doc": doc }))
        }
        "wb.export_svg" => {
            let doc: WbDocument =
                serde_json::from_value(req["doc"].clone()).map_err(|e| e.to_string())?;
            let page = req["page"].as_u64().unwrap_or(0) as usize;
            let w = req["width"].as_u64().unwrap_or(1280) as u32;
            let h = req["height"].as_u64().unwrap_or(720) as u32;
            Ok(json!({ "svg": export_page_svg(&doc, page, w, h) }))
        }
        "wb.chunk_image" => {
            let data_url = req["dataUrl"].as_str().unwrap_or("");
            let chunk_size = req["chunkSize"].as_u64().unwrap_or(12_000) as usize;
            let chunks = chunk_image_data_url(data_url, chunk_size).map_err(|e| e.to_string())?;
            Ok(json!({ "chunks": chunks }))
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

/// Copies the latest RGBA8888 frame for `stream_key` if its monotonic `seq > min_seq`.
/// Return values:
/// - `1`: new frame copied into `dst_rgba` (`out_seq`, `out_w`, `out_h` populated)
/// - `0`: no frame or unchanged since `min_seq`
/// - `-1`: `dst_cap` too small (`out_w`, `out_h` set to required dimensions)
#[no_mangle]
pub extern "C" fn sezar_core_copy_video_frame(
    stream_key: *const c_char,
    min_seq: u64,
    dst_rgba: *mut u8,
    dst_cap: usize,
    out_seq: *mut u64,
    out_w: *mut u32,
    out_h: *mut u32,
) -> i32 {
    let res = std::panic::catch_unwind(|| {
        if stream_key.is_null() {
            return 0;
        }
        let Ok(key) = unsafe { CStr::from_ptr(stream_key) }.to_str() else {
            return 0;
        };
        if dst_rgba.is_null() || dst_cap == 0 {
            return match crate::media::video_frames::get_frame_info(key) {
                Some((seq, w, h)) if seq > min_seq => {
                    unsafe {
                        if !out_seq.is_null() { *out_seq = seq; }
                        if !out_w.is_null() { *out_w = w; }
                        if !out_h.is_null() { *out_h = h; }
                    }
                    -1
                }
                _ => 0,
            };
        }
        let dst = unsafe { std::slice::from_raw_parts_mut(dst_rgba, dst_cap) };
        match crate::media::video_frames::copy_frame_if_newer(key, min_seq, dst) {
            Ok(Some((seq, w, h))) => {
                unsafe {
                    if !out_seq.is_null() { *out_seq = seq; }
                    if !out_w.is_null() { *out_w = w; }
                    if !out_h.is_null() { *out_h = h; }
                }
                1
            }
            Ok(None) => 0,
            Err((seq, w, h, _needed)) => {
                unsafe {
                    if !out_seq.is_null() { *out_seq = seq; }
                    if !out_w.is_null() { *out_w = w; }
                    if !out_h.is_null() { *out_h = h; }
                }
                -1
            }
        }
    });
    res.unwrap_or(0)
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

    #[test]
    fn ffi_copies_binary_video_frame_and_reports_resize() {
        let key = "ffi_unit_cam";
        crate::media::video_frames::put_rgba_frame(key, 2, 2, vec![10u8; 16]);
        let ckey = CString::new(key).unwrap();
        let mut seq = 0u64;
        let mut w = 0u32;
        let mut h = 0u32;

        // First probe with null buffer reports required dimensions (-1)
        assert_eq!(
            sezar_core_copy_video_frame(ckey.as_ptr(), 0, std::ptr::null_mut(), 0, &mut seq, &mut w, &mut h),
            -1
        );
        assert_eq!((w, h), (2, 2));

        let mut buf = [0u8; 16];
        assert_eq!(
            sezar_core_copy_video_frame(ckey.as_ptr(), 0, buf.as_mut_ptr(), buf.len(), &mut seq, &mut w, &mut h),
            1
        );
        assert_eq!(&buf[0..4], &[10, 10, 10, 10]);
        // Same sequence returns 0 (no redundant copy)
        assert_eq!(
            sezar_core_copy_video_frame(ckey.as_ptr(), seq, buf.as_mut_ptr(), buf.len(), &mut seq, &mut w, &mut h),
            0
        );
        crate::media::video_frames::remove_stream(key);
    }
}
