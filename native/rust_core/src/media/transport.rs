//! Transport mode tuning, ICE filtering, adaptive non-simulcast bitrate tiers,
//! and firewall/protocol error classification.
//!
//! Exact 1:1 parity with `app/public/js/transport.js` and `filterIceServers` in
//! `app/public/js/turn-room.js`.

use crate::media::{EngineKind, IceServerConfig, TransportMode};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IcePolicy {
    All,
    Relay,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BitrateTier {
    pub max_bitrate: u64,
    pub max_framerate: u32,
    pub screen_bitrate: u64,
    pub screen_fps: u32,
    pub simulcast: bool,
    pub dtx: bool,
    pub red: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FilteredIceConfig {
    pub ice_servers: Vec<IceServerConfig>,
    pub ice_transport_policy: IcePolicy,
    pub used_fallback_tcp: bool,
}

/// Exact parity with `WebinarTransport.resolveEffectiveMode`.
pub fn resolve_effective_mode(
    user_override: Option<TransportMode>,
    server_default: TransportMode,
    force_mode: bool,
) -> TransportMode {
    if force_mode {
        return server_default;
    }
    user_override.unwrap_or(server_default)
}

/// Exact parity with `WebinarTransport.getBitrateTier` & `tunePublishDefaults`.
/// Keeps `simulcast: false` so every client uploads once and 2 vCPU / 4 GB RAM
/// servers handle up to 10 peers comfortably.
pub fn get_bitrate_tier(mode: TransportMode, peer_count: usize) -> BitrateTier {
    let count = peer_count.max(1);
    let is_relay = matches!(mode, TransportMode::Tcp | TransportMode::Tls);
    let (max_bitrate, max_framerate, screen_bitrate, screen_fps) = if count >= 8 {
        if is_relay {
            (260_000, 12, 900_000, 10)
        } else {
            (350_000, 15, 1_200_000, 12)
        }
    } else if count >= 5 {
        if is_relay {
            (400_000, 16, 1_100_000, 12)
        } else {
            (550_000, 20, 1_500_000, 15)
        }
    } else if is_relay {
        (650_000, 20, 1_200_000, 15)
    } else {
        (900_000, 24, 1_800_000, 15)
    };
    BitrateTier {
        max_bitrate,
        max_framerate,
        screen_bitrate,
        screen_fps,
        simulcast: false,
        dtx: true,
        red: !is_relay,
    }
}

/// Returns true for UDP-only ICE candidate strings (must be dropped in TCP mode).
pub fn is_udp_only_candidate(candidate: &str) -> bool {
    if candidate.is_empty() {
        return false;
    }
    let lower = candidate.to_ascii_lowercase();
    lower.contains(" udp ") && !lower.contains(" tcp ")
}

/// Strips UDP-only `a=candidate:` lines from SDP while preserving line endings.
pub fn strip_udp_candidates_from_sdp(sdp: &str) -> String {
    if sdp.is_empty() {
        return String::new();
    }
    sdp.lines()
        .filter(|line| {
            let trimmed = line.trim_end_matches('\r');
            if !trimmed.to_ascii_lowercase().starts_with("a=candidate:") {
                return true;
            }
            !is_udp_only_candidate(trimmed)
        })
        .map(|line| line.trim_end_matches('\r'))
        .collect::<Vec<_>>()
        .join("\r\n")
}

/// Removes duplicate `turns:...?transport=udp` URLs so allocations aren't doubled.
pub fn clean_livekit_turn_servers(servers: &[IceServerConfig]) -> Vec<IceServerConfig> {
    servers
        .iter()
        .filter_map(|s| {
            let urls: Vec<String> = s
                .urls
                .iter()
                .filter(|u| !(u.starts_with("turns:") && u.contains("transport=udp")))
                .cloned()
                .collect();
            if urls.is_empty() {
                None
            } else {
                Some(IceServerConfig {
                    urls,
                    username: s.username.clone(),
                    password: s.password.clone(),
                })
            }
        })
        .collect()
}

/// Exact parity with `filterIceServers` in `app/public/js/turn-room.js`.
pub fn filter_turn_ice_servers(
    servers: &[IceServerConfig],
    mode: TransportMode,
    engine: EngineKind,
) -> FilteredIceConfig {
    // P2P 1:1 mode strictly uses internal STUN + host candidates (never TURN relay).
    if engine == EngineKind::P2p {
        let stun_only: Vec<IceServerConfig> = servers
            .iter()
            .filter_map(|s| {
                let urls: Vec<String> = s
                    .urls
                    .iter()
                    .filter(|u| u.starts_with("stun:"))
                    .cloned()
                    .collect();
                if urls.is_empty() {
                    None
                } else {
                    Some(IceServerConfig {
                        urls,
                        username: String::new(),
                        password: String::new(),
                    })
                }
            })
            .collect();
        return FilteredIceConfig {
            ice_servers: if stun_only.is_empty() {
                servers.to_vec()
            } else {
                stun_only
            },
            ice_transport_policy: IcePolicy::All,
            used_fallback_tcp: false,
        };
    }

    filter_turn_ice_servers_inner(servers, mode, false)
}

fn filter_turn_ice_servers_inner(
    servers: &[IceServerConfig],
    mode: TransportMode,
    is_fallback: bool,
) -> FilteredIceConfig {
    match mode {
        TransportMode::Tls => {
            let tls_only: Vec<IceServerConfig> = servers
                .iter()
                .filter_map(|s| {
                    let urls: Vec<String> = s
                        .urls
                        .iter()
                        .filter(|u| u.starts_with("turns:") && !u.contains("transport=udp"))
                        .cloned()
                        .collect();
                    if urls.is_empty() {
                        None
                    } else {
                        Some(IceServerConfig {
                            urls,
                            username: s.username.clone(),
                            password: s.password.clone(),
                        })
                    }
                })
                .collect();
            if !tls_only.is_empty() {
                return FilteredIceConfig {
                    ice_servers: tls_only,
                    ice_transport_policy: IcePolicy::Relay,
                    used_fallback_tcp: false,
                };
            }
            filter_turn_ice_servers_inner(servers, TransportMode::Tcp, true)
        }
        TransportMode::Tcp => {
            let tcp_only: Vec<IceServerConfig> = servers
                .iter()
                .filter_map(|s| {
                    let urls: Vec<String> = s
                        .urls
                        .iter()
                        .filter(|u| {
                            (u.starts_with("turn:") || u.starts_with("turns:"))
                                && u.contains("transport=tcp")
                        })
                        .cloned()
                        .collect();
                    let plain_turn: Vec<String> = urls
                        .iter()
                        .filter(|u| u.starts_with("turn:"))
                        .cloned()
                        .collect();
                    let chosen = if !plain_turn.is_empty() {
                        plain_turn
                    } else {
                        urls
                    };
                    if chosen.is_empty() {
                        None
                    } else {
                        Some(IceServerConfig {
                            urls: chosen,
                            username: s.username.clone(),
                            password: s.password.clone(),
                        })
                    }
                })
                .collect();
            FilteredIceConfig {
                ice_servers: if tcp_only.is_empty() {
                    servers.to_vec()
                } else {
                    tcp_only
                },
                ice_transport_policy: IcePolicy::Relay,
                used_fallback_tcp: is_fallback,
            }
        }
        TransportMode::Auto => {
            let auto_list: Vec<IceServerConfig> = servers
                .iter()
                .filter_map(|s| {
                    let urls: Vec<String> = s
                        .urls
                        .iter()
                        .filter(|u| u.starts_with("stun:") || u.starts_with("turn:"))
                        .cloned()
                        .collect();
                    if urls.is_empty() {
                        None
                    } else {
                        Some(IceServerConfig {
                            urls,
                            username: s.username.clone(),
                            password: s.password.clone(),
                        })
                    }
                })
                .collect();
            FilteredIceConfig {
                ice_servers: if auto_list.is_empty() {
                    servers.to_vec()
                } else {
                    auto_list
                },
                ice_transport_policy: IcePolicy::All,
                used_fallback_tcp: false,
            }
        }
    }
}

/// Exact parity with `WebinarTransport.classifyNetworkError`.
pub fn classify_network_error(
    raw_err: &str,
    engine: EngineKind,
    transport_mode: TransportMode,
) -> String {
    let raw = raw_err.to_ascii_lowercase();
    let mode_label = match transport_mode {
        TransportMode::Auto => "AUTO",
        TransportMode::Tcp => "TCP",
        TransportMode::Tls => "TLS",
    };
    let eng_label = match engine {
        EngineKind::Livekit => "LIVEKIT",
        EngineKind::Turn => "TURN",
        EngineKind::P2p => "P2P",
    };

    if raw.contains("blocked") && raw.contains("turn") {
        return format!("Network blocked TURN relay ({mode_label}). Check your firewall or switch protocol.");
    }
    if engine == EngineKind::P2p {
        return "Direct P2P failed (strict NAT or firewall). Ask the host to switch to LiveKit or TURN.".into();
    }
    if engine == EngineKind::Turn && transport_mode == TransportMode::Tls {
        return "Could not reach TURN/TLS relay (port 18901/TLS blocked). Ask the host to switch to Auto/TCP or check firewall.".into();
    }
    if engine == EngineKind::Turn && transport_mode == TransportMode::Tcp {
        return "Could not connect via TURN/TCP. Check firewall or ask the host to switch to LiveKit.".into();
    }
    if engine == EngineKind::Turn {
        return "TURN relay connection failed on your network. Try switching to TCP/TLS or ask the host to use LiveKit.".into();
    }
    if transport_mode == TransportMode::Tls {
        return "Network blocked the room TLS relay mode. Check firewall or ask the host to switch to Auto.".into();
    }
    if transport_mode == TransportMode::Tcp {
        return "ICE/TCP connection failed on your network. Check firewall or ask the host to switch to Auto.".into();
    }
    if raw.contains("websocket") || raw.contains("signaling") || raw.contains("closed before") {
        return "Could not reach room signaling server. Check your internet connection or VPN/firewall.".into();
    }
    format!("Could not sync with room protocol ({eng_label} · {mode_label}). Check your network or firewall.")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_servers() -> Vec<IceServerConfig> {
        vec![IceServerConfig {
            urls: vec![
                "stun:turn.example.com:18900".into(),
                "turn:turn.example.com:18900?transport=udp".into(),
                "turn:turn.example.com:18900?transport=tcp".into(),
                "turns:turn.example.com:18901?transport=udp".into(),
                "turns:turn.example.com:18901?transport=tcp".into(),
            ],
            username: "u".into(),
            password: "p".into(),
        }]
    }

    #[test]
    fn bitrate_tiers_match_transport_js_exactly() {
        let t2 = get_bitrate_tier(TransportMode::Auto, 2);
        assert_eq!((t2.max_bitrate, t2.max_framerate, t2.screen_bitrate, t2.screen_fps), (900_000, 24, 1_800_000, 15));
        assert!(!t2.simulcast && t2.dtx && t2.red);

        let t6_tcp = get_bitrate_tier(TransportMode::Tcp, 6);
        assert_eq!((t6_tcp.max_bitrate, t6_tcp.max_framerate, t6_tcp.screen_bitrate, t6_tcp.screen_fps), (400_000, 16, 1_100_000, 12));
        assert!(!t6_tcp.red);

        let t10_tls = get_bitrate_tier(TransportMode::Tls, 10);
        assert_eq!((t10_tls.max_bitrate, t10_tls.max_framerate, t10_tls.screen_bitrate, t10_tls.screen_fps), (260_000, 12, 900_000, 10));
        assert!(!t10_tls.simulcast && t10_tls.dtx && !t10_tls.red);
    }

    #[test]
    fn sdp_udp_stripping_keeps_tcp_candidates() {
        let sdp = "v=0\r\na=candidate:1 1 UDP 2122 10.0.0.1 5000 typ host\r\na=candidate:2 1 TCP 1518 10.0.0.1 9 typ host tcptype active\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
        let out = strip_udp_candidates_from_sdp(sdp);
        assert!(!out.contains("1 1 UDP 2122"));
        assert!(out.contains("2 1 TCP 1518"));
        assert!(out.contains("m=audio 9"));
    }

    #[test]
    fn ice_filtering_parity_for_auto_tcp_tls_and_p2p() {
        let s = sample_servers();
        let tls = filter_turn_ice_servers(&s, TransportMode::Tls, EngineKind::Turn);
        assert_eq!(tls.ice_transport_policy, IcePolicy::Relay);
        assert_eq!(tls.ice_servers[0].urls, vec!["turns:turn.example.com:18901?transport=tcp"]);
        assert!(!tls.used_fallback_tcp);

        let tcp = filter_turn_ice_servers(&s, TransportMode::Tcp, EngineKind::Turn);
        assert_eq!(tcp.ice_transport_policy, IcePolicy::Relay);
        assert_eq!(tcp.ice_servers[0].urls, vec!["turn:turn.example.com:18900?transport=tcp"]);

        let auto = filter_turn_ice_servers(&s, TransportMode::Auto, EngineKind::Turn);
        assert_eq!(auto.ice_transport_policy, IcePolicy::All);
        assert!(auto.ice_servers[0].urls.iter().all(|u| u.starts_with("stun:") || u.starts_with("turn:")));

        let p2p = filter_turn_ice_servers(&s, TransportMode::Tls, EngineKind::P2p);
        assert_eq!(p2p.ice_transport_policy, IcePolicy::All);
        assert_eq!(p2p.ice_servers[0].urls, vec!["stun:turn.example.com:18900"]);
        assert!(p2p.ice_servers[0].username.is_empty());
    }

    #[test]
    fn tls_falls_back_to_tcp_when_no_turns_url_exists() {
        let no_turns = vec![IceServerConfig {
            urls: vec!["turn:turn.example.com:18900?transport=tcp".into()],
            username: "u".into(),
            password: "p".into(),
        }];
        let res = filter_turn_ice_servers(&no_turns, TransportMode::Tls, EngineKind::Turn);
        assert!(res.used_fallback_tcp);
        assert_eq!(res.ice_transport_policy, IcePolicy::Relay);
    }

    #[test]
    fn classify_network_errors_are_clear_and_actionable() {
        assert!(classify_network_error("ICE timed out", EngineKind::Turn, TransportMode::Tls).contains("18901/TLS"));
        assert!(classify_network_error("failed", EngineKind::P2p, TransportMode::Auto).contains("Direct P2P failed"));
        assert!(classify_network_error("websocket error", EngineKind::Livekit, TransportMode::Auto).contains("signaling server"));
        assert!(classify_network_error("TURN blocked", EngineKind::Turn, TransportMode::Tcp).contains("blocked TURN relay"));
    }

    #[test]
    fn resolve_effective_mode_respects_server_force() {
        assert_eq!(resolve_effective_mode(Some(TransportMode::Tls), TransportMode::Tcp, true), TransportMode::Tcp);
        assert_eq!(resolve_effective_mode(Some(TransportMode::Tls), TransportMode::Auto, false), TransportMode::Tls);
        assert_eq!(resolve_effective_mode(None, TransportMode::Tcp, false), TransportMode::Tcp);
    }
}
