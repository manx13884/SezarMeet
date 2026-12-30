//! Windows Phase 4 backend: WGC single-window/monitor capture, WASAPI process-excluded
//! desktop audio loopback (`AUDCLNT_PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE`),
//! and `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` Mirror Shield.
//!
//! Hardware-compiled on Windows CI (`windows-latest`); pure config structs remain
//! unit-testable on Linux dev VMs.

#[cfg(target_os = "windows")]
use crate::capture::{AudioLoopbackExclusionPlan, CaptureSource, MediaDeviceInfo};

/// Exact Win32 `WASAPI` constant: excludes target process & all child processes.
pub const AUDCLNT_PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE: u32 = 1;
/// Exact Win32 `SetWindowDisplayAffinity` constant hiding the window from screen capture.
pub const WDA_EXCLUDEFROMCAPTURE: u32 = 0x0000_0011;
pub const WDA_NONE: u32 = 0x0000_0000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WasapiProcessLoopbackConfig {
    pub target_process_id: u32,
    pub loopback_mode: u32,
    pub sample_rate: u32,
    pub channels: u16,
    pub bits_per_sample: u16,
}

impl WasapiProcessLoopbackConfig {
    pub fn exclude_self(own_pid: u32) -> Self {
        Self {
            target_process_id: own_pid,
            loopback_mode: AUDCLNT_PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE,
            sample_rate: 48_000,
            channels: 2,
            bits_per_sample: 16,
        }
    }
}

#[cfg(target_os = "windows")]
pub fn list_sources() -> Vec<CaptureSource> {
    use crate::capture::CaptureSourceKind;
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
                out.push(CaptureSource {
                    id: format!(
                        "{}:{}",
                        if kind == CaptureSourceKind::Screen { "screen" } else { "window" },
                        src.id()
                    ),
                    name: title.clone(),
                    kind,
                    width: 1920,
                    height: 1080,
                    thumbnail_png_b64: String::new(),
                    is_self_window: title.to_ascii_lowercase().contains("sezarmeet"),
                });
            }
        }
    }
    out
}

#[cfg(target_os = "windows")]
pub fn discover_loopback_exclusion(own_pid: u32) -> AudioLoopbackExclusionPlan {
    let cfg = WasapiProcessLoopbackConfig::exclude_self(own_pid);
    AudioLoopbackExclusionPlan {
        backend: "wasapi-process-loopback".into(),
        supported: true,
        own_pid: cfg.target_process_id,
        excluded_sink_inputs: vec![format!("pid-tree:{}", cfg.target_process_id)],
        detail: format!(
            "WASAPI AUDCLNT_PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE ready (PID {}, {}Hz/{}ch).",
            cfg.target_process_id, cfg.sample_rate, cfg.channels
        ),
    }
}

#[cfg(target_os = "windows")]
pub fn list_media_devices() -> Vec<MediaDeviceInfo> {
    let mut out = vec![MediaDeviceInfo {
        id: "default".into(),
        label: "System default microphone".into(),
        kind: "audioinput".into(),
        is_default: true,
    }];
    let mut outputs = vec![MediaDeviceInfo {
        id: "default".into(),
        label: "System default speaker".into(),
        kind: "audiooutput".into(),
        is_default: true,
    }];

    if let Ok(audio) = livekit::prelude::PlatformAudio::new() {
        for dev in audio.recording_devices() {
            let id = dev.id.as_str().trim().to_string();
            let name = dev.name.trim().to_string();
            if !name.is_empty() {
                out.push(MediaDeviceInfo {
                    id: if id.is_empty() { dev.index.to_string() } else { id },
                    label: name,
                    kind: "audioinput".into(),
                    is_default: false,
                });
            }
        }
        for dev in audio.playout_devices() {
            let id = dev.id.as_str().trim().to_string();
            let name = dev.name.trim().to_string();
            if !name.is_empty() {
                outputs.push(MediaDeviceInfo {
                    id: if id.is_empty() { dev.index.to_string() } else { id },
                    label: name,
                    kind: "audiooutput".into(),
                    is_default: false,
                });
            }
        }
    }

    out.extend(outputs);
    out.push(MediaDeviceInfo {
        id: "default".into(),
        label: "System default camera".into(),
        kind: "videoinput".into(),
        is_default: true,
    });
    out
}

#[cfg(target_os = "windows")]
pub fn set_window_display_affinity(hwnd: usize, exclude: bool) -> Result<bool, String> {
    extern "system" {
        fn SetWindowDisplayAffinity(hwnd: *mut core::ffi::c_void, affinity: u32) -> i32;
    }
    if hwnd == 0 {
        return Err("Invalid HWND (0).".into());
    }
    let affinity = if exclude { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE };
    let ok = unsafe { SetWindowDisplayAffinity(hwnd as *mut core::ffi::c_void, affinity) };
    if ok == 0 {
        Err("SetWindowDisplayAffinity returned FALSE (requires Windows 10 2004+).".into())
    } else {
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wasapi_loopback_config_excludes_own_process_tree() {
        let cfg = WasapiProcessLoopbackConfig::exclude_self(1234);
        assert_eq!(cfg.target_process_id, 1234);
        assert_eq!(cfg.loopback_mode, AUDCLNT_PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE);
        assert_eq!((cfg.sample_rate, cfg.channels), (48_000, 2));
        assert_eq!(WDA_EXCLUDEFROMCAPTURE, 0x11);
    }
}
