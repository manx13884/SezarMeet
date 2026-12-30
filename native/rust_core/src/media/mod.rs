//! Upgrade-friendly media engine trait boundary.
//!
//! Flutter UI only communicates with normalized domain types and never imports
//! `livekit` or `libwebrtc` types directly. Future LiveKit upgrades stay isolated
//! inside `livekit_adapter.rs`.

use crate::crypto::E2eeKeySize;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::sync::mpsc;

pub mod escalation;
pub mod last_two_hangup;
pub mod livekit_adapter;
pub mod transport;
pub mod turn_mesh_adapter;
pub mod video_frames;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EngineKind {
    Livekit,
    Turn,
    P2p,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TransportMode {
    Auto,
    Tcp,
    Tls,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IceGatheringPolicy {
    /// Default workaround option for Linux multi-homed UDP fd leak (`livekit/rust-sdks#1512`).
    Once,
    Continually,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IceServerConfig {
    pub urls: Vec<String>,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectParams {
    pub engine: EngineKind,
    pub server_url: String,
    pub token_or_ticket: String,
    pub room_name: String,
    pub local_identity: String,
    pub local_name: String,
    pub role: String,
    pub e2ee_passphrase: String,
    pub e2ee_key_size: E2eeKeySize,
    pub transport_mode: TransportMode,
    pub ice_gathering: IceGatheringPolicy,
    #[serde(default)]
    pub ice_servers: Vec<IceServerConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaStatsSnapshot {
    pub rtt_ms: Option<u32>,
    pub transport_label: String,
    pub selected_mode: String,
    pub engine: String,
    pub cipher: String,
    pub packet_loss_pct: f64,
    pub uplink_kbps: f64,
    pub downlink_kbps: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum MediaEvent {
    Connected {
        engine: EngineKind,
        key_size: E2eeKeySize,
        transport_mode: TransportMode,
        local_identity: String,
        #[serde(default)]
        used_fallback_tcp: bool,
    },
    Disconnected {
        reason: String,
    },
    ParticipantJoined {
        identity: String,
        name: String,
        role: String,
        #[serde(default)]
        uid: String,
    },
    ParticipantLeft {
        identity: String,
    },
    TrackStateChanged {
        identity: String,
        source: String,
        muted: bool,
        active: bool,
        #[serde(default)]
        track_sid: String,
    },
    ActiveSpeakersChanged {
        identities: Vec<String>,
    },
    DataReceived {
        sender: String,
        payload_b64: String,
    },
    E2eeError {
        participant: String,
        message: String,
    },
    EscalationRequested {
        target: EngineKind,
        transport_mode: TransportMode,
        reason: String,
    },
    NetworkError {
        message: String,
        engine: EngineKind,
        transport_mode: TransportMode,
    },
    StatsUpdated {
        stats: MediaStatsSnapshot,
    },
    HostMuted {
        muted: bool,
    },
    Kicked,
    RoomClosed {
        reason: String,
    },
    VideoTextureBound {
        identity: String,
        source: String,
        texture_id: i64,
        width: u32,
        height: u32,
    },
}

#[derive(Debug, Error)]
pub enum MediaError {
    #[error("Invalid engine configuration: {0}")]
    InvalidConfig(String),
    #[error("Connection failed: {0}")]
    ConnectFailed(String),
    #[error("E2EE setup failed: {0}")]
    E2eeFailed(String),
    #[error("Not connected")]
    NotConnected,
    #[error("Unsupported operation: {0}")]
    Unsupported(String),
}

/// Unified async engine trait implemented by `LiveKitEngine` and `TurnMeshEngine`.
#[async_trait]
pub trait RtcEngine: Send + Sync {
    fn kind(&self) -> EngineKind;
    fn transport_mode(&self) -> TransportMode;
    fn key_size(&self) -> E2eeKeySize;
    async fn set_mic(&self, enabled: bool) -> Result<(), MediaError>;
    async fn set_cam(&self, enabled: bool) -> Result<(), MediaError>;
    async fn set_screen_share(
        &self,
        enabled: bool,
        source_id: Option<String>,
        quality: crate::capture::ScreenQuality,
        include_audio: bool,
    ) -> Result<(), MediaError>;
    async fn set_desktop_audio(&self, enabled: bool, volume: f32) -> Result<(), MediaError>;
    async fn set_screen_quality(&self, quality: crate::capture::ScreenQuality) -> Result<(), MediaError>;
    async fn set_audio_device(&self, _kind: &str, _device_id: &str) -> Result<(), MediaError> {
        Ok(())
    }
    async fn set_cam_device(&self, _device_id: &str) -> Result<(), MediaError> {
        Ok(())
    }
    async fn publish_data(&self, payload: Vec<u8>) -> Result<(), MediaError>;
    async fn rotate_key(&self, new_passphrase: &str) -> Result<(), MediaError>;
    async fn get_stats(&self) -> Result<MediaStatsSnapshot, MediaError>;
    async fn disconnect(&self) -> Result<(), MediaError>;
    fn take_events(&self) -> Option<mpsc::Receiver<MediaEvent>>;
}
