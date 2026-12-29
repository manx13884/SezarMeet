//! Zero-knowledge WebRTC Mesh engine over isolated `/turn-rtc` signaling (`TURN` max 3 peers
//! & optional `P2P 1:1` direct STUN-only mode).
//!
//! Uses `livekit::webrtc` (`libwebrtc 0.5.2`) directly — zero duplicate crate dependency or fork!
//! Exact parity with `app/public/js/turn-room.js`:
//! - Data channel envelope: `{"v":2,"iv":"<b64>","ct":"<b64>"}` encrypted with PBKDF2-SHA256
//!   (`turn-e2ee-v2:<room>`, 100k iters, `AES-128-GCM` or `AES-256-GCM`).
//! - Perfect Negotiation (`polite = local_id < peer_id`) avoiding offer glare.
//! - TCP-mode UDP candidate stripping + 15-second ICE watchdog firing clear firewall errors.
//! - Emits `MediaEvent::EscalationRequested` when server sends `room:escalate` (e.g. 4th peer).

use crate::capture::ScreenQuality;
use crate::crypto::{aes_gcm_decrypt, aes_gcm_encrypt_with_iv, derive_turn_room_key, E2eeKeySize, MIN_KEY_LENGTH};
use crate::media::transport::{
    classify_network_error, filter_turn_ice_servers, get_bitrate_tier, is_udp_only_candidate,
    strip_udp_candidates_from_sdp, IcePolicy,
};
use crate::media::{
    ConnectParams, EngineKind, IceGatheringPolicy, MediaError, MediaEvent, MediaStatsSnapshot,
    RtcEngine, TransportMode,
};
use async_trait::async_trait;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use livekit::webrtc::data_channel::{DataChannel, DataChannelInit, DataChannelState};
use livekit::webrtc::ice_candidate::IceCandidate;
use livekit::webrtc::peer_connection::{
    AnswerOptions, IceConnectionState, OfferOptions, PeerConnection, SignalingState,
};
use livekit::webrtc::peer_connection_factory::{
    ContinualGatheringPolicy, IceServer, IceTransportsType, PeerConnectionFactory, RtcConfiguration,
};
use livekit::webrtc::rtp_transceiver::{RtpTransceiverDirection, RtpTransceiverInit};
use livekit::webrtc::session_description::{SdpType, SessionDescription};
use livekit::webrtc::MediaType;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, Mutex};
use tokio_tungstenite::{connect_async, tungstenite::Message};
use url::Url;
use zeroize::Zeroizing;

#[derive(Debug, Serialize, Deserialize)]
struct WireFrame {
    v: u8,
    iv: String,
    ct: String,
}

/// Encrypts a JSON envelope into the exact `turn-room.js` wire format (`{ v: 2, iv, ct }`).
pub fn encrypt_turn_envelope(raw_key: &[u8], envelope: &Value) -> Result<String, MediaError> {
    let mut iv = [0u8; 12];
    rand::rngs::OsRng.fill_bytes(&mut iv);
    let plaintext = serde_json::to_vec(envelope).map_err(|e| MediaError::E2eeFailed(e.to_string()))?;
    let ct = aes_gcm_encrypt_with_iv(raw_key, &iv, &plaintext)
        .map_err(|e| MediaError::E2eeFailed(e.to_string()))?;
    let frame = WireFrame {
        v: 2,
        iv: B64.encode(iv),
        ct: B64.encode(ct),
    };
    serde_json::to_string(&frame).map_err(|e| MediaError::E2eeFailed(e.to_string()))
}

/// Decrypts a `turn-room.js` wire frame back into its JSON envelope (`k: "app" | "meta"`).
pub fn decrypt_turn_envelope(raw_key: &[u8], wire_json: &str) -> Result<Value, MediaError> {
    let frame: WireFrame =
        serde_json::from_str(wire_json).map_err(|e| MediaError::E2eeFailed(e.to_string()))?;
    let iv = B64
        .decode(&frame.iv)
        .map_err(|e| MediaError::E2eeFailed(e.to_string()))?;
    let ct = B64
        .decode(&frame.ct)
        .map_err(|e| MediaError::E2eeFailed(e.to_string()))?;
    let pt = aes_gcm_decrypt(raw_key, &iv, &ct)
        .map_err(|e| MediaError::E2eeFailed(e.to_string()))?;
    serde_json::from_slice(&pt).map_err(|e| MediaError::E2eeFailed(e.to_string()))
}

struct MeshPeer {
    pc: PeerConnection,
    dc: Option<DataChannel>,
    polite: bool,
    pending_ice: Vec<(String, i32, String)>,
    reported_ice_error: bool,
}

struct MeshInner {
    engine: EngineKind,
    transport_mode: TransportMode,
    room_name: String,
    local_id: String,
    ice_gathering: IceGatheringPolicy,
    rtc_servers: Vec<IceServer>,
    ice_policy: IceTransportsType,
    raw_key: Zeroizing<Vec<u8>>,
    pcf: PeerConnectionFactory,
    peers: HashMap<String, MeshPeer>,
    ws_tx: mpsc::UnboundedSender<String>,
    events_tx: mpsc::Sender<MediaEvent>,
    mic_enabled: bool,
    cam_enabled: bool,
    screen_enabled: bool,
    screen_quality: ScreenQuality,
    desktop_audio: (bool, f32),
}

impl MeshInner {
    fn ws_send(&self, val: Value) {
        let _ = self.ws_tx.send(val.to_string());
    }

    fn broadcast_meta(&self, target_peer: Option<&str>) {
        let mut tracks = Vec::new();
        if self.mic_enabled {
            tracks.push(json!({ "id": "local-mic", "source": "microphone", "muted": false }));
        }
        if self.cam_enabled {
            tracks.push(json!({ "id": "local-cam", "source": "camera", "muted": false }));
        }
        if self.screen_enabled {
            tracks.push(json!({ "id": "local-screen", "source": "screen_share", "muted": false }));
        }
        if self.desktop_audio.0 {
            tracks.push(json!({ "id": "local-desktop-audio", "source": "screen_share_audio", "muted": false }));
        }
        let env = json!({ "k": "meta", "tracks": tracks });
        let Ok(wire) = encrypt_turn_envelope(&self.raw_key, &env) else {
            return;
        };
        for (pid, p) in &self.peers {
            if let Some(t) = target_peer {
                if pid != t {
                    continue;
                }
            }
            if let Some(dc) = &p.dc {
                if dc.state() == DataChannelState::Open {
                    let _ = dc.send(wire.as_bytes(), false);
                }
            }
        }
    }
}

/// TURN Mesh / P2P 1:1 WebRTC engine implementing `RtcEngine`.
pub struct TurnMeshEngine {
    inner: Arc<Mutex<MeshInner>>,
    engine: EngineKind,
    transport_mode: TransportMode,
    key_size: E2eeKeySize,
    events_rx: Mutex<Option<mpsc::Receiver<MediaEvent>>>,
}

impl TurnMeshEngine {
    pub async fn connect(params: ConnectParams) -> Result<Self, MediaError> {
        let clean_key = params.e2ee_passphrase.trim();
        if clean_key.len() < MIN_KEY_LENGTH {
            return Err(MediaError::E2eeFailed(format!(
                "E2EE key must be at least {MIN_KEY_LENGTH} characters."
            )));
        }

        let mut ws_url = Url::parse(&params.server_url)
            .map_err(|e| MediaError::InvalidConfig(format!("Invalid TURN WS URL: {e}")))?;
        ws_url
            .query_pairs_mut()
            .append_pair("ticket", &params.token_or_ticket);

        let (ws_stream, _) = connect_async(ws_url.as_str()).await.map_err(|e| {
            MediaError::ConnectFailed(classify_network_error(
                &e.to_string(),
                params.engine,
                params.transport_mode,
            ))
        })?;

        let raw_key = derive_turn_room_key(&params.room_name, clean_key, params.e2ee_key_size);
        let filtered = filter_turn_ice_servers(
            &params.ice_servers,
            params.transport_mode,
            params.engine,
        );
        let rtc_servers: Vec<IceServer> = filtered
            .ice_servers
            .into_iter()
            .map(|s| IceServer {
                urls: s.urls,
                username: s.username,
                password: s.password,
            })
            .collect();
        let ice_policy = match filtered.ice_transport_policy {
            IcePolicy::Relay => IceTransportsType::Relay,
            IcePolicy::All => IceTransportsType::All,
        };

        let (events_tx, events_rx) = mpsc::channel(256);
        let (ws_out_tx, mut ws_out_rx) = mpsc::unbounded_channel::<String>();

        let inner = Arc::new(Mutex::new(MeshInner {
            engine: params.engine,
            transport_mode: params.transport_mode,
            room_name: params.room_name.clone(),
            local_id: params.local_identity.clone(),
            ice_gathering: params.ice_gathering,
            rtc_servers,
            ice_policy,
            raw_key,
            pcf: PeerConnectionFactory::default(),
            peers: HashMap::new(),
            ws_tx: ws_out_tx,
            events_tx: events_tx.clone(),
            mic_enabled: false,
            cam_enabled: false,
            screen_enabled: false,
            screen_quality: ScreenQuality::Medium,
            desktop_audio: (false, 1.0),
        }));

        let (mut write, mut read) = ws_stream.split();
        tokio::spawn(async move {
            while let Some(txt) = ws_out_rx.recv().await {
                if write.send(Message::Text(txt.into())).await.is_err() {
                    break;
                }
            }
        });

        let inner_rx = inner.clone();
        let key_size = params.e2ee_key_size;
        let engine_kind = params.engine;
        let mode = params.transport_mode;
        let used_fallback = filtered.used_fallback_tcp;

        tokio::spawn(async move {
            while let Some(msg) = read.next().await {
                let txt = match msg {
                    Ok(Message::Text(t)) => t.to_string(),
                    Ok(Message::Close(_)) | Err(_) => break,
                    _ => continue,
                };
                let Ok(val) = serde_json::from_str::<Value>(&txt) else {
                    continue;
                };
                let t = val["t"].as_str().unwrap_or("");
                match t {
                    "welcome" => {
                        let my_id = val["id"].as_str().unwrap_or("").to_string();
                        {
                            let mut st = inner_rx.lock().await;
                            if !my_id.is_empty() {
                                st.local_id = my_id.clone();
                            }
                        }
                        let _ = events_tx
                            .send(MediaEvent::Connected {
                                engine: engine_kind,
                                key_size,
                                transport_mode: mode,
                                local_identity: my_id,
                                used_fallback_tcp: used_fallback,
                            })
                            .await;
                        if let Some(peers) = val["peers"].as_array() {
                            for p in peers {
                                if let Some(pid) = p["id"].as_str() {
                                    ensure_mesh_peer(
                                        inner_rx.clone(),
                                        pid.to_string(),
                                        p["name"].as_str().unwrap_or("Participant").to_string(),
                                        p["role"].as_str().unwrap_or("guest").to_string(),
                                        p["uid"].as_str().unwrap_or("").to_string(),
                                    )
                                    .await;
                                }
                            }
                        }
                    }
                    "peer-joined" => {
                        if let Some(p) = val["peer"].as_object() {
                            if let Some(pid) = p.get("id").and_then(|v| v.as_str()) {
                                ensure_mesh_peer(
                                    inner_rx.clone(),
                                    pid.to_string(),
                                    p.get("name").and_then(|v| v.as_str()).unwrap_or("Participant").to_string(),
                                    p.get("role").and_then(|v| v.as_str()).unwrap_or("guest").to_string(),
                                    p.get("uid").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                                )
                                .await;
                            }
                        }
                    }
                    "peer-left" => {
                        if let Some(pid) = val["id"].as_str() {
                            let mut st = inner_rx.lock().await;
                            if let Some(removed) = st.peers.remove(pid) {
                                if let Some(dc) = removed.dc {
                                    dc.close();
                                }
                                removed.pc.close();
                                let _ = st
                                    .events_tx
                                    .send(MediaEvent::ParticipantLeft {
                                        identity: pid.to_string(),
                                    })
                                    .await;
                            }
                        }
                    }
                    "signal" => {
                        if let (Some(from), Some(data)) = (val["from"].as_str(), val.get("data")) {
                            handle_mesh_signal(inner_rx.clone(), from.to_string(), data.clone()).await;
                        }
                    }
                    "room:escalate" => {
                        let target_str = val["targetEngine"].as_str().unwrap_or("livekit");
                        let target = if target_str == "turn" {
                            EngineKind::Turn
                        } else {
                            EngineKind::Livekit
                        };
                        let tmode = match val["transportMode"].as_str() {
                            Some("tcp") => TransportMode::Tcp,
                            Some("tls") => TransportMode::Tls,
                            _ => mode,
                        };
                        let reason = val["reason"]
                            .as_str()
                            .unwrap_or("Room escalated to LiveKit SFU.")
                            .to_string();
                        let _ = events_tx
                            .send(MediaEvent::EscalationRequested {
                                target,
                                transport_mode: tmode,
                                reason,
                            })
                            .await;
                    }
                    "room:closed" => {
                        let reason = val["reason"].as_str().unwrap_or("closed").to_string();
                        let _ = events_tx.send(MediaEvent::RoomClosed { reason }).await;
                        break;
                    }
                    "host-mute" => {
                        let muted = val["muted"].as_bool().unwrap_or(true);
                        let _ = events_tx.send(MediaEvent::HostMuted { muted }).await;
                    }
                    "kicked" => {
                        let _ = events_tx.send(MediaEvent::Kicked).await;
                        break;
                    }
                    _ => {}
                }
            }
            let _ = events_tx
                .send(MediaEvent::Disconnected {
                    reason: "TURN signaling closed".into(),
                })
                .await;
        });

        Ok(Self {
            inner,
            engine: params.engine,
            transport_mode: params.transport_mode,
            key_size: params.e2ee_key_size,
            events_rx: Mutex::new(Some(events_rx)),
        })
    }
}

fn wire_data_channel(inner: Arc<Mutex<MeshInner>>, peer_id: String, dc: DataChannel) {
    let inner_msg = inner.clone();
    let pid_msg = peer_id.clone();
    dc.on_message(Some(Box::new(move |buf| {
        if buf.binary {
            return;
        }
        let Ok(raw_str) = std::str::from_utf8(buf.data) else {
            return;
        };
        let raw_owned = raw_str.to_string();
        let inner_c = inner_msg.clone();
        let pid_c = pid_msg.clone();
        tokio::spawn(async move {
            let (raw_key, tx) = {
                let st = inner_c.lock().await;
                (st.raw_key.to_vec(), st.events_tx.clone())
            };
            match decrypt_turn_envelope(&raw_key, &raw_owned) {
                Ok(env) => match env["k"].as_str() {
                    Some("app") => {
                        if let Some(b64) = env["b"].as_str() {
                            let _ = tx
                                .send(MediaEvent::DataReceived {
                                    sender: pid_c,
                                    payload_b64: b64.to_string(),
                                })
                                .await;
                        }
                    }
                    Some("meta") => {
                        if let Some(tracks) = env["tracks"].as_array() {
                            for tr in tracks {
                                let source = tr["source"].as_str().unwrap_or("unknown").to_string();
                                let muted = tr["muted"].as_bool().unwrap_or(false);
                                let sid = tr["id"].as_str().unwrap_or("").to_string();
                                let _ = tx
                                    .send(MediaEvent::TrackStateChanged {
                                        identity: pid_c.clone(),
                                        source,
                                        muted,
                                        active: true,
                                        track_sid: sid,
                                    })
                                    .await;
                            }
                        }
                    }
                    _ => {}
                },
                Err(e) => {
                    let _ = tx
                        .send(MediaEvent::E2eeError {
                            participant: pid_c,
                            message: e.to_string(),
                        })
                        .await;
                }
            }
        });
    })));

    let inner_open = inner;
    let pid_open = peer_id;
    dc.on_state_change(Some(Box::new(move |state| {
        if state == DataChannelState::Open {
            let inner_c = inner_open.clone();
            let pid_c = pid_open.clone();
            tokio::spawn(async move {
                inner_c.lock().await.broadcast_meta(Some(&pid_c));
            });
        }
    })));
}

async fn ensure_mesh_peer(
    inner: Arc<Mutex<MeshInner>>,
    peer_id: String,
    name: String,
    role: String,
    uid: String,
) {
    let (pc, polite, engine_kind, transport_mode, events_tx, ws_tx) = {
        let mut st = inner.lock().await;
        if st.peers.contains_key(&peer_id) {
            return;
        }
        let mut cfg = RtcConfiguration::default();
        cfg.ice_servers = st.rtc_servers.clone();
        cfg.ice_transport_type = st.ice_policy;
        cfg.continual_gathering_policy = match st.ice_gathering {
            IceGatheringPolicy::Once => ContinualGatheringPolicy::GatherOnce,
            IceGatheringPolicy::Continually => ContinualGatheringPolicy::GatherContinually,
        };
        let Ok(pc) = st.pcf.create_peer_connection(cfg) else {
            return;
        };
        let polite = st.local_id < peer_id;
        let mut dc_opt = None;

        if !polite {
            // Fixed m= order (0=audio, 1=video, 2=application) matches turn-room.js.
            let tx_init = RtpTransceiverInit {
                direction: RtpTransceiverDirection::SendRecv,
                stream_ids: Vec::new(),
                send_encodings: Vec::new(),
            };
            let _ = pc.add_transceiver_for_media(MediaType::Audio, tx_init.clone());
            let _ = pc.add_transceiver_for_media(MediaType::Video, tx_init);
            if let Ok(dc) = pc.create_data_channel(
                "e2ee-data",
                DataChannelInit {
                    ordered: true,
                    negotiated: true,
                    id: 0,
                    ..Default::default()
                },
            ) {
                wire_data_channel(inner.clone(), peer_id.clone(), dc.clone());
                dc_opt = Some(dc);
            }
        }

        let inner_cand = inner.clone();
        let pid_cand = peer_id.clone();
        let filter_tcp = st.transport_mode == TransportMode::Tcp && st.engine != EngineKind::P2p;
        pc.on_ice_candidate(Some(Box::new(move |cand| {
            let s = cand.candidate();
            if filter_tcp && is_udp_only_candidate(&s) {
                return;
            }
            let payload = json!({
                "t": "signal",
                "to": pid_cand,
                "data": {
                    "candidate": {
                        "candidate": s,
                        "sdpMid": cand.sdp_mid(),
                        "sdpMLineIndex": cand.sdp_mline_index(),
                    }
                }
            });
            let inner_c = inner_cand.clone();
            tokio::spawn(async move {
                inner_c.lock().await.ws_send(payload);
            });
        })));

        let inner_ice = inner.clone();
        let pid_ice = peer_id.clone();
        pc.on_ice_connection_state_change(Some(Box::new(move |state| {
            let inner_c = inner_ice.clone();
            let pid_c = pid_ice.clone();
            tokio::spawn(async move {
                if state == IceConnectionState::Failed {
                    let mut st = inner_c.lock().await;
                    let (eng, mode, tx) = (st.engine, st.transport_mode, st.events_tx.clone());
                    if let Some(p) = st.peers.get_mut(&pid_c) {
                        if !p.reported_ice_error {
                            p.reported_ice_error = true;
                            let _ = tx
                                .send(MediaEvent::NetworkError {
                                    message: classify_network_error("ICE connection failed", eng, mode),
                                    engine: eng,
                                    transport_mode: mode,
                                })
                                .await;
                        }
                        p.pc.restart_ice();
                    }
                } else if matches!(state, IceConnectionState::Connected | IceConnectionState::Completed) {
                    if let Some(p) = inner_c.lock().await.peers.get_mut(&pid_c) {
                        p.reported_ice_error = false;
                    }
                }
            });
        })));

        let eng = st.engine;
        let mode = st.transport_mode;
        let tx = st.events_tx.clone();
        let wtx = st.ws_tx.clone();
        st.peers.insert(
            peer_id.clone(),
            MeshPeer {
                pc: pc.clone(),
                dc: dc_opt,
                polite,
                pending_ice: Vec::new(),
                reported_ice_error: false,
            },
        );
        (pc, polite, eng, mode, tx, wtx)
    };

    let _ = events_tx
        .send(MediaEvent::ParticipantJoined {
            identity: peer_id.clone(),
            name,
            role,
            uid,
        })
        .await;

    // 15-second ICE watchdog matching turn-room.js.
    let inner_wd = inner.clone();
    let pid_wd = peer_id.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(15)).await;
        let mut st = inner_wd.lock().await;
        if let Some(p) = st.peers.get_mut(&pid_wd) {
            let state = p.pc.ice_connection_state();
            if !matches!(state, IceConnectionState::Connected | IceConnectionState::Completed)
                && !p.reported_ice_error
            {
                p.reported_ice_error = true;
                let _ = st
                    .events_tx
                    .send(MediaEvent::NetworkError {
                        message: classify_network_error(
                            "ICE connection timed out",
                            engine_kind,
                            transport_mode,
                        ),
                        engine: engine_kind,
                        transport_mode,
                    })
                    .await;
            }
        }
    });

    // Impolite peer emits the initial SDP offer immediately.
    if !polite {
        if let Ok(offer) = pc
            .create_offer(OfferOptions {
                offer_to_receive_audio: None,
                offer_to_receive_video: None,
                ..Default::default()
            })
            .await
        {
            let mut sdp_str = offer.to_string();
            if transport_mode == TransportMode::Tcp && engine_kind != EngineKind::P2p {
                sdp_str = strip_udp_candidates_from_sdp(&sdp_str);
            }
            let _ = pc.set_local_description(offer).await;
            let _ = ws_tx.send(
                json!({
                    "t": "signal",
                    "to": peer_id,
                    "data": { "description": { "type": "offer", "sdp": sdp_str } }
                })
                .to_string(),
            );
        }
    }
}

async fn handle_mesh_signal(inner: Arc<Mutex<MeshInner>>, from: String, data: Value) {
    ensure_mesh_peer(inner.clone(), from.clone(), "Participant".into(), "guest".into(), String::new()).await;

    if let Some(desc) = data.get("description") {
        let dtype = desc["type"].as_str().unwrap_or("");
        let mut sdp = desc["sdp"].as_str().unwrap_or("").to_string();
        let (pc, polite, filter_tcp, wtx) = {
            let st = inner.lock().await;
            let Some(p) = st.peers.get(&from) else {
                return;
            };
            (
                p.pc.clone(),
                p.polite,
                st.transport_mode == TransportMode::Tcp && st.engine != EngineKind::P2p,
                st.ws_tx.clone(),
            )
        };
        if filter_tcp {
            sdp = strip_udp_candidates_from_sdp(&sdp);
        }
        let sdp_type = match dtype {
            "offer" => SdpType::Offer,
            "answer" => SdpType::Answer,
            "pranswer" => SdpType::PrAnswer,
            _ => return,
        };
        let collision = sdp_type == SdpType::Offer && pc.signaling_state() != SignalingState::Stable;
        if collision && !polite {
            return;
        }
        let Ok(parsed) = SessionDescription::parse(&sdp, sdp_type) else {
            return;
        };
        if pc.set_remote_description(parsed).await.is_err() {
            return;
        }

        // Flush queued ICE candidates now that remote description is applied.
        let queued = {
            let mut st = inner.lock().await;
            if let Some(p) = st.peers.get_mut(&from) {
                std::mem::take(&mut p.pending_ice)
            } else {
                Vec::new()
            }
        };
        for (mid, idx, cand_str) in queued {
            if let Ok(c) = IceCandidate::parse(&mid, idx, &cand_str) {
                let _ = pc.add_ice_candidate(c).await;
            }
        }

        if sdp_type == SdpType::Offer {
            // Ensure negotiated DataChannel exists on answerer side.
            {
                let mut st = inner.lock().await;
                if let Some(p) = st.peers.get_mut(&from) {
                    if p.dc.is_none() {
                        if let Ok(dc) = p.pc.create_data_channel(
                            "e2ee-data",
                            DataChannelInit {
                                ordered: true,
                                negotiated: true,
                                id: 0,
                                ..Default::default()
                            },
                        ) {
                            wire_data_channel(inner.clone(), from.clone(), dc.clone());
                            p.dc = Some(dc);
                        }
                    }
                }
            }
            if let Ok(ans) = pc.create_answer(AnswerOptions::default()).await {
                let mut ans_sdp = ans.to_string();
                if filter_tcp {
                    ans_sdp = strip_udp_candidates_from_sdp(&ans_sdp);
                }
                let _ = pc.set_local_description(ans).await;
                let _ = wtx.send(
                    json!({
                        "t": "signal",
                        "to": from,
                        "data": { "description": { "type": "answer", "sdp": ans_sdp } }
                    })
                    .to_string(),
                );
            }
        }
    } else if let Some(cand) = data.get("candidate") {
        let cand_str = cand["candidate"].as_str().unwrap_or("").to_string();
        if cand_str.is_empty() {
            return;
        }
        let mid = cand["sdpMid"].as_str().unwrap_or("").to_string();
        let idx = cand["sdpMLineIndex"].as_i64().unwrap_or(0) as i32;
        let maybe_pc = {
            let mut st = inner.lock().await;
            if st.transport_mode == TransportMode::Tcp
                && st.engine != EngineKind::P2p
                && is_udp_only_candidate(&cand_str)
            {
                return;
            }
            let Some(p) = st.peers.get_mut(&from) else {
                return;
            };
            if p.pc.current_remote_description().is_some() {
                Some(p.pc.clone())
            } else {
                p.pending_ice.push((mid.clone(), idx, cand_str.clone()));
                None
            }
        };
        if let Some(pc) = maybe_pc {
            if let Ok(c) = IceCandidate::parse(&mid, idx, &cand_str) {
                let _ = pc.add_ice_candidate(c).await;
            }
        }
    }
}

#[async_trait]
impl RtcEngine for TurnMeshEngine {
    fn kind(&self) -> EngineKind {
        self.engine
    }

    fn transport_mode(&self) -> TransportMode {
        self.transport_mode
    }

    fn key_size(&self) -> E2eeKeySize {
        self.key_size
    }

    async fn set_mic(&self, enabled: bool) -> Result<(), MediaError> {
        let mut st = self.inner.lock().await;
        st.mic_enabled = enabled;
        st.broadcast_meta(None);
        Ok(())
    }

    async fn set_cam(&self, enabled: bool) -> Result<(), MediaError> {
        let mut st = self.inner.lock().await;
        st.cam_enabled = enabled;
        st.broadcast_meta(None);
        Ok(())
    }

    async fn set_screen_share(
        &self,
        enabled: bool,
        _source_id: Option<String>,
        quality: ScreenQuality,
        _include_audio: bool,
    ) -> Result<(), MediaError> {
        let mut st = self.inner.lock().await;
        st.screen_enabled = enabled;
        st.screen_quality = quality;
        st.broadcast_meta(None);
        Ok(())
    }

    async fn set_desktop_audio(&self, enabled: bool, volume: f32) -> Result<(), MediaError> {
        let mut st = self.inner.lock().await;
        st.desktop_audio = (enabled, volume.clamp(0.0, 1.0));
        st.broadcast_meta(None);
        Ok(())
    }

    async fn set_screen_quality(&self, quality: ScreenQuality) -> Result<(), MediaError> {
        self.inner.lock().await.screen_quality = quality;
        Ok(())
    }

    async fn publish_data(&self, payload: Vec<u8>) -> Result<(), MediaError> {
        let st = self.inner.lock().await;
        let env = json!({ "k": "app", "b": B64.encode(&payload) });
        let wire = encrypt_turn_envelope(&st.raw_key, &env)?;
        for p in st.peers.values() {
            if let Some(dc) = &p.dc {
                if dc.state() == DataChannelState::Open {
                    let _ = dc.send(wire.as_bytes(), false);
                }
            }
        }
        Ok(())
    }

    async fn rotate_key(&self, new_passphrase: &str) -> Result<(), MediaError> {
        let clean = new_passphrase.trim();
        if clean.len() < MIN_KEY_LENGTH {
            return Err(MediaError::E2eeFailed(format!(
                "E2EE key must be at least {MIN_KEY_LENGTH} characters."
            )));
        }
        let mut st = self.inner.lock().await;
        st.raw_key = derive_turn_room_key(&st.room_name, clean, self.key_size);
        Ok(())
    }

    async fn get_stats(&self) -> Result<MediaStatsSnapshot, MediaError> {
        let st = self.inner.lock().await;
        let tier = get_bitrate_tier(self.transport_mode, 1 + st.peers.len());
        let mode_str = match self.transport_mode {
            TransportMode::Auto => "auto",
            TransportMode::Tcp => "tcp",
            TransportMode::Tls => "tls",
        };
        let eng_str = if self.engine == EngineKind::P2p { "p2p" } else { "turn" };
        let label = match (self.engine, self.transport_mode) {
            (EngineKind::P2p, _) => "P2P Direct",
            (_, TransportMode::Tls) => "TURNS TLS",
            (_, TransportMode::Tcp) => "TURN TCP",
            (_, TransportMode::Auto) => "TURN UDP",
        };
        Ok(MediaStatsSnapshot {
            rtt_ms: None,
            transport_label: label.into(),
            selected_mode: mode_str.into(),
            engine: eng_str.into(),
            cipher: self.key_size.label().into(),
            packet_loss_pct: 0.0,
            uplink_kbps: (tier.max_bitrate as f64) / 1000.0,
            downlink_kbps: ((tier.max_bitrate * st.peers.len().max(1) as u64) as f64) / 1000.0,
        })
    }

    async fn disconnect(&self) -> Result<(), MediaError> {
        let mut st = self.inner.lock().await;
        st.ws_send(json!({ "t": "bye" }));
        for (_, p) in st.peers.drain() {
            if let Some(dc) = p.dc {
                dc.close();
            }
            p.pc.close();
        }
        Ok(())
    }

    fn take_events(&self) -> Option<mpsc::Receiver<MediaEvent>> {
        self.events_rx.try_lock().ok().and_then(|mut g| g.take())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn turn_envelope_roundtrip_and_cross_size_rejection() {
        let key128 = derive_turn_room_key("standup", "long-passphrase-123456", E2eeKeySize::Aes128);
        let key256 = derive_turn_room_key("standup", "long-passphrase-123456", E2eeKeySize::Aes256);

        let payload = json!({ "k": "app", "b": B64.encode(b"hello turn mesh") });
        let wire128 = encrypt_turn_envelope(&key128, &payload).unwrap();
        let dec128 = decrypt_turn_envelope(&key128, &wire128).unwrap();
        assert_eq!(dec128["k"], "app");
        assert_eq!(dec128["b"], payload["b"]);
        assert!(decrypt_turn_envelope(&key256, &wire128).is_err());

        let wire256 = encrypt_turn_envelope(&key256, &payload).unwrap();
        let dec256 = decrypt_turn_envelope(&key256, &wire256).unwrap();
        assert_eq!(dec256["b"], payload["b"]);
        assert!(decrypt_turn_envelope(&key128, &wire256).is_err());
    }
}
