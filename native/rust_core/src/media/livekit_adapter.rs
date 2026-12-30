//! Official LiveKit SFU adapter (`livekit 0.15.0` + surgical `key_size` patch).
//!
//! Guards upstream gotchas in one isolated module (zero vendor fork):
//! - `livekit/rust-sdks#1884`: serialize publish/unpublish/close via `tokio::sync::Mutex`.
//! - `livekit/rust-sdks#1676`: advance local `key_index` on key rotation.
//! - `livekit/rust-sdks#1512`: configurable `IceGatheringPolicy` (`Once` option on Linux).
//! - `key_size` (`128` | `256`): plumbed directly into `libwebrtc::KeyProviderOptions::key_size`
//!   via `scripts/prepare-patches.sh` (drop once upstream `livekit/rust-sdks` exposes `key_size`).

use crate::capture::stream::{CameraCaptureWorker, LoopbackCaptureWorker, ScreenCaptureWorker};
use crate::capture::ScreenQuality;
use crate::crypto::{E2eeKeySize, LIVEKIT_KEY_SALT, MIN_KEY_LENGTH};
use crate::media::transport::{clean_livekit_turn_servers, get_bitrate_tier, IcePolicy};
use crate::media::video_frames;
use crate::media::{
    ConnectParams, EngineKind, IceGatheringPolicy, MediaError, MediaEvent, MediaStatsSnapshot,
    RtcEngine, TransportMode,
};
use async_trait::async_trait;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use futures_util::StreamExt;
use livekit::e2ee::key_provider::{KeyDerivationAlgorithm, KeyProvider, KeyProviderOptions};
use livekit::e2ee::{E2eeOptions, EncryptionType};
use livekit::options::{TrackPublishOptions, VideoEncoding};
use livekit::prelude::{PlatformAudio, PlayoutDeviceId, RecordingDeviceId, TrackSid};
use livekit::track::{LocalAudioTrack, LocalTrack, LocalVideoTrack, RemoteTrack, TrackSource};
use livekit::webrtc::audio_source::native::NativeAudioSource;
use livekit::webrtc::audio_source::{AudioSourceOptions, RtcAudioSource};
use livekit::webrtc::peer_connection_factory::{
    ContinualGatheringPolicy, IceServer, IceTransportsType, RtcConfiguration,
};
use livekit::webrtc::stats::{IceCandidatePairState, RtcStats};
use livekit::webrtc::video_source::native::NativeVideoSource;
use livekit::webrtc::video_source::{RtcVideoSource, VideoResolution};
use livekit::webrtc::video_stream::native::NativeVideoStream;
use livekit::{DataPacket, Room, RoomEvent, RoomOptions};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::{mpsc, Mutex};
use tokio::task::JoinHandle;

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

fn source_label(src: TrackSource) -> &'static str {
    match src {
        TrackSource::Microphone => "microphone",
        TrackSource::Camera => "camera",
        TrackSource::Screenshare => "screen_share",
        TrackSource::ScreenshareAudio => "screen_share_audio",
        TrackSource::Unknown => "unknown",
    }
}

struct StatsBaseline {
    at: Instant,
    bytes_sent: u64,
    bytes_received: u64,
}

/// Official LiveKit SFU engine adapter implementing the normalized `RtcEngine` trait.
pub struct LiveKitEngine {
    room: Arc<Room>,
    guard: Arc<LiveKitLifecycleGuard>,
    platform_audio: Mutex<Option<PlatformAudio>>,
    mic_published: AtomicBool,
    cam_worker: Mutex<Option<(CameraCaptureWorker, TrackSid)>>,
    cam_device_id: Mutex<Option<String>>,
    screen_worker: Mutex<Option<(ScreenCaptureWorker, TrackSid)>>,
    loopback_worker: Mutex<Option<(LoopbackCaptureWorker, TrackSid)>>,
    remote_video_tasks: Arc<Mutex<HashMap<String, JoinHandle<()>>>>,
    stats_baseline: Mutex<Option<StatsBaseline>>,
    transport_mode: TransportMode,
    key_size: E2eeKeySize,
    active_key_index: AtomicI32,
    peer_count: Arc<AtomicUsize>,
    mic_enabled: Mutex<bool>,
    cam_enabled: Mutex<bool>,
    screen_enabled: Mutex<bool>,
    screen_quality: Mutex<ScreenQuality>,
    desktop_audio: Mutex<(bool, f32)>,
    events_rx: Mutex<Option<mpsc::Receiver<MediaEvent>>>,
}

impl LiveKitEngine {
    pub async fn connect(params: ConnectParams) -> Result<Self, MediaError> {
        let e2ee = build_livekit_e2ee_options(&params.e2ee_passphrase, params.e2ee_key_size)?;
        let cleaned_turn = clean_livekit_turn_servers(&params.ice_servers);
        let mut used_fallback_tcp = false;

        let mut rtc_config = RtcConfiguration::default();
        rtc_config.continual_gathering_policy = match params.ice_gathering {
            IceGatheringPolicy::Once => ContinualGatheringPolicy::GatherOnce,
            IceGatheringPolicy::Continually => ContinualGatheringPolicy::GatherContinually,
        };

        let policy = match params.transport_mode {
            TransportMode::Tls if !cleaned_turn.is_empty() => {
                rtc_config.ice_servers = cleaned_turn
                    .into_iter()
                    .map(|s| IceServer {
                        urls: s.urls,
                        username: s.username,
                        password: s.password,
                    })
                    .collect();
                IcePolicy::Relay
            }
            TransportMode::Tls => {
                used_fallback_tcp = true;
                IcePolicy::All
            }
            TransportMode::Tcp | TransportMode::Auto => IcePolicy::All,
        };
        rtc_config.ice_transport_type = match policy {
            IcePolicy::Relay => IceTransportsType::Relay,
            IcePolicy::All => IceTransportsType::All,
        };

        let mut options = RoomOptions::default();
        options.auto_subscribe = true;
        options.adaptive_stream = true;
        // Disable 3-layer simulcast so clients upload once on 2 vCPU / 4 GB RAM servers.
        options.dynacast = false;
        options.encryption = Some(e2ee);
        options.rtc_config = rtc_config;

        let (room, mut lk_events) = Room::connect(
            &params.server_url,
            &params.token_or_ticket,
            options,
        )
        .await
        .map_err(|e| {
            MediaError::ConnectFailed(crate::media::transport::classify_network_error(
                &e.to_string(),
                EngineKind::Livekit,
                params.transport_mode,
            ))
        })?;

        let local_identity = room.local_participant().identity().to_string();
        let peer_count = Arc::new(AtomicUsize::new(1 + room.remote_participants().len()));
        let (tx, rx) = mpsc::channel(256);

        let _ = tx
            .send(MediaEvent::Connected {
                engine: EngineKind::Livekit,
                key_size: params.e2ee_key_size,
                transport_mode: params.transport_mode,
                local_identity,
                used_fallback_tcp,
            })
            .await;

        let remote_video_tasks: Arc<Mutex<HashMap<String, JoinHandle<()>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let rvt_for_task = remote_video_tasks.clone();
        let count_for_task = peer_count.clone();
        let tx_task = tx.clone();
        tokio::spawn(async move {
            while let Some(ev) = lk_events.recv().await {
                match ev {
                    RoomEvent::ParticipantConnected(p) => {
                        count_for_task.fetch_add(1, Ordering::Relaxed);
                        let meta = serde_json::from_str::<serde_json::Value>(&p.metadata())
                            .unwrap_or_default();
                        let role = meta["role"].as_str().unwrap_or("guest").to_string();
                        let uid = meta["uid"].as_str().unwrap_or("").to_string();
                        let _ = tx_task
                            .send(MediaEvent::ParticipantJoined {
                                identity: p.identity().to_string(),
                                name: p.name(),
                                role,
                                uid,
                            })
                            .await;
                    }
                    RoomEvent::ParticipantDisconnected(p) => {
                        let id = p.identity().to_string();
                        let _ = count_for_task.try_update(Ordering::Relaxed, Ordering::Relaxed, |v| {
                            Some(v.saturating_sub(1).max(1))
                        });
                        let prefix = format!("{id}:");
                        let mut map = rvt_for_task.lock().await;
                        let keys: Vec<String> = map
                            .keys()
                            .filter(|k| k.starts_with(&prefix))
                            .cloned()
                            .collect();
                        for k in keys {
                            if let Some(h) = map.remove(&k) {
                                h.abort();
                            }
                        }
                        drop(map);
                        video_frames::remove_participant_streams(&id);
                        let _ = tx_task
                            .send(MediaEvent::ParticipantLeft { identity: id })
                            .await;
                    }
                    RoomEvent::TrackMuted { participant, publication } => {
                        let _ = tx_task
                            .send(MediaEvent::TrackStateChanged {
                                identity: participant.identity().to_string(),
                                source: source_label(publication.source()).into(),
                                muted: true,
                                active: true,
                                track_sid: publication.sid().to_string(),
                            })
                            .await;
                    }
                    RoomEvent::TrackUnmuted { participant, publication } => {
                        let _ = tx_task
                            .send(MediaEvent::TrackStateChanged {
                                identity: participant.identity().to_string(),
                                source: source_label(publication.source()).into(),
                                muted: false,
                                active: true,
                                track_sid: publication.sid().to_string(),
                            })
                            .await;
                    }
                    RoomEvent::TrackSubscribed { track, publication, participant } => {
                        let identity = participant.identity().to_string();
                        let src_str = source_label(publication.source()).to_string();
                        if let RemoteTrack::Video(video_track) = track {
                            let stream_key = format!("{identity}:{src_str}");
                            let is_screen = src_str == "screen_share";
                            let (max_w, max_h) = if is_screen { (1280, 720) } else { (640, 360) };
                            let tx_v = tx_task.clone();
                            let id_v = identity.clone();
                            let src_v = src_str.clone();
                            let sk_v = stream_key.clone();
                            let jh = tokio::spawn(async move {
                                let mut stream = NativeVideoStream::new(video_track.rtc_track());
                                let mut last_dims = (0u32, 0u32);
                                while let Some(frame) = stream.next().await {
                                    let (w, h, rgba) = video_frames::video_buffer_to_rgba_scaled(
                                        frame.buffer.as_ref(),
                                        max_w,
                                        max_h,
                                    );
                                    video_frames::put_rgba_frame(&sk_v, w, h, rgba);
                                    if (w, h) != last_dims {
                                        last_dims = (w, h);
                                        let _ = tx_v
                                            .send(MediaEvent::VideoTextureBound {
                                                identity: id_v.clone(),
                                                source: src_v.clone(),
                                                texture_id: 0,
                                                width: w,
                                                height: h,
                                            })
                                            .await;
                                    }
                                }
                                video_frames::remove_stream(&sk_v);
                            });
                            if let Some(prev) = rvt_for_task.lock().await.insert(stream_key, jh) {
                                prev.abort();
                            }
                        }
                        let _ = tx_task
                            .send(MediaEvent::TrackStateChanged {
                                identity,
                                source: src_str,
                                muted: publication.is_muted(),
                                active: true,
                                track_sid: publication.sid().to_string(),
                            })
                            .await;
                    }
                    RoomEvent::TrackUnsubscribed { publication, participant, .. } => {
                        let identity = participant.identity().to_string();
                        let src_str = source_label(publication.source()).to_string();
                        let stream_key = format!("{identity}:{src_str}");
                        if let Some(prev) = rvt_for_task.lock().await.remove(&stream_key) {
                            prev.abort();
                        }
                        video_frames::remove_stream(&stream_key);
                        let _ = tx_task
                            .send(MediaEvent::TrackStateChanged {
                                identity,
                                source: src_str,
                                muted: true,
                                active: false,
                                track_sid: publication.sid().to_string(),
                            })
                            .await;
                    }
                    RoomEvent::ActiveSpeakersChanged { speakers } => {
                        let ids = speakers
                            .into_iter()
                            .map(|p| p.identity().to_string())
                            .collect();
                        let _ = tx_task
                            .send(MediaEvent::ActiveSpeakersChanged { identities: ids })
                            .await;
                    }
                    RoomEvent::DataReceived { payload, participant, .. } => {
                        let sender = participant
                            .map(|p| p.identity().to_string())
                            .unwrap_or_default();
                        let _ = tx_task
                            .send(MediaEvent::DataReceived {
                                sender,
                                payload_b64: B64.encode(payload.as_slice()),
                            })
                            .await;
                    }
                    RoomEvent::E2eeStateChanged { participant, state } => {
                        let dbg = format!("{state:?}");
                        if dbg.contains("Failed") || dbg.contains("Missing") || dbg.contains("Error") {
                            let _ = tx_task
                                .send(MediaEvent::E2eeError {
                                    participant: participant.identity().to_string(),
                                    message: format!("E2EE frame status: {dbg}"),
                                })
                                .await;
                        }
                    }
                    RoomEvent::Disconnected { reason } => {
                        for (_, h) in rvt_for_task.lock().await.drain() {
                            h.abort();
                        }
                        video_frames::clear_streams(false);
                        let _ = tx_task
                            .send(MediaEvent::Disconnected {
                                reason: format!("{reason:?}"),
                            })
                            .await;
                        break;
                    }
                    _ => {}
                }
            }
        });

        let platform_audio = PlatformAudio::new().ok().map(|audio| {
            let _ = audio.set_echo_cancellation(true, true);
            let _ = audio.set_noise_suppression(true, true);
            let _ = audio.set_auto_gain_control(true, true);
            audio
        });

        Ok(Self {
            room: Arc::new(room),
            guard: Arc::new(LiveKitLifecycleGuard::new()),
            platform_audio: Mutex::new(platform_audio),
            mic_published: AtomicBool::new(false),
            cam_worker: Mutex::new(None),
            cam_device_id: Mutex::new(None),
            screen_worker: Mutex::new(None),
            loopback_worker: Mutex::new(None),
            remote_video_tasks,
            stats_baseline: Mutex::new(None),
            transport_mode: params.transport_mode,
            key_size: params.e2ee_key_size,
            active_key_index: AtomicI32::new(0),
            peer_count,
            mic_enabled: Mutex::new(false),
            cam_enabled: Mutex::new(false),
            screen_enabled: Mutex::new(false),
            screen_quality: Mutex::new(ScreenQuality::Medium),
            desktop_audio: Mutex::new((false, 1.0)),
            events_rx: Mutex::new(Some(rx)),
        })
    }
}

#[async_trait]
impl RtcEngine for LiveKitEngine {
    fn kind(&self) -> EngineKind {
        EngineKind::Livekit
    }

    fn transport_mode(&self) -> TransportMode {
        self.transport_mode
    }

    fn key_size(&self) -> E2eeKeySize {
        self.key_size
    }

    async fn set_mic(&self, enabled: bool) -> Result<(), MediaError> {
        let room = self.room.clone();
        if enabled && !self.mic_published.load(Ordering::SeqCst) {
            let source_opt = {
                let guard = self.platform_audio.lock().await;
                if let Some(audio) = guard.as_ref() {
                    let _ = audio.start_recording();
                    Some(audio.rtc_source())
                } else {
                    None
                }
            };
            if let Some(rtc_source) = source_opt {
                let publish_res = self
                    .guard
                    .run_serialized(|| async move {
                        let track = LocalAudioTrack::create_audio_track("mic", rtc_source);
                        let opts = TrackPublishOptions {
                            source: TrackSource::Microphone,
                            dtx: true,
                            red: true,
                            ..Default::default()
                        };
                        room.local_participant()
                            .publish_track(LocalTrack::Audio(track), opts)
                            .await
                            .map_err(|e| MediaError::ConnectFailed(format!("Failed to publish microphone: {e}")))
                    })
                    .await;
                if let Err(e) = publish_res {
                    log::warn!("Microphone publish error: {e}");
                    return Err(e);
                }
                self.mic_published.store(true, Ordering::SeqCst);
            }
            *self.mic_enabled.lock().await = true;
            return Ok(());
        }

        self.guard
            .run_serialized(|| async move {
                for (_sid, pub_track) in room.local_participant().track_publications() {
                    if pub_track.source() == TrackSource::Microphone {
                        if enabled {
                            pub_track.unmute();
                        } else {
                            pub_track.mute();
                        }
                    }
                }
            })
            .await;
        *self.mic_enabled.lock().await = enabled;
        Ok(())
    }

    async fn set_cam(&self, enabled: bool) -> Result<(), MediaError> {
        if enabled {
            if self.cam_worker.lock().await.is_some() {
                *self.cam_enabled.lock().await = true;
                return Ok(());
            }
            let dev_id = self.cam_device_id.lock().await.clone();
            let vsrc = NativeVideoSource::new(VideoResolution { width: 1280, height: 720 }, false);
            let worker = CameraCaptureWorker::start(dev_id, vsrc.clone(), "local:camera".into())
                .map_err(MediaError::ConnectFailed)?;
            let room = self.room.clone();
            let pub_res = self
                .guard
                .run_serialized(|| async move {
                    let track = LocalVideoTrack::create_video_track(
                        "camera",
                        RtcVideoSource::Native(vsrc),
                    );
                    let opts = TrackPublishOptions {
                        source: TrackSource::Camera,
                        simulcast: false,
                        video_encoding: Some(VideoEncoding {
                            max_bitrate: 1_200_000,
                            max_framerate: 30.0,
                        }),
                        ..Default::default()
                    };
                    room.local_participant()
                        .publish_track(LocalTrack::Video(track), opts)
                        .await
                        .map_err(|e| MediaError::ConnectFailed(format!("Camera publish failed: {e}")))
                })
                .await;
            match pub_res {
                Ok(publication) => {
                    *self.cam_worker.lock().await = Some((worker, publication.sid()));
                    *self.cam_enabled.lock().await = true;
                    Ok(())
                }
                Err(e) => {
                    worker.stop();
                    Err(e)
                }
            }
        } else {
            if let Some((worker, sid)) = self.cam_worker.lock().await.take() {
                worker.stop();
                let room = self.room.clone();
                self.guard
                    .run_serialized(|| async move {
                        let _ = room.local_participant().unpublish_track(&sid).await;
                    })
                    .await;
            }
            video_frames::remove_stream("local:camera");
            *self.cam_enabled.lock().await = false;
            Ok(())
        }
    }

    async fn set_cam_device(&self, device_id: &str) -> Result<(), MediaError> {
        let clean = device_id.trim();
        let next = if clean.is_empty() || clean == "default" {
            None
        } else {
            Some(clean.to_string())
        };
        *self.cam_device_id.lock().await = next;
        if *self.cam_enabled.lock().await {
            self.set_cam(false).await?;
            self.set_cam(true).await?;
        }
        Ok(())
    }

    async fn set_screen_share(
        &self,
        enabled: bool,
        source_id: Option<String>,
        quality: ScreenQuality,
        include_audio: bool,
    ) -> Result<(), MediaError> {
        *self.screen_quality.lock().await = quality;
        if enabled {
            if let Some((old_worker, old_sid)) = self.screen_worker.lock().await.take() {
                old_worker.stop();
                let room = self.room.clone();
                self.guard
                    .run_serialized(|| async move {
                        let _ = room.local_participant().unpublish_track(&old_sid).await;
                    })
                    .await;
            }
            let preset = quality.preset();
            let vsrc = NativeVideoSource::new(
                VideoResolution {
                    width: preset.width,
                    height: preset.height,
                },
                true,
            );
            let worker = ScreenCaptureWorker::start(
                source_id,
                quality,
                vsrc.clone(),
                "local:screen_share".into(),
            )
            .map_err(MediaError::ConnectFailed)?;
            let room = self.room.clone();
            let pub_res = self
                .guard
                .run_serialized(|| async move {
                    let track = LocalVideoTrack::create_video_track(
                        "screen",
                        RtcVideoSource::Native(vsrc),
                    );
                    let opts = TrackPublishOptions {
                        source: TrackSource::Screenshare,
                        simulcast: false,
                        video_encoding: Some(VideoEncoding {
                            max_bitrate: preset.max_bitrate,
                            max_framerate: preset.frame_rate as f64,
                        }),
                        ..Default::default()
                    };
                    room.local_participant()
                        .publish_track(LocalTrack::Video(track), opts)
                        .await
                        .map_err(|e| MediaError::ConnectFailed(format!("Screen share publish failed: {e}")))
                })
                .await;
            match pub_res {
                Ok(publication) => {
                    *self.screen_worker.lock().await = Some((worker, publication.sid()));
                    *self.screen_enabled.lock().await = true;
                    if include_audio {
                        let vol = self.desktop_audio.lock().await.1;
                        let _ = self.set_desktop_audio(true, vol).await;
                    }
                    Ok(())
                }
                Err(e) => {
                    worker.stop();
                    Err(e)
                }
            }
        } else {
            if let Some((worker, sid)) = self.screen_worker.lock().await.take() {
                worker.stop();
                let room = self.room.clone();
                self.guard
                    .run_serialized(|| async move {
                        let _ = room.local_participant().unpublish_track(&sid).await;
                    })
                    .await;
            }
            video_frames::remove_stream("local:screen_share");
            *self.screen_enabled.lock().await = false;
            if include_audio {
                let _ = self.set_desktop_audio(false, self.desktop_audio.lock().await.1).await;
            }
            Ok(())
        }
    }

    async fn set_desktop_audio(&self, enabled: bool, volume: f32) -> Result<(), MediaError> {
        let vol = volume.clamp(0.0, 1.0);
        *self.desktop_audio.lock().await = (enabled, vol);
        if enabled {
            if let Some((ref worker, _)) = *self.loopback_worker.lock().await {
                worker.set_volume(vol);
                return Ok(());
            }
            let asrc = NativeAudioSource::new(AudioSourceOptions::default(), 48_000, 2, 200);
            let worker = LoopbackCaptureWorker::start(vol, asrc.clone())
                .map_err(MediaError::ConnectFailed)?;
            let room = self.room.clone();
            let pub_res = self
                .guard
                .run_serialized(|| async move {
                    let track = LocalAudioTrack::create_audio_track(
                        "desktop-audio",
                        RtcAudioSource::Native(asrc),
                    );
                    let opts = TrackPublishOptions {
                        source: TrackSource::ScreenshareAudio,
                        dtx: false,
                        red: true,
                        ..Default::default()
                    };
                    room.local_participant()
                        .publish_track(LocalTrack::Audio(track), opts)
                        .await
                        .map_err(|e| MediaError::ConnectFailed(format!("Desktop audio publish failed: {e}")))
                })
                .await;
            match pub_res {
                Ok(publication) => {
                    *self.loopback_worker.lock().await = Some((worker, publication.sid()));
                    Ok(())
                }
                Err(e) => {
                    worker.stop();
                    Err(e)
                }
            }
        } else {
            if let Some((worker, sid)) = self.loopback_worker.lock().await.take() {
                worker.stop();
                let room = self.room.clone();
                self.guard
                    .run_serialized(|| async move {
                        let _ = room.local_participant().unpublish_track(&sid).await;
                    })
                    .await;
            }
            Ok(())
        }
    }

    async fn set_screen_quality(&self, quality: ScreenQuality) -> Result<(), MediaError> {
        *self.screen_quality.lock().await = quality;
        if let Some((ref worker, _)) = *self.screen_worker.lock().await {
            worker.set_quality(quality);
        }
        Ok(())
    }

    async fn set_audio_device(&self, kind: &str, device_id: &str) -> Result<(), MediaError> {
        let clean = device_id.trim();
        let guard = self.platform_audio.lock().await;
        let Some(audio) = guard.as_ref() else {
            return Ok(());
        };
        if kind == "input" || kind == "audioinput" {
            let norm = clean.strip_prefix("winmm-in:").unwrap_or(clean);
            let res = if norm.is_empty() || norm == "default" {
                audio.switch_recording_device_by_index(0)
            } else if let Ok(idx) = norm.parse::<usize>() {
                audio.switch_recording_device_by_index(idx)
            } else {
                audio.switch_recording_device(&RecordingDeviceId::from_unchecked_guid(norm))
            };
            res.map_err(|e| MediaError::InvalidConfig(format!("Microphone switch failed: {e}")))?;
        } else if kind == "output" || kind == "audiooutput" {
            let norm = clean.strip_prefix("winmm-out:").unwrap_or(clean);
            let res = if norm.is_empty() || norm == "default" {
                audio.switch_playout_device_by_index(0)
            } else if let Ok(idx) = norm.parse::<usize>() {
                audio.switch_playout_device_by_index(idx)
            } else {
                audio.switch_playout_device(&PlayoutDeviceId::from_unchecked_guid(norm))
            };
            res.map_err(|e| MediaError::InvalidConfig(format!("Speaker switch failed: {e}")))?;
        }
        Ok(())
    }

    async fn publish_data(&self, payload: Vec<u8>) -> Result<(), MediaError> {
        let room = self.room.clone();
        self.guard
            .run_serialized(|| async move {
                room.local_participant()
                    .publish_data(DataPacket {
                        payload,
                        reliable: true,
                        topic: None,
                        destination_identities: Vec::new(),
                    })
                    .await
                    .map_err(|e| MediaError::ConnectFailed(e.to_string()))
            })
            .await
    }

    async fn rotate_key(&self, new_passphrase: &str) -> Result<(), MediaError> {
        let clean = new_passphrase.trim();
        if clean.len() < MIN_KEY_LENGTH {
            return Err(MediaError::E2eeFailed(format!(
                "E2EE key must be at least {MIN_KEY_LENGTH} characters."
            )));
        }
        let next_idx = (self.active_key_index.load(Ordering::SeqCst) + 1) % 16;
        let kp = self
            .room
            .e2ee_manager()
            .key_provider()
            .ok_or_else(|| MediaError::E2eeFailed("KeyProvider unavailable".into()))?;
        kp.set_shared_key(clean.as_bytes().to_vec(), next_idx);
        self.active_key_index.store(next_idx, Ordering::SeqCst);
        Ok(())
    }

    async fn get_stats(&self) -> Result<MediaStatsSnapshot, MediaError> {
        let count = self.peer_count.load(Ordering::Relaxed);
        let tier = get_bitrate_tier(self.transport_mode, count);
        let mode_str = match self.transport_mode {
            TransportMode::Auto => "auto",
            TransportMode::Tcp => "tcp",
            TransportMode::Tls => "tls",
        };
        let transport_label = match self.transport_mode {
            TransportMode::Auto => "LiveKit UDP",
            TransportMode::Tcp => "LiveKit TCP",
            TransportMode::Tls => "LiveKit TLS",
        };

        let mut rtt_ms: Option<u32> = None;
        let mut bytes_sent: u64 = 0;
        let mut bytes_received: u64 = 0;
        let mut packets_recv: u64 = 0;
        let mut packets_lost: u64 = 0;
        if let Ok(sess) = self.room.get_stats().await {
            for s in sess.publisher_stats.iter().chain(sess.subscriber_stats.iter()) {
                match s {
                    RtcStats::CandidatePair(cp) => {
                        if cp.candidate_pair.state == Some(IceCandidatePairState::Succeeded)
                            || cp.candidate_pair.nominated
                        {
                            let ms = (cp.candidate_pair.current_round_trip_time * 1000.0).round();
                            if ms > 0.0 && ms < 30_000.0 {
                                rtt_ms = Some(ms as u32);
                            }
                        }
                    }
                    RtcStats::OutboundRtp(o) => {
                        bytes_sent = bytes_sent.saturating_add(o.sent.bytes_sent);
                    }
                    RtcStats::InboundRtp(i) => {
                        bytes_received = bytes_received.saturating_add(i.inbound.bytes_received);
                        packets_recv = packets_recv.saturating_add(i.received.packets_received);
                        if i.received.packets_lost > 0 {
                            packets_lost = packets_lost.saturating_add(i.received.packets_lost as u64);
                        }
                    }
                    _ => {}
                }
            }
        }

        let now = Instant::now();
        let (uplink_kbps, downlink_kbps) = {
            let mut base = self.stats_baseline.lock().await;
            let res = if let Some(ref prev) = *base {
                let dt = now.duration_since(prev.at).as_secs_f64();
                if dt > 0.1 {
                    let tx = bytes_sent.saturating_sub(prev.bytes_sent) as f64 * 8.0 / 1000.0 / dt;
                    let rx = bytes_received.saturating_sub(prev.bytes_received) as f64 * 8.0 / 1000.0 / dt;
                    (tx, rx)
                } else {
                    (0.0, 0.0)
                }
            } else {
                (
                    (tier.max_bitrate as f64) / 1000.0,
                    ((tier.max_bitrate * count.saturating_sub(1).max(1) as u64) as f64) / 1000.0,
                )
            };
            *base = Some(StatsBaseline {
                at: now,
                bytes_sent,
                bytes_received,
            });
            res
        };
        let total_pkts = packets_recv + packets_lost;
        let loss_pct = if total_pkts > 0 {
            (packets_lost as f64 * 100.0) / total_pkts as f64
        } else {
            0.0
        };

        Ok(MediaStatsSnapshot {
            rtt_ms,
            transport_label: transport_label.into(),
            selected_mode: mode_str.into(),
            engine: "livekit".into(),
            cipher: self.key_size.label().into(),
            packet_loss_pct: (loss_pct * 10.0).round() / 10.0,
            uplink_kbps: (uplink_kbps * 10.0).round() / 10.0,
            downlink_kbps: (downlink_kbps * 10.0).round() / 10.0,
        })
    }

    async fn disconnect(&self) -> Result<(), MediaError> {
        if let Some((worker, _)) = self.cam_worker.lock().await.take() {
            worker.stop();
        }
        if let Some((worker, _)) = self.screen_worker.lock().await.take() {
            worker.stop();
        }
        if let Some((worker, _)) = self.loopback_worker.lock().await.take() {
            worker.stop();
        }
        for (_, h) in self.remote_video_tasks.lock().await.drain() {
            h.abort();
        }
        video_frames::clear_streams(true);
        if let Some(audio) = self.platform_audio.lock().await.take() {
            let _ = audio.stop_recording();
        }
        let room = self.room.clone();
        self.guard
            .run_serialized(|| async move {
                let _ = room.close().await;
            })
            .await;
        Ok(())
    }

    fn take_events(&self) -> Option<mpsc::Receiver<MediaEvent>> {
        self.events_rx.try_lock().ok().and_then(|mut g| g.take())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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
            let e2ee = build_livekit_e2ee_options(&v.passphrase, size).unwrap();
            assert_eq!(e2ee.encryption_type, EncryptionType::Gcm);
            assert!(e2ee.key_provider.get_shared_key(0).is_some());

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

            let js_pkt = fc::EncryptedPacket {
                data: B64.decode(expected_ct_b64).unwrap(),
                iv: iv.clone(),
                key_index: 0,
            };
            let decrypted = cryptor
                .decrypt("js-peer", &js_pkt)
                .unwrap_or_else(|e| panic!("libwebrtc failed to decrypt JS {} packet: {e:?}", size.label()));
            assert_eq!(String::from_utf8(decrypted).unwrap(), v.plaintext_utf8);

            let rust_pkt = cryptor
                .encrypt("native-peer", 0, v.plaintext_utf8.as_bytes())
                .unwrap_or_else(|e| panic!("libwebrtc failed to encrypt {} packet: {e:?}", size.label()));
            let raw_key = derive_livekit_raw_key(&v.passphrase, size);
            let pt_roundtrip = aes_gcm_decrypt(&raw_key, &rust_pkt.iv, &rust_pkt.data)
                .expect("JS-matching AES-GCM decrypt must succeed on libwebrtc packet");
            assert_eq!(String::from_utf8(pt_roundtrip.to_vec()).unwrap(), v.plaintext_utf8);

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
