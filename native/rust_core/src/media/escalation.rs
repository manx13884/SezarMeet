//! Automatic session escalation coordinator (`P2P` → `TURN`/`LiveKit`,
//! `TURN` 4th peer → `LiveKit SFU`).
//!
//! Preserves room ID, E2EE passphrase, `e2eeKeySize`, mic/cam/screen states
//! cleanly across engine handoff.

use crate::crypto::E2eeKeySize;
use crate::media::{EngineKind, TransportMode};
use serde::{Deserialize, Serialize};

pub const TURN_MAX_PEERS: usize = 3;
pub const LIVEKIT_MAX_PEERS: usize = 10;

/// Snapshot of active media state carried seamlessly across escalation handoffs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EscalationContext {
    pub room_name: String,
    pub engine: EngineKind,
    pub transport_mode: TransportMode,
    pub e2ee_passphrase: String,
    pub e2ee_key_size: E2eeKeySize,
    pub mic_enabled: bool,
    pub cam_enabled: bool,
    pub screen_sharing: bool,
    pub desktop_audio_enabled: bool,
    pub is_host: bool,
    pub role: String,
    pub display_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EscalationPlan {
    pub from: EngineKind,
    pub target: EngineKind,
    pub transport_mode: TransportMode,
    pub reason: String,
    pub preserved_context: EscalationContext,
}

/// Evaluates whether the current peer count requires auto-escalation to a
/// higher-capacity engine (e.g., 4th peer joining TURN Mesh → LiveKit SFU).
pub fn evaluate_peer_count_escalation(
    ctx: &EscalationContext,
    peer_count: usize,
    livekit_enabled: bool,
    turn_enabled: bool,
) -> Option<EscalationPlan> {
    match ctx.engine {
        EngineKind::P2p if peer_count >= 3 => {
            let target = if livekit_enabled {
                EngineKind::Livekit
            } else if turn_enabled && peer_count <= TURN_MAX_PEERS {
                EngineKind::Turn
            } else {
                return None;
            };
            let mut preserved = ctx.clone();
            preserved.engine = target;
            Some(EscalationPlan {
                from: EngineKind::P2p,
                target,
                transport_mode: ctx.transport_mode,
                reason: format!("Direct P2P supports 2 peers; escalating ({peer_count} peers) to {:?}.", target),
                preserved_context: preserved,
            })
        }
        EngineKind::Turn if peer_count > TURN_MAX_PEERS => {
            if !livekit_enabled {
                return None;
            }
            let mut preserved = ctx.clone();
            preserved.engine = EngineKind::Livekit;
            Some(EscalationPlan {
                from: EngineKind::Turn,
                target: EngineKind::Livekit,
                transport_mode: ctx.transport_mode,
                reason: format!("TURN mesh reached {peer_count} peers (limit {TURN_MAX_PEERS}); escalating to LiveKit SFU."),
                preserved_context: preserved,
            })
        }
        _ => None,
    }
}

/// Builds an escalation plan from an explicit server `room:escalate` event.
pub fn build_server_escalation_plan(
    ctx: &EscalationContext,
    target_engine: EngineKind,
    target_mode: Option<TransportMode>,
    reason: String,
) -> EscalationPlan {
    let mode = target_mode.unwrap_or(ctx.transport_mode);
    let mut preserved = ctx.clone();
    preserved.engine = target_engine;
    preserved.transport_mode = mode;
    EscalationPlan {
        from: ctx.engine,
        target: target_engine,
        transport_mode: mode,
        reason,
        preserved_context: preserved,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_ctx(engine: EngineKind, key_size: E2eeKeySize) -> EscalationContext {
        EscalationContext {
            room_name: "standup-room".into(),
            engine,
            transport_mode: TransportMode::Tcp,
            e2ee_passphrase: "super-secret-e2ee-key-1234".into(),
            e2ee_key_size: key_size,
            mic_enabled: true,
            cam_enabled: false,
            screen_sharing: true,
            desktop_audio_enabled: true,
            is_host: true,
            role: "host".into(),
            display_name: "Alice".into(),
        }
    }

    #[test]
    fn turn_escalates_to_livekit_on_fourth_peer_preserving_all_state() {
        let ctx = base_ctx(EngineKind::Turn, E2eeKeySize::Aes128);
        assert!(evaluate_peer_count_escalation(&ctx, 3, true, true).is_none());

        let plan = evaluate_peer_count_escalation(&ctx, 4, true, true).expect("must escalate");
        assert_eq!(plan.from, EngineKind::Turn);
        assert_eq!(plan.target, EngineKind::Livekit);
        assert_eq!(plan.preserved_context.room_name, "standup-room");
        assert_eq!(plan.preserved_context.e2ee_passphrase, ctx.e2ee_passphrase);
        assert_eq!(plan.preserved_context.e2ee_key_size, E2eeKeySize::Aes128);
        assert_eq!(plan.preserved_context.transport_mode, TransportMode::Tcp);
        assert!(plan.preserved_context.mic_enabled);
        assert!(!plan.preserved_context.cam_enabled);
        assert!(plan.preserved_context.screen_sharing);
        assert!(plan.preserved_context.desktop_audio_enabled);
    }

    #[test]
    fn p2p_escalates_to_turn_for_three_peers_when_livekit_disabled() {
        let ctx = base_ctx(EngineKind::P2p, E2eeKeySize::Aes256);
        assert!(evaluate_peer_count_escalation(&ctx, 2, false, true).is_none());
        let plan = evaluate_peer_count_escalation(&ctx, 3, false, true).expect("must escalate");
        assert_eq!(plan.target, EngineKind::Turn);
        assert_eq!(plan.preserved_context.e2ee_key_size, E2eeKeySize::Aes256);
    }

    #[test]
    fn server_escalation_overrides_mode_when_specified() {
        let ctx = base_ctx(EngineKind::Turn, E2eeKeySize::Aes256);
        let plan = build_server_escalation_plan(
            &ctx,
            EngineKind::Livekit,
            Some(TransportMode::Tls),
            "4th participant joined".into(),
        );
        assert_eq!(plan.target, EngineKind::Livekit);
        assert_eq!(plan.transport_mode, TransportMode::Tls);
        assert_eq!(plan.preserved_context.transport_mode, TransportMode::Tls);
    }
}
