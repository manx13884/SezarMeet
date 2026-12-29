//! Upgrade-friendly media engine trait boundary.
//!
//! Flutter UI only communicates with `RtcEngine` domain types and never imports
//! `livekit` or `libwebrtc` types directly. Future LiveKit upgrades stay isolated
//! inside `livekit_adapter.rs`.

use crate::crypto::E2eeKeySize;
use serde::{Deserialize, Serialize};
use thiserror::Error;

pub mod livekit_adapter;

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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectParams {
    pub engine: EngineKind,
    pub server_url: String,
    pub token_or_ticket: String,
    pub room_name: String,
    pub e2ee_passphrase: String,
    pub e2ee_key_size: E2eeKeySize,
    pub transport_mode: TransportMode,
    pub ice_gathering: IceGatheringPolicy,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum MediaEvent {
    Connected { engine: EngineKind, key_size: E2eeKeySize },
    Disconnected { reason: String },
    ParticipantJoined { identity: String, name: String },
    ParticipantLeft { identity: String },
    DataReceived { sender: String, payload: Vec<u8> },
    E2eeError { participant: String, message: String },
    EscalationRequested { target: EngineKind, transport_mode: TransportMode, reason: String },
    NetworkError { message: String },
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
