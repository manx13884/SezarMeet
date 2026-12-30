//! Linux screen/window enumeration + PipeWire/PulseAudio process-excluded desktop audio loopback.

use crate::capture::{AudioLoopbackExclusionPlan, CaptureSource, CaptureSourceKind, MediaDeviceInfo};
use std::process::Command;

/// Parses `pactl list sink-inputs` output and returns the sink-input IDs that
/// belong to `own_pid` (so SezarMeet's own audio is excluded from loopback capture).
pub fn parse_pactl_sink_inputs_for_pid(raw: &str, own_pid: u32) -> Vec<String> {
    let mut excluded = Vec::new();
    let mut current_id: Option<String> = None;
    let mut current_pid: Option<u32> = None;
    let mut current_app: String = String::new();

    let flush = |id: &Option<String>, pid: Option<u32>, app: &str, out: &mut Vec<String>| {
        if let Some(id_str) = id {
            let pid_match = pid == Some(own_pid);
            let app_lower = app.to_ascii_lowercase();
            let app_match = app_lower.contains("sezarmeet") || app_lower.contains("sezar_meet");
            if pid_match || app_match {
                out.push(id_str.clone());
            }
        }
    };

    for line in raw.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("Sink Input #") {
            flush(&current_id, current_pid, &current_app, &mut excluded);
            current_id = Some(rest.trim().to_string());
            current_pid = None;
            current_app.clear();
        } else if let Some(val) = trimmed.strip_prefix("application.process.id =") {
            let cleaned = val.trim().trim_matches('"');
            current_pid = cleaned.parse::<u32>().ok();
        } else if let Some(val) = trimmed.strip_prefix("application.name =") {
            current_app = val.trim().trim_matches('"').to_string();
        }
    }
    flush(&current_id, current_pid, &current_app, &mut excluded);
    excluded
}

/// Parses `pactl list short sources` / `sinks` lines into `MediaDeviceInfo`.
pub fn parse_pactl_short_devices(raw: &str, kind: &str) -> Vec<MediaDeviceInfo> {
    let mut out = vec![MediaDeviceInfo {
        id: "default".into(),
        label: if kind == "audiooutput" {
            "System default speaker".into()
        } else {
            "System default microphone".into()
        },
        kind: kind.into(),
        is_default: true,
    }];
    for line in raw.lines() {
        let mut cols = line.split('\t');
        let _idx = cols.next();
        let Some(name) = cols.next() else { continue };
        let name = name.trim();
        if name.is_empty() {
            continue;
        }
        if kind == "audioinput" && name.ends_with(".monitor") {
            continue;
        }
        out.push(MediaDeviceInfo {
            id: name.to_string(),
            label: name.to_string(),
            kind: kind.into(),
            is_default: false,
        });
    }
    out
}

pub fn has_graphical_display() -> bool {
    std::env::var_os("DISPLAY").map(|v| !v.is_empty()).unwrap_or(false)
        || std::env::var_os("WAYLAND_DISPLAY").map(|v| !v.is_empty()).unwrap_or(false)
}

#[cfg(target_os = "linux")]
pub fn list_sources() -> Vec<CaptureSource> {
    if !has_graphical_display() {
        return Vec::new();
    }
    use livekit::webrtc::desktop_capturer::{
        DesktopCaptureSourceType, DesktopCapturer, DesktopCapturerOptions,
    };

    let mut out = Vec::new();
    for (stype, kind) in [
        (DesktopCaptureSourceType::Screen, CaptureSourceKind::Screen),
        (DesktopCaptureSourceType::Window, CaptureSourceKind::Window),
    ] {
        let mut opts = DesktopCapturerOptions::new(stype);
        opts.set_include_cursor(true);
        if let Some(cap) = DesktopCapturer::new(opts) {
            for src in cap.get_source_list() {
                let title = src.title();
                let is_self = title.to_ascii_lowercase().contains("sezarmeet");
                out.push(CaptureSource {
                    id: format!(
                        "{}:{}",
                        if kind == CaptureSourceKind::Screen { "screen" } else { "window" },
                        src.id()
                    ),
                    name: if title.is_empty() {
                        if kind == CaptureSourceKind::Screen {
                            format!("Display {}", src.id())
                        } else {
                            format!("Window {}", src.id())
                        }
                    } else {
                        title
                    },
                    kind,
                    width: 1920,
                    height: 1080,
                    thumbnail_png_b64: String::new(),
                    is_self_window: is_self,
                });
            }
        }
    }
    out
}

pub fn discover_loopback_exclusion(own_pid: u32) -> AudioLoopbackExclusionPlan {
    let raw = Command::new("pactl")
        .args(["list", "sink-inputs"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string());

    match raw {
        Some(txt) => {
            let excluded = parse_pactl_sink_inputs_for_pid(&txt, own_pid);
            let count = excluded.len();
            AudioLoopbackExclusionPlan {
                backend: "pipewire-pulse".into(),
                supported: true,
                own_pid,
                excluded_sink_inputs: excluded,
                detail: format!(
                    "PipeWire/PulseAudio loopback ready — excluding {count} SezarMeet sink-input(s) (PID {own_pid})."
                ),
            }
        }
        None => AudioLoopbackExclusionPlan {
            backend: "pipewire-pulse".into(),
            supported: false,
            own_pid,
            excluded_sink_inputs: Vec::new(),
            detail: "PipeWire/PulseAudio daemon not reachable (headless environment or no pactl).".into(),
        },
    }
}

/// Parses verbose `pactl list sources` / `sinks` output to extract both exact
/// PipeWire/PulseAudio device names and human-readable `Description:` labels.
pub fn parse_pactl_verbose_devices(raw: &str, kind: &str) -> Vec<MediaDeviceInfo> {
    let mut out = vec![MediaDeviceInfo {
        id: "default".into(),
        label: if kind == "audiooutput" {
            "System default speaker".into()
        } else {
            "System default microphone".into()
        },
        kind: kind.into(),
        is_default: true,
    }];
    let header_prefix = if kind == "audiooutput" { "Sink #" } else { "Source #" };
    let mut cur_name: Option<String> = None;
    let mut cur_desc: Option<String> = None;

    let flush = |name: &Option<String>, desc: &Option<String>, list: &mut Vec<MediaDeviceInfo>| {
        if let Some(n) = name {
            let trimmed = n.trim();
            if trimmed.is_empty() {
                return;
            }
            if kind == "audioinput" && trimmed.ends_with(".monitor") {
                return;
            }
            let label = desc
                .as_deref()
                .map(str::trim)
                .filter(|d| !d.is_empty())
                .unwrap_or(trimmed);
            list.push(MediaDeviceInfo {
                id: trimmed.to_string(),
                label: label.to_string(),
                kind: kind.into(),
                is_default: false,
            });
        }
    };

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with(header_prefix) {
            flush(&cur_name, &cur_desc, &mut out);
            cur_name = None;
            cur_desc = None;
        } else if let Some(val) = trimmed.strip_prefix("Name:") {
            cur_name = Some(val.trim().to_string());
        } else if let Some(val) = trimmed.strip_prefix("Description:") {
            cur_desc = Some(val.trim().to_string());
        }
    }
    flush(&cur_name, &cur_desc, &mut out);
    out
}

/// Parses ALSA `arecord -l` / `aplay -l` lines as fallback when `pactl` is unavailable.
pub fn parse_alsa_list_devices(raw: &str, kind: &str) -> Vec<MediaDeviceInfo> {
    let mut out = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        // Example: "card 0: PCH [HDA Intel PCH], device 0: ALC257 Analog [ALC257 Analog]"
        if !trimmed.starts_with("card ") {
            continue;
        }
        let card_num = trimmed
            .strip_prefix("card ")
            .and_then(|s| s.split(':').next())
            .map(str::trim)
            .unwrap_or("");
        let dev_part = trimmed.split(", device ").nth(1).unwrap_or("");
        let dev_num = dev_part.split(':').next().map(str::trim).unwrap_or("0");
        if card_num.is_empty() {
            continue;
        }
        let card_name = trimmed
            .split('[')
            .nth(1)
            .and_then(|s| s.split(']').next())
            .map(str::trim)
            .unwrap_or("ALSA Audio");
        let dev_name = dev_part
            .split('[')
            .nth(1)
            .and_then(|s| s.split(']').next())
            .map(str::trim)
            .unwrap_or("");
        let label = if dev_name.is_empty() || dev_name == card_name {
            card_name.to_string()
        } else {
            format!("{card_name} — {dev_name}")
        };
        out.push(MediaDeviceInfo {
            id: format!("plughw:{card_num},{dev_num}"),
            label,
            kind: kind.into(),
            is_default: false,
        });
    }
    out
}

pub fn list_media_devices() -> Vec<MediaDeviceInfo> {
    let mut devices = Vec::new();

    // Audio inputs (prefer verbose `pactl list sources` for human names, fallback to short & ALSA)
    let mut audio_in = Command::new("pactl")
        .args(["list", "sources"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| parse_pactl_verbose_devices(&String::from_utf8_lossy(&o.stdout), "audioinput"))
        .unwrap_or_default();
    if audio_in.len() <= 1 {
        let short_in = Command::new("pactl")
            .args(["list", "short", "sources"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default();
        audio_in = parse_pactl_short_devices(&short_in, "audioinput");
    }
    if audio_in.len() <= 1 {
        if let Some(alsa) = Command::new("arecord")
            .arg("-l")
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        {
            audio_in.extend(parse_alsa_list_devices(&alsa, "audioinput"));
        }
    }
    devices.extend(audio_in);

    // Audio outputs
    let mut audio_out = Command::new("pactl")
        .args(["list", "sinks"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| parse_pactl_verbose_devices(&String::from_utf8_lossy(&o.stdout), "audiooutput"))
        .unwrap_or_default();
    if audio_out.len() <= 1 {
        let short_out = Command::new("pactl")
            .args(["list", "short", "sinks"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default();
        audio_out = parse_pactl_short_devices(&short_out, "audiooutput");
    }
    if audio_out.len() <= 1 {
        if let Some(alsa) = Command::new("aplay")
            .arg("-l")
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        {
            audio_out.extend(parse_alsa_list_devices(&alsa, "audiooutput"));
        }
    }
    devices.extend(audio_out);

    // Video inputs (sorted /dev/video* reading real sysfs names & skipping metadata-only nodes)
    devices.push(MediaDeviceInfo {
        id: "default".into(),
        label: "System default camera".into(),
        kind: "videoinput".into(),
        is_default: true,
    });
    if let Ok(entries) = std::fs::read_dir("/dev") {
        let mut video_nodes: Vec<(u32, String)> = Vec::new();
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if let Some(num_str) = name.strip_prefix("video") {
                if let Ok(idx) = num_str.parse::<u32>() {
                    video_nodes.push((idx, name));
                }
            }
        }
        video_nodes.sort_by_key(|(idx, _)| *idx);
        for (_idx, name) in video_nodes {
            // Multi-node V4L2 webcams expose index=0 for video capture and index=1 for metadata.
            let sys_base = format!("/sys/class/video4linux/{name}");
            let v4l_index = std::fs::read_to_string(format!("{sys_base}/index"))
                .ok()
                .and_then(|s| s.trim().parse::<u32>().ok())
                .unwrap_or(0);
            if v4l_index != 0 {
                continue;
            }
            let hw_name = std::fs::read_to_string(format!("{sys_base}/name"))
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("Camera ({name})"));
            devices.push(MediaDeviceInfo {
                id: format!("/dev/{name}"),
                label: hw_name,
                kind: "videoinput".into(),
                is_default: false,
            });
        }
    }
    devices
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excludes_own_pid_and_sezarmeet_sink_inputs_only() {
        let sample = r#"
Sink Input #14
    Properties:
        application.name = "Firefox"
        application.process.id = "9001"
Sink Input #27
    Properties:
        application.name = "AudioStream"
        application.process.id = "4242"
Sink Input #31
    Properties:
        application.name = "SezarMeet Native"
        application.process.id = "7777"
"#;
        let out = parse_pactl_sink_inputs_for_pid(sample, 4242);
        assert_eq!(out, vec!["27", "31"]);
    }

    #[test]
    fn parses_pactl_short_sources_skipping_monitor_devices() {
        let sample = "1\talsa_input.pci-0000.analog-stereo\tPipeWire\ts32le\n2\talsa_output.pci.monitor\tPipeWire\ts32le\n";
        let devs = parse_pactl_short_devices(sample, "audioinput");
        assert_eq!(devs.len(), 2);
        assert_eq!(devs[1].id, "alsa_input.pci-0000.analog-stereo");
    }

    #[test]
    fn parses_pactl_verbose_devices_with_human_descriptions() {
        let sample = r#"
Source #42
    State: RUNNING
    Name: alsa_input.usb-Logitech_Brio-00.analog-stereo
    Description: Logitech BRIO Microphone
Source #43
    Name: alsa_output.pci-0000.monitor
    Description: Monitor of Built-in Audio
"#;
        let devs = parse_pactl_verbose_devices(sample, "audioinput");
        assert_eq!(devs.len(), 2);
        assert_eq!(devs[1].id, "alsa_input.usb-Logitech_Brio-00.analog-stereo");
        assert_eq!(devs[1].label, "Logitech BRIO Microphone");
    }

    #[test]
    fn parses_alsa_arecord_fallback_devices() {
        let sample = "**** List of CAPTURE Hardware Devices ****\ncard 0: PCH [HDA Intel PCH], device 0: ALC257 Analog [ALC257 Analog]\n";
        let devs = parse_alsa_list_devices(sample, "audioinput");
        assert_eq!(devs.len(), 1);
        assert_eq!(devs[0].id, "plughw:0,0");
        assert_eq!(devs[0].label, "HDA Intel PCH — ALC257 Analog");
    }
}
