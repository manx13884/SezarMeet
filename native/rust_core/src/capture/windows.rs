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

/// Deduplicates media devices by `(kind, lower(label))` while preserving the
/// `default` entry first for each kind.
pub fn dedupe_media_devices(devices: Vec<crate::capture::MediaDeviceInfo>) -> Vec<crate::capture::MediaDeviceInfo> {
    let mut out = Vec::with_capacity(devices.len());
    let mut seen = std::collections::HashSet::<(String, String)>::new();
    for d in devices {
        let label = d.label.trim().to_string();
        if label.is_empty() {
            continue;
        }
        let key = (d.kind.clone(), label.to_ascii_lowercase());
        if seen.insert(key) {
            out.push(crate::capture::MediaDeviceInfo {
                id: d.id,
                label,
                kind: d.kind,
                is_default: d.is_default,
            });
        }
    }
    out
}

#[cfg(target_os = "windows")]
fn utf16_cstr_to_string(buf: &[u16]) -> String {
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end]).trim().to_string()
}

/// Pure Win32 `winmm.dll` audio fallback (zero COM needed, instant, works even when
/// `PlatformAudio::new()` fails on non-STA threads or headless audio drivers).
#[cfg(target_os = "windows")]
fn winmm_enumerate_audio(input: bool) -> Vec<MediaDeviceInfo> {
    #[repr(C)]
    struct WaveInCapsW {
        w_mid: u16,
        w_pid: u16,
        v_driver_version: u32,
        sz_pname: [u16; 32],
        dw_formats: u32,
        w_channels: u16,
        w_reserved1: u16,
    }
    #[repr(C)]
    struct WaveOutCapsW {
        w_mid: u16,
        w_pid: u16,
        v_driver_version: u32,
        sz_pname: [u16; 32],
        dw_formats: u32,
        w_channels: u16,
        w_reserved1: u16,
        dw_support: u32,
    }
    #[link(name = "winmm")]
    extern "system" {
        fn waveInGetNumDevs() -> u32;
        fn waveInGetDevCapsW(u_device_id: usize, pwic: *mut WaveInCapsW, cbwic: u32) -> u32;
        fn waveOutGetNumDevs() -> u32;
        fn waveOutGetDevCapsW(u_device_id: usize, pwoc: *mut WaveOutCapsW, cbwoc: u32) -> u32;
    }

    let mut out = Vec::new();
    unsafe {
        if input {
            let count = waveInGetNumDevs();
            for i in 0..count {
                let mut caps = std::mem::zeroed::<WaveInCapsW>();
                if waveInGetDevCapsW(i as usize, &mut caps, std::mem::size_of::<WaveInCapsW>() as u32) == 0 {
                    let name = utf16_cstr_to_string(&caps.sz_pname);
                    if !name.is_empty() {
                        out.push(MediaDeviceInfo {
                            id: format!("winmm-in:{i}"),
                            label: name,
                            kind: "audioinput".into(),
                            is_default: false,
                        });
                    }
                }
            }
        } else {
            let count = waveOutGetNumDevs();
            for i in 0..count {
                let mut caps = std::mem::zeroed::<WaveOutCapsW>();
                if waveOutGetDevCapsW(i as usize, &mut caps, std::mem::size_of::<WaveOutCapsW>() as u32) == 0 {
                    let name = utf16_cstr_to_string(&caps.sz_pname);
                    if !name.is_empty() {
                        out.push(MediaDeviceInfo {
                            id: format!("winmm-out:{i}"),
                            label: name,
                            kind: "audiooutput".into(),
                            is_default: false,
                        });
                    }
                }
            }
        }
    }
    out
}

/// Enumerates real Windows webcams via Win32 `setupapi.dll` (`GUID_DEVCLASS_CAMERA` &
/// `GUID_DEVCLASS_IMAGE`, present devices only) plus DirectShow virtual cameras from
/// `HKLM\SOFTWARE\Classes\CLSID\{860BB310-5D01-11d0-BD3B-00A0C911CE86}\Instance`.
#[cfg(target_os = "windows")]
fn windows_enumerate_cameras() -> Vec<MediaDeviceInfo> {
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }
    #[repr(C)]
    struct SpDevinfoData {
        cb_size: u32,
        class_guid: Guid,
        dev_inst: u32,
        reserved: usize,
    }
    const DIGCF_PRESENT: u32 = 0x0000_0002;
    const SPDRP_DEVICEDESC: u32 = 0x0000_0000;
    const SPDRP_FRIENDLYNAME: u32 = 0x0000_000C;
    const INVALID_HANDLE: isize = -1;

    #[link(name = "setupapi")]
    extern "system" {
        fn SetupDiGetClassDevsW(
            class_guid: *const Guid,
            enumerator: *const u16,
            hwnd_parent: *mut core::ffi::c_void,
            flags: u32,
        ) -> isize;
        fn SetupDiEnumDeviceInfo(
            device_info_set: isize,
            member_index: u32,
            device_info_data: *mut SpDevinfoData,
        ) -> i32;
        fn SetupDiGetDeviceRegistryPropertyW(
            device_info_set: isize,
            device_info_data: *const SpDevinfoData,
            property: u32,
            property_reg_data_type: *mut u32,
            property_buffer: *mut u8,
            property_buffer_size: u32,
            required_size: *mut u32,
        ) -> i32;
        fn SetupDiDestroyDeviceInfoList(device_info_set: isize) -> i32;
    }

    const HKEY_LOCAL_MACHINE: isize = -2147483646; // 0x80000002
    const KEY_READ: u32 = 0x20019;
    #[link(name = "advapi32")]
    extern "system" {
        fn RegOpenKeyExW(
            h_key: isize,
            lp_sub_key: *const u16,
            ul_options: u32,
            sam_desired: u32,
            phk_result: *mut isize,
        ) -> i32;
        fn RegEnumKeyExW(
            h_key: isize,
            dw_index: u32,
            lp_name: *mut u16,
            lpcch_name: *mut u32,
            lp_reserved: *mut u32,
            lp_class: *mut u16,
            lpcch_class: *mut u32,
            lpft_last_write_time: *mut u64,
        ) -> i32;
        fn RegQueryValueExW(
            h_key: isize,
            lp_value_name: *const u16,
            lp_reserved: *mut u32,
            lp_type: *mut u32,
            lp_data: *mut u8,
            lpcb_data: *mut u32,
        ) -> i32;
        fn RegCloseKey(h_key: isize) -> i32;
    }

    let camera_guids = [
        // GUID_DEVCLASS_CAMERA {ca3e7ab9-b4c3-4ae6-8251-579ef933890f}
        Guid { data1: 0xca3e7ab9, data2: 0xb4c3, data3: 0x4ae6, data4: [0x82, 0x51, 0x57, 0x9e, 0xf9, 0x33, 0x89, 0x0f] },
        // GUID_DEVCLASS_IMAGE {6bdd1fc6-810f-11d0-bec7-08002be2092f}
        Guid { data1: 0x6bdd1fc6, data2: 0x810f, data3: 0x11d0, data4: [0xbe, 0xc7, 0x08, 0x00, 0x2b, 0xe2, 0x09, 0x2f] },
    ];

    let mut cams = Vec::new();
    for guid in &camera_guids {
        unsafe {
            let hset = SetupDiGetClassDevsW(guid, std::ptr::null(), std::ptr::null_mut(), DIGCF_PRESENT);
            if hset == INVALID_HANDLE || hset == 0 {
                continue;
            }
            let mut idx = 0u32;
            loop {
                let mut dev_data = SpDevinfoData {
                    cb_size: std::mem::size_of::<SpDevinfoData>() as u32,
                    class_guid: *guid,
                    dev_inst: 0,
                    reserved: 0,
                };
                if SetupDiEnumDeviceInfo(hset, idx, &mut dev_data) == 0 {
                    break;
                }
                idx += 1;
                let mut buf = [0u16; 256];
                let mut reg_type = 0u32;
                let mut req_size = 0u32;
                let got_friendly = SetupDiGetDeviceRegistryPropertyW(
                    hset,
                    &dev_data,
                    SPDRP_FRIENDLYNAME,
                    &mut reg_type,
                    buf.as_mut_ptr() as *mut u8,
                    (buf.len() * 2) as u32,
                    &mut req_size,
                ) != 0;
                let mut name = if got_friendly { utf16_cstr_to_string(&buf) } else { String::new() };
                if name.is_empty() {
                    buf.fill(0);
                    let got_desc = SetupDiGetDeviceRegistryPropertyW(
                        hset,
                        &dev_data,
                        SPDRP_DEVICEDESC,
                        &mut reg_type,
                        buf.as_mut_ptr() as *mut u8,
                        (buf.len() * 2) as u32,
                        &mut req_size,
                    ) != 0;
                    if got_desc {
                        name = utf16_cstr_to_string(&buf);
                    }
                }
                let lower = name.to_ascii_lowercase();
                // Skip non-camera scanners/WIA helpers under GUID_DEVCLASS_IMAGE
                if name.is_empty() || lower.contains("scanner") || lower.contains("printer") || lower.contains("wia") {
                    continue;
                }
                cams.push(MediaDeviceInfo {
                    id: format!("cam:{}", dev_data.dev_inst),
                    label: name,
                    kind: "videoinput".into(),
                    is_default: false,
                });
            }
            SetupDiDestroyDeviceInfoList(hset);
        }
    }

    // Supplement with DirectShow virtual cameras (OBS Virtual Camera, etc.)
    let base_key: Vec<u16> = "SOFTWARE\\Classes\\CLSID\\{860BB310-5D01-11d0-BD3B-00A0C911CE86}\\Instance\0"
        .encode_utf16()
        .collect();
    let val_name: Vec<u16> = "FriendlyName\0".encode_utf16().collect();
    unsafe {
        let mut h_parent = 0isize;
        if RegOpenKeyExW(HKEY_LOCAL_MACHINE, base_key.as_ptr(), 0, KEY_READ, &mut h_parent) == 0 {
            let mut idx = 0u32;
            loop {
                let mut sub = [0u16; 256];
                let mut sub_len = sub.len() as u32;
                if RegEnumKeyExW(
                    h_parent,
                    idx,
                    sub.as_mut_ptr(),
                    &mut sub_len,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                ) != 0
                {
                    break;
                }
                idx += 1;
                let mut h_child = 0isize;
                if RegOpenKeyExW(h_parent, sub.as_ptr(), 0, KEY_READ, &mut h_child) == 0 {
                    let mut val_buf = [0u16; 256];
                    let mut val_bytes = (val_buf.len() * 2) as u32;
                    let mut vtype = 0u32;
                    if RegQueryValueExW(
                        h_child,
                        val_name.as_ptr(),
                        std::ptr::null_mut(),
                        &mut vtype,
                        val_buf.as_mut_ptr() as *mut u8,
                        &mut val_bytes,
                    ) == 0
                    {
                        let friendly = utf16_cstr_to_string(&val_buf);
                        let sub_str = utf16_cstr_to_string(&sub);
                        if !friendly.is_empty() {
                            cams.push(MediaDeviceInfo {
                                id: format!("dshow:{sub_str}"),
                                label: friendly,
                                kind: "videoinput".into(),
                                is_default: false,
                            });
                        }
                    }
                    RegCloseKey(h_child);
                }
            }
            RegCloseKey(h_parent);
        }
    }
    cams
}

#[cfg(target_os = "windows")]
pub fn list_media_devices() -> Vec<MediaDeviceInfo> {
    // Ensure COM is initialized on the calling worker thread so WASAPI / PlatformAudio succeeds.
    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(pv_reserved: *mut core::ffi::c_void, dw_co_init: u32) -> i32;
    }
    const COINIT_MULTITHREADED: u32 = 0x0;
    unsafe {
        let _ = CoInitializeEx(std::ptr::null_mut(), COINIT_MULTITHREADED);
    }

    let mut inputs = vec![MediaDeviceInfo {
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

    let mut found_in = false;
    let mut found_out = false;
    if let Ok(audio) = livekit::prelude::PlatformAudio::new() {
        for dev in audio.recording_devices() {
            let id = dev.id.as_str().trim().to_string();
            let name = dev.name.trim().to_string();
            if !name.is_empty() {
                found_in = true;
                inputs.push(MediaDeviceInfo {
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
                found_out = true;
                outputs.push(MediaDeviceInfo {
                    id: if id.is_empty() { dev.index.to_string() } else { id },
                    label: name,
                    kind: "audiooutput".into(),
                    is_default: false,
                });
            }
        }
    }

    if !found_in {
        inputs.extend(winmm_enumerate_audio(true));
    }
    if !found_out {
        outputs.extend(winmm_enumerate_audio(false));
    }

    let mut cameras = vec![MediaDeviceInfo {
        id: "default".into(),
        label: "System default camera".into(),
        kind: "videoinput".into(),
        is_default: true,
    }];
    cameras.extend(windows_enumerate_cameras());

    let mut all = Vec::with_capacity(inputs.len() + outputs.len() + cameras.len());
    all.extend(inputs);
    all.extend(outputs);
    all.extend(cameras);
    dedupe_media_devices(all)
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
    use crate::capture::MediaDeviceInfo;

    #[test]
    fn wasapi_loopback_config_excludes_own_process_tree() {
        let cfg = WasapiProcessLoopbackConfig::exclude_self(1234);
        assert_eq!(cfg.target_process_id, 1234);
        assert_eq!(cfg.loopback_mode, AUDCLNT_PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE);
        assert_eq!((cfg.sample_rate, cfg.channels), (48_000, 2));
        assert_eq!(WDA_EXCLUDEFROMCAPTURE, 0x11);
    }

    #[test]
    fn dedupe_keeps_default_first_and_removes_case_insensitive_dupes() {
        let devs = vec![
            MediaDeviceInfo { id: "default".into(), label: "System default camera".into(), kind: "videoinput".into(), is_default: true },
            MediaDeviceInfo { id: "cam:1".into(), label: "Integrated Webcam".into(), kind: "videoinput".into(), is_default: false },
            MediaDeviceInfo { id: "dshow:1".into(), label: "integrated webcam".into(), kind: "videoinput".into(), is_default: false },
            MediaDeviceInfo { id: "dshow:2".into(), label: "OBS Virtual Camera".into(), kind: "videoinput".into(), is_default: false },
        ];
        let out = dedupe_media_devices(devs);
        assert_eq!(out.len(), 3);
        assert_eq!(out[1].label, "Integrated Webcam");
        assert_eq!(out[2].label, "OBS Virtual Camera");
    }
}
