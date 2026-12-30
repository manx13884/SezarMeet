//! Phase 4: Native single-window / screen capture, quality presets, Mirror Shield,
//! and process-excluded desktop audio loopback (zero echo).
//!
//! Platform backends:
//! - Linux (`linux.rs`): `libwebrtc::desktop_capturer` (when X11/Wayland active) +
//!   `PipeWire`/`PulseAudio` sink-input discovery excluding SezarMeet's own PID.
//! - Windows (`windows.rs`): WGC monitor/window capture + `WASAPI`
//!   `AUDCLNT_PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE` +
//!   `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` (compiled on Windows CI).

use serde::{Deserialize, Serialize};

pub mod linux;
pub mod stream;
pub mod windows;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CaptureSourceKind {
    Screen,
    Window,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureSource {
    pub id: String,
    pub name: String,
    pub kind: CaptureSourceKind,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub thumbnail_png_b64: String,
    #[serde(default)]
    pub is_self_window: bool,
}

/// Exact 1:1 parity with `SCREEN_PRESETS` in `app/public/js/features.js`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ScreenQuality {
    Low,
    Medium,
    High,
}

impl Default for ScreenQuality {
    fn default() -> Self {
        Self::Medium
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenQualityPreset {
    pub id: ScreenQuality,
    pub label: &'static str,
    pub short_label: &'static str,
    pub width: u32,
    pub height: u32,
    pub frame_rate: u32,
    pub max_bitrate: u64,
}

impl ScreenQuality {
    pub fn from_str_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "low" => Self::Low,
            "high" => Self::High,
            _ => Self::Medium,
        }
    }

    pub fn preset(self) -> ScreenQualityPreset {
        match self {
            Self::Low => ScreenQualityPreset {
                id: Self::Low,
                label: "Low",
                short_label: "720p · 15fps",
                width: 1280,
                height: 720,
                frame_rate: 15,
                max_bitrate: 800_000,
            },
            Self::Medium => ScreenQualityPreset {
                id: Self::Medium,
                label: "Medium",
                short_label: "1080p · 30fps",
                width: 1920,
                height: 1080,
                frame_rate: 30,
                max_bitrate: 2_000_000,
            },
            Self::High => ScreenQualityPreset {
                id: Self::High,
                label: "High",
                short_label: "1440p · 60fps",
                width: 2560,
                height: 1440,
                frame_rate: 60,
                max_bitrate: 4_500_000,
            },
        }
    }
}

/// Mirror Shield privacy mode protecting recursive self-share infinity mirrors.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MirrorShieldMode {
    Off,
    Blur,
    Brand,
}

impl Default for MirrorShieldMode {
    fn default() -> Self {
        Self::Blur
    }
}

impl MirrorShieldMode {
    pub fn from_str_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "off" => Self::Off,
            "brand" => Self::Brand,
            _ => Self::Blur,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaDeviceInfo {
    pub id: String,
    pub label: String,
    pub kind: String, // "audioinput" | "audiooutput" | "videoinput"
    #[serde(default)]
    pub is_default: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioLoopbackExclusionPlan {
    pub backend: String,
    pub supported: bool,
    pub own_pid: u32,
    pub excluded_sink_inputs: Vec<String>,
    pub detail: String,
}

pub fn list_sources() -> Vec<CaptureSource> {
    #[cfg(target_os = "windows")]
    {
        return windows::list_sources();
    }
    #[cfg(target_os = "linux")]
    {
        return linux::list_sources();
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        Vec::new()
    }
}

pub fn list_media_devices() -> Vec<MediaDeviceInfo> {
    #[cfg(target_os = "windows")]
    {
        return windows::list_media_devices();
    }
    #[cfg(target_os = "linux")]
    {
        return linux::list_media_devices();
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        Vec::new()
    }
}

pub fn discover_loopback_exclusion() -> AudioLoopbackExclusionPlan {
    let own_pid = std::process::id();
    #[cfg(target_os = "windows")]
    {
        return windows::discover_loopback_exclusion(own_pid);
    }
    #[cfg(target_os = "linux")]
    {
        return linux::discover_loopback_exclusion(own_pid);
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        AudioLoopbackExclusionPlan {
            backend: "unsupported".into(),
            supported: false,
            own_pid,
            excluded_sink_inputs: Vec::new(),
            detail: "Process-excluded desktop audio loopback is unavailable on this OS.".into(),
        }
    }
}

/// Applies OS-level window capture exclusion (`SetWindowDisplayAffinity` on Windows).
pub fn set_window_display_affinity(hwnd: usize, exclude: bool) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        return windows::set_window_display_affinity(hwnd, exclude);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (hwnd, exclude);
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn screen_quality_presets_match_features_js_exactly() {
        let low = ScreenQuality::Low.preset();
        assert_eq!((low.width, low.height, low.frame_rate, low.max_bitrate), (1280, 720, 15, 800_000));
        assert_eq!(low.short_label, "720p · 15fps");

        let med = ScreenQuality::Medium.preset();
        assert_eq!((med.width, med.height, med.frame_rate, med.max_bitrate), (1920, 1080, 30, 2_000_000));

        let high = ScreenQuality::High.preset();
        assert_eq!((high.width, high.height, high.frame_rate, high.max_bitrate), (2560, 1440, 60, 4_500_000));
    }

    #[test]
    fn mirror_shield_parsing_defaults_safely_to_blur() {
        assert_eq!(MirrorShieldMode::from_str_lossy("off"), MirrorShieldMode::Off);
        assert_eq!(MirrorShieldMode::from_str_lossy("brand"), MirrorShieldMode::Brand);
        assert_eq!(MirrorShieldMode::from_str_lossy("unknown"), MirrorShieldMode::Blur);
    }
}
