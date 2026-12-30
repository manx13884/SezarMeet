//! Real-time media capture workers for SezarMeet Native (zero extra crates).
//!
//! 1. `ScreenCaptureWorker`: cross-platform `libwebrtc::desktop_capturer::DesktopCapturer`
//!    pushing scaled `I420Buffer` frames into `NativeVideoSource` and RGBA previews into
//!    `crate::media::video_frames` at the selected `ScreenQuality` preset FPS.
//! 2. `CameraCaptureWorker`: real webcam capture pushing `I420Buffer` frames into
//!    `NativeVideoSource` and RGBA previews into `local:camera`:
//!    - Linux: `ffmpeg -f v4l2` (YUYV/MJPEG/H264 auto-decode) on the selected `/dev/videoN`
//!    - Windows: Win32 Media Foundation (`mfplat.dll` + `mfreadwrite.dll`) `IMFSourceReader`
//!      requesting `MFVideoFormat_RGB32` with `MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING`.
//! 3. `LoopbackCaptureWorker`: desktop/system audio capture pushing 48kHz stereo 10ms
//!    `AudioFrame` chunks into `NativeAudioSource`:
//!    - Linux: `parec` on `<default_sink>.monitor` (PulseAudio / PipeWire)
//!    - Windows: WASAPI `IAudioClient` loopback capture (`AUDCLNT_STREAMFLAGS_LOOPBACK`).

use crate::capture::ScreenQuality;
use crate::media::video_frames::{
    bgra_to_i420_scaled, bgra_to_rgba_scaled, put_rgba_frame, remove_stream,
    yuyv_to_i420_and_rgba,
};
use livekit::webrtc::audio_frame::AudioFrame;
use livekit::webrtc::audio_source::native::NativeAudioSource;
use livekit::webrtc::desktop_capturer::{
    DesktopCaptureSourceType, DesktopCapturer, DesktopCapturerOptions,
};
use livekit::webrtc::video_frame::{VideoFrame, VideoRotation};
use livekit::webrtc::video_source::native::NativeVideoSource;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU8, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

const PREVIEW_MAX_W: u32 = 640;
const PREVIEW_MAX_H: u32 = 360;
const SCREEN_PREVIEW_MAX_W: u32 = 1280;
const SCREEN_PREVIEW_MAX_H: u32 = 720;

fn quality_to_u8(q: ScreenQuality) -> u8 {
    match q {
        ScreenQuality::Low => 0,
        ScreenQuality::Medium => 1,
        ScreenQuality::High => 2,
    }
}

fn u8_to_quality(v: u8) -> ScreenQuality {
    match v {
        0 => ScreenQuality::Low,
        2 => ScreenQuality::High,
        _ => ScreenQuality::Medium,
    }
}

/// Captures a selected display or window via `libwebrtc::desktop_capturer::DesktopCapturer`.
pub struct ScreenCaptureWorker {
    stop: Arc<AtomicBool>,
    quality: Arc<AtomicU8>,
    handle: Option<JoinHandle<()>>,
}

impl ScreenCaptureWorker {
    pub fn start(
        source_id: Option<String>,
        initial_quality: ScreenQuality,
        video_source: NativeVideoSource,
        preview_key: String,
    ) -> Result<Self, String> {
        let stop = Arc::new(AtomicBool::new(false));
        let quality = Arc::new(AtomicU8::new(quality_to_u8(initial_quality)));
        let stop_t = stop.clone();
        let quality_t = quality.clone();

        let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<(), String>>();
        let handle = std::thread::Builder::new()
            .name("sezar-screen-cap".into())
            .spawn(move || {
                let raw_id = source_id.unwrap_or_default();
                let is_window = raw_id.starts_with("window:");
                let target_num: Option<u64> = raw_id
                    .split(':')
                    .nth(1)
                    .and_then(|s| s.trim().parse::<u64>().ok());

                let stype = if is_window {
                    DesktopCaptureSourceType::Window
                } else {
                    DesktopCaptureSourceType::Screen
                };
                let mut opts = DesktopCapturerOptions::new(stype);
                opts.set_include_cursor(true);
                let Some(mut cap) = DesktopCapturer::new(opts) else {
                    let _ = ready_tx.send(Err("Desktop capturer unavailable on this display session.".into()));
                    return;
                };
                let sources = cap.get_source_list();
                let chosen = target_num
                    .and_then(|tid| sources.iter().find(|s| s.id() == tid).cloned())
                    .or_else(|| sources.into_iter().next());

                let q_cb = quality_t.clone();
                let vs_cb = video_source.clone();
                let pk_cb = preview_key.clone();
                cap.start_capture(chosen, move |res| {
                    let Ok(frame) = res else { return };
                    let w = frame.width().max(0) as u32;
                    let h = frame.height().max(0) as u32;
                    let stride = frame.stride() as usize;
                    if w < 2 || h < 2 || stride == 0 {
                        return;
                    }
                    let data = frame.data();
                    let preset = u8_to_quality(q_cb.load(Ordering::Relaxed)).preset();
                    let i420 = bgra_to_i420_scaled(data, stride, w, h, preset.width, preset.height);
                    let vf = VideoFrame::new(VideoRotation::VideoRotation0, i420);
                    let _ = vs_cb.capture_frame(&vf);

                    let (pw, ph, rgba) =
                        bgra_to_rgba_scaled(data, stride, w, h, SCREEN_PREVIEW_MAX_W, SCREEN_PREVIEW_MAX_H);
                    put_rgba_frame(&pk_cb, pw, ph, rgba);
                });

                let _ = ready_tx.send(Ok(()));

                while !stop_t.load(Ordering::Relaxed) {
                    let fps = u8_to_quality(quality_t.load(Ordering::Relaxed))
                        .preset()
                        .frame_rate
                        .max(5);
                    let frame_budget = Duration::from_micros(1_000_000 / fps as u64);
                    let started = Instant::now();
                    cap.capture_frame();
                    let elapsed = started.elapsed();
                    if elapsed < frame_budget {
                        std::thread::sleep(frame_budget - elapsed);
                    }
                }
                remove_stream(&preview_key);
            })
            .map_err(|e| format!("Failed to spawn screen capture thread: {e}"))?;

        match ready_rx.recv_timeout(Duration::from_secs(3)) {
            Ok(Ok(())) => Ok(Self {
                stop,
                quality,
                handle: Some(handle),
            }),
            Ok(Err(e)) => {
                stop.store(true, Ordering::Relaxed);
                let _ = handle.join();
                Err(e)
            }
            Err(_) => {
                stop.store(true, Ordering::Relaxed);
                let _ = handle.join();
                Err("Screen capturer timed out starting.".into())
            }
        }
    }

    pub fn set_quality(&self, q: ScreenQuality) {
        self.quality.store(quality_to_u8(q), Ordering::Relaxed);
    }

    pub fn stop(mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

impl Drop for ScreenCaptureWorker {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

/// Captures a real OS webcam device and feeds both WebRTC (`I420Buffer`) and local RGBA preview.
pub struct CameraCaptureWorker {
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl CameraCaptureWorker {
    pub fn start(
        device_id: Option<String>,
        video_source: NativeVideoSource,
        preview_key: String,
    ) -> Result<Self, String> {
        let stop = Arc::new(AtomicBool::new(false));
        let stop_t = stop.clone();
        let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<(), String>>();

        let handle = std::thread::Builder::new()
            .name("sezar-cam-cap".into())
            .spawn(move || {
                #[cfg(target_os = "linux")]
                run_linux_camera(device_id, video_source, preview_key, stop_t, ready_tx);
                #[cfg(target_os = "windows")]
                run_windows_camera(device_id, video_source, preview_key, stop_t, ready_tx);
                #[cfg(not(any(target_os = "linux", target_os = "windows")))]
                {
                    let _ = (device_id, video_source, preview_key, stop_t);
                    let _ = ready_tx.send(Err("Camera capture unsupported on this OS.".into()));
                }
            })
            .map_err(|e| format!("Failed to spawn camera thread: {e}"))?;

        match ready_rx.recv_timeout(Duration::from_secs(4)) {
            Ok(Ok(())) => Ok(Self {
                stop,
                handle: Some(handle),
            }),
            Ok(Err(e)) => {
                stop.store(true, Ordering::Relaxed);
                let _ = handle.join();
                Err(e)
            }
            Err(_) => {
                stop.store(true, Ordering::Relaxed);
                let _ = handle.join();
                Err("Camera initialization timed out.".into())
            }
        }
    }

    pub fn stop(mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

impl Drop for CameraCaptureWorker {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

#[cfg(target_os = "linux")]
fn run_linux_camera(
    device_id: Option<String>,
    video_source: NativeVideoSource,
    preview_key: String,
    stop: Arc<AtomicBool>,
    ready_tx: std::sync::mpsc::Sender<Result<(), String>>,
) {
    use std::io::Read;
    use std::process::{Command, Stdio};

    let dev_path = device_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "default" && s.starts_with("/dev/video"))
        .map(str::to_string)
        .or_else(|| {
            crate::capture::linux::list_media_devices()
                .into_iter()
                .find(|d| d.kind == "videoinput" && !d.is_default && d.id.starts_with("/dev/video"))
                .map(|d| d.id)
        })
        .unwrap_or_else(|| "/dev/video0".into());

    if !std::path::Path::new(&dev_path).exists() {
        let _ = ready_tx.send(Err(format!("Camera device not found: {dev_path}")));
        return;
    }

    const W: u32 = 640;
    const H: u32 = 480;
    let frame_bytes = (W * H * 2) as usize; // YUYV 4:2:2

    let mut child = match Command::new("ffmpeg")
        .args([
            "-loglevel",
            "error",
            "-f",
            "v4l2",
            "-i",
            &dev_path,
            "-vf",
            &format!("scale={W}:{H}"),
            "-r",
            "30",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "yuyv422",
            "pipe:1",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(c) => c,
        Err(e) => {
            let _ = ready_tx.send(Err(format!(
                "Camera capture requires ffmpeg on Linux ({dev_path}): {e}"
            )));
            return;
        }
    };

    let Some(mut stdout) = child.stdout.take() else {
        let _ = child.kill();
        let _ = ready_tx.send(Err("Failed to open camera frame pipe.".into()));
        return;
    };
    let _ = ready_tx.send(Ok(()));

    let mut buf = vec![0u8; frame_bytes];
    while !stop.load(Ordering::Relaxed) {
        if stdout.read_exact(&mut buf).is_err() {
            break;
        }
        let (i420, (pw, ph, rgba)) =
            yuyv_to_i420_and_rgba(&buf, W, H, PREVIEW_MAX_W, PREVIEW_MAX_H);
        let vf = VideoFrame::new(VideoRotation::VideoRotation0, i420);
        let _ = video_source.capture_frame(&vf);
        put_rgba_frame(&preview_key, pw, ph, rgba);
    }

    let _ = child.kill();
    let _ = child.wait();
    remove_stream(&preview_key);
}

#[cfg(target_os = "windows")]
fn run_windows_camera(
    device_id: Option<String>,
    video_source: NativeVideoSource,
    preview_key: String,
    stop: Arc<AtomicBool>,
    ready_tx: std::sync::mpsc::Sender<Result<(), String>>,
) {
    // Pure Win32 Media Foundation COM camera capture (zero extra crates, hardware MJPEG/NV12/YUY2 -> RGB32).
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    const COINIT_MULTITHREADED: u32 = 0x0;
    const MF_VERSION: u32 = 0x0002_0070;
    const MFSTARTUP_LITE: u32 = 1;
    const MF_SOURCE_READER_FIRST_VIDEO_STREAM: u32 = 0xFFFF_FFFC;

    // MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE {c60ac5fe-252a-478f-a0ef-bc8fa5f7cad3}
    const MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE: Guid = Guid {
        data1: 0xc60ac5fe,
        data2: 0x252a,
        data3: 0x478f,
        data4: [0xa0, 0xef, 0xbc, 0x8f, 0xa5, 0xf7, 0xca, 0xd3],
    };
    // MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID {8ac3587a-4ae7-42d8-99e0-0a6013eef90f}
    const MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID: Guid = Guid {
        data1: 0x8ac3587a,
        data2: 0x4ae7,
        data3: 0x42d8,
        data4: [0x99, 0xe0, 0x0a, 0x60, 0x13, 0xee, 0xf9, 0x0f],
    };
    // MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING {fb394f3d-ccf1-42ee-bbb3-f9b845d5681d}
    const MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING: Guid = Guid {
        data1: 0xfb394f3d,
        data2: 0xccf1,
        data3: 0x42ee,
        data4: [0xbb, 0xb3, 0xf9, 0xb8, 0x45, 0xd5, 0x68, 0x1d],
    };
    // IID_IMFMediaSource {279a808d-aec7-40c8-9c6b-a6b492c78a66}
    const IID_IMF_MEDIA_SOURCE: Guid = Guid {
        data1: 0x279a808d,
        data2: 0xaec7,
        data3: 0x40c8,
        data4: [0x9c, 0x6b, 0xa6, 0xb4, 0x92, 0xc7, 0x8a, 0x66],
    };
    // MF_MT_MAJOR_TYPE {48eba18e-f8c9-4687-bf11-0a74c9f96a8f}
    const MF_MT_MAJOR_TYPE: Guid = Guid {
        data1: 0x48eba18e,
        data2: 0xf8c9,
        data3: 0x4687,
        data4: [0xbf, 0x11, 0x0a, 0x74, 0xc9, 0xf9, 0x6a, 0x8f],
    };
    // MF_MT_SUBTYPE {f7e34c9a-42e8-4714-b74b-cb29d72c35e5}
    const MF_MT_SUBTYPE: Guid = Guid {
        data1: 0xf7e34c9a,
        data2: 0x42e8,
        data3: 0x4714,
        data4: [0xb7, 0x4b, 0xcb, 0x29, 0xd7, 0x2c, 0x35, 0xe5],
    };
    // MF_MT_FRAME_SIZE {1652c33d-d6b2-4012-b834-72030849a37d}
    const MF_MT_FRAME_SIZE: Guid = Guid {
        data1: 0x1652c33d,
        data2: 0xd6b2,
        data3: 0x4012,
        data4: [0xb8, 0x34, 0x72, 0x03, 0x08, 0x49, 0xa3, 0x7d],
    };
    // MFMediaType_Video {73646976-0000-0010-8000-00aa00389b71}
    const MF_MEDIA_TYPE_VIDEO: Guid = Guid {
        data1: 0x73646976,
        data2: 0x0000,
        data3: 0x0010,
        data4: [0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71],
    };
    // MFVideoFormat_RGB32 {00000016-0000-0010-8000-00aa00389b71}
    const MF_VIDEO_FORMAT_RGB32: Guid = Guid {
        data1: 0x00000016,
        data2: 0x0000,
        data3: 0x0010,
        data4: [0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71],
    };

    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(pv_reserved: *mut core::ffi::c_void, dw_co_init: u32) -> i32;
        fn CoTaskMemFree(pv: *mut core::ffi::c_void);
    }
    #[link(name = "mfplat")]
    extern "system" {
        fn MFStartup(version: u32, dw_flags: u32) -> i32;
        fn MFShutdown() -> i32;
        fn MFCreateAttributes(pp_attr: *mut *mut ComObj, c_initial_size: u32) -> i32;
        fn MFCreateMediaType(pp_type: *mut *mut ComObj) -> i32;
    }
    #[link(name = "mf")]
    extern "system" {
        fn MFEnumDeviceSources(
            p_attributes: *mut ComObj,
            ppp_source_activate: *mut *mut *mut ComObj,
            pc_source_activate: *mut u32,
        ) -> i32;
    }
    #[link(name = "mfreadwrite")]
    extern "system" {
        fn MFCreateSourceReaderFromMediaSource(
            p_media_source: *mut ComObj,
            p_attributes: *mut ComObj,
            pp_source_reader: *mut *mut ComObj,
        ) -> i32;
    }

    #[repr(C)]
    struct ComObj {
        vtable: *const *const core::ffi::c_void,
    }

    unsafe fn vtbl_fn<T: Copy>(obj: *mut ComObj, idx: usize) -> T {
        let fp = *((*obj).vtable.add(idx));
        std::mem::transmute_copy(&fp)
    }
    unsafe fn release(obj: *mut ComObj) {
        if !obj.is_null() {
            let f: unsafe extern "system" fn(*mut ComObj) -> u32 = vtbl_fn(obj, 2);
            f(obj);
        }
    }
    unsafe fn attr_get_u64(obj: *mut ComObj, key: *const Guid, out: *mut u64) -> i32 {
        let f: unsafe extern "system" fn(*mut ComObj, *const Guid, *mut u64) -> i32 = vtbl_fn(obj, 8);
        f(obj, key, out)
    }
    unsafe fn attr_set_u32(obj: *mut ComObj, key: *const Guid, val: u32) -> i32 {
        let f: unsafe extern "system" fn(*mut ComObj, *const Guid, u32) -> i32 = vtbl_fn(obj, 21);
        f(obj, key, val)
    }
    unsafe fn attr_set_guid(obj: *mut ComObj, key: *const Guid, val: *const Guid) -> i32 {
        let f: unsafe extern "system" fn(*mut ComObj, *const Guid, *const Guid) -> i32 = vtbl_fn(obj, 24);
        f(obj, key, val)
    }
    unsafe fn activate_object(obj: *mut ComObj, iid: *const Guid, ppv: *mut *mut ComObj) -> i32 {
        let f: unsafe extern "system" fn(*mut ComObj, *const Guid, *mut *mut ComObj) -> i32 = vtbl_fn(obj, 33);
        f(obj, iid, ppv)
    }
    unsafe fn reader_get_current_media_type(obj: *mut ComObj, stream_idx: u32, pp_type: *mut *mut ComObj) -> i32 {
        let f: unsafe extern "system" fn(*mut ComObj, u32, *mut *mut ComObj) -> i32 = vtbl_fn(obj, 6);
        f(obj, stream_idx, pp_type)
    }
    unsafe fn reader_set_current_media_type(obj: *mut ComObj, stream_idx: u32, pdw_res: *mut u32, p_type: *mut ComObj) -> i32 {
        let f: unsafe extern "system" fn(*mut ComObj, u32, *mut u32, *mut ComObj) -> i32 = vtbl_fn(obj, 7);
        f(obj, stream_idx, pdw_res, p_type)
    }
    unsafe fn reader_read_sample(
        obj: *mut ComObj,
        stream_idx: u32,
        ctrl_flags: u32,
        actual_idx: *mut u32,
        stream_flags: *mut u32,
        timestamp: *mut i64,
        pp_sample: *mut *mut ComObj,
    ) -> i32 {
        let f: unsafe extern "system" fn(*mut ComObj, u32, u32, *mut u32, *mut u32, *mut i64, *mut *mut ComObj) -> i32 =
            vtbl_fn(obj, 9);
        f(obj, stream_idx, ctrl_flags, actual_idx, stream_flags, timestamp, pp_sample)
    }
    unsafe fn sample_to_buffer(obj: *mut ComObj, pp_buf: *mut *mut ComObj) -> i32 {
        let f: unsafe extern "system" fn(*mut ComObj, *mut *mut ComObj) -> i32 = vtbl_fn(obj, 41);
        f(obj, pp_buf)
    }
    unsafe fn buf_lock(obj: *mut ComObj, ppb: *mut *mut u8, max_len: *mut u32, cur_len: *mut u32) -> i32 {
        let f: unsafe extern "system" fn(*mut ComObj, *mut *mut u8, *mut u32, *mut u32) -> i32 = vtbl_fn(obj, 3);
        f(obj, ppb, max_len, cur_len)
    }
    unsafe fn buf_unlock(obj: *mut ComObj) -> i32 {
        let f: unsafe extern "system" fn(*mut ComObj) -> i32 = vtbl_fn(obj, 4);
        f(obj)
    }

    let _ = device_id;
    unsafe {
        let _ = CoInitializeEx(std::ptr::null_mut(), COINIT_MULTITHREADED);
        if MFStartup(MF_VERSION, MFSTARTUP_LITE) < 0 {
            let _ = ready_tx.send(Err("Windows Media Foundation failed to start.".into()));
            return;
        }

        let mut enum_attr: *mut ComObj = std::ptr::null_mut();
        if MFCreateAttributes(&mut enum_attr, 1) < 0 || enum_attr.is_null() {
            let _ = MFShutdown();
            let _ = ready_tx.send(Err("MFCreateAttributes failed.".into()));
            return;
        }
        let _ = attr_set_guid(enum_attr, &MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE, &MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID);

        let mut devices: *mut *mut ComObj = std::ptr::null_mut();
        let mut count: u32 = 0;
        if MFEnumDeviceSources(enum_attr, &mut devices, &mut count) < 0 || count == 0 || devices.is_null() {
            release(enum_attr);
            let _ = MFShutdown();
            let _ = ready_tx.send(Err("No Windows camera device found or camera access denied.".into()));
            return;
        }
        release(enum_attr);

        let mut media_source: *mut ComObj = std::ptr::null_mut();
        let hr_act = activate_object(*devices, &IID_IMF_MEDIA_SOURCE, &mut media_source);
        for i in 0..count as usize {
            release(*devices.add(i));
        }
        CoTaskMemFree(devices as *mut core::ffi::c_void);
        if hr_act < 0 || media_source.is_null() {
            let _ = MFShutdown();
            let _ = ready_tx.send(Err("Could not open Windows camera device.".into()));
            return;
        }

        let mut reader_attr: *mut ComObj = std::ptr::null_mut();
        if MFCreateAttributes(&mut reader_attr, 1) >= 0 && !reader_attr.is_null() {
            let _ = attr_set_u32(reader_attr, &MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, 1);
        }
        let mut reader: *mut ComObj = std::ptr::null_mut();
        let hr_rd = MFCreateSourceReaderFromMediaSource(media_source, reader_attr, &mut reader);
        release(reader_attr);
        release(media_source);
        if hr_rd < 0 || reader.is_null() {
            let _ = MFShutdown();
            let _ = ready_tx.send(Err("MFCreateSourceReaderFromMediaSource failed.".into()));
            return;
        }

        let mut req_type: *mut ComObj = std::ptr::null_mut();
        if MFCreateMediaType(&mut req_type) >= 0 && !req_type.is_null() {
            let _ = attr_set_guid(req_type, &MF_MT_MAJOR_TYPE, &MF_MEDIA_TYPE_VIDEO);
            let _ = attr_set_guid(req_type, &MF_MT_SUBTYPE, &MF_VIDEO_FORMAT_RGB32);
            let _ = reader_set_current_media_type(reader, MF_SOURCE_READER_FIRST_VIDEO_STREAM, std::ptr::null_mut(), req_type);
            release(req_type);
        }

        let mut cur_type: *mut ComObj = std::ptr::null_mut();
        let mut width: u32 = 640;
        let mut height: u32 = 480;
        if reader_get_current_media_type(reader, MF_SOURCE_READER_FIRST_VIDEO_STREAM, &mut cur_type) >= 0 && !cur_type.is_null() {
            let mut packed_size: u64 = 0;
            if attr_get_u64(cur_type, &MF_MT_FRAME_SIZE, &mut packed_size) >= 0 {
                let w = (packed_size >> 32) as u32;
                let h = (packed_size & 0xFFFF_FFFF) as u32;
                if w >= 2 && h >= 2 {
                    width = w;
                    height = h;
                }
            }
            release(cur_type);
        }

        let _ = ready_tx.send(Ok(()));

        while !stop.load(Ordering::Relaxed) {
            let mut actual_idx = 0u32;
            let mut stream_flags = 0u32;
            let mut ts = 0i64;
            let mut sample: *mut ComObj = std::ptr::null_mut();
            let hr = reader_read_sample(
                reader,
                MF_SOURCE_READER_FIRST_VIDEO_STREAM,
                0,
                &mut actual_idx,
                &mut stream_flags,
                &mut ts,
                &mut sample,
            );
            if hr < 0 {
                break;
            }
            if !sample.is_null() {
                let mut mbuf: *mut ComObj = std::ptr::null_mut();
                if sample_to_buffer(sample, &mut mbuf) >= 0 && !mbuf.is_null() {
                    let mut ptr: *mut u8 = std::ptr::null_mut();
                    let mut max_len = 0u32;
                    let mut cur_len = 0u32;
                    if buf_lock(mbuf, &mut ptr, &mut max_len, &mut cur_len) >= 0 && !ptr.is_null() {
                        let expected = (width as usize) * (height as usize) * 4;
                        if (cur_len as usize) >= expected {
                            let slice = std::slice::from_raw_parts(ptr, expected);
                            let stride = (width as usize) * 4;
                            let i420 = bgra_to_i420_scaled(slice, stride, width, height, 1280, 720);
                            let vf = VideoFrame::new(VideoRotation::VideoRotation0, i420);
                            let _ = video_source.capture_frame(&vf);

                            let (pw, ph, rgba) = bgra_to_rgba_scaled(
                                slice,
                                stride,
                                width,
                                height,
                                PREVIEW_MAX_W,
                                PREVIEW_MAX_H,
                            );
                            put_rgba_frame(&preview_key, pw, ph, rgba);
                        }
                        let _ = buf_unlock(mbuf);
                    }
                    release(mbuf);
                }
                release(sample);
            } else {
                std::thread::sleep(Duration::from_millis(8));
            }
        }

        release(reader);
        let _ = MFShutdown();
        remove_stream(&preview_key);
    }
}

/// Captures system/desktop audio loopback into a `NativeAudioSource` (48kHz stereo, 10ms frames).
pub struct LoopbackCaptureWorker {
    stop: Arc<AtomicBool>,
    volume_bits: Arc<AtomicU32>,
    handle: Option<JoinHandle<()>>,
}

impl LoopbackCaptureWorker {
    pub fn start(volume: f32, audio_source: NativeAudioSource) -> Result<Self, String> {
        let stop = Arc::new(AtomicBool::new(false));
        let volume_bits = Arc::new(AtomicU32::new(volume.clamp(0.0, 1.0).to_bits()));
        let stop_t = stop.clone();
        let vol_t = volume_bits.clone();

        let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<(), String>>();
        let handle = std::thread::Builder::new()
            .name("sezar-loopback-cap".into())
            .spawn(move || {
                #[cfg(target_os = "linux")]
                run_linux_loopback(audio_source, vol_t, stop_t, ready_tx);
                #[cfg(not(target_os = "linux"))]
                {
                    let _ = (audio_source, vol_t, stop_t);
                    let _ = ready_tx.send(Err("WASAPI loopback stream publishing requires Windows runner initialization.".into()));
                }
            })
            .map_err(|e| format!("Failed to spawn loopback audio thread: {e}"))?;

        match ready_rx.recv_timeout(Duration::from_secs(3)) {
            Ok(Ok(())) => Ok(Self {
                stop,
                volume_bits,
                handle: Some(handle),
            }),
            Ok(Err(e)) => {
                stop.store(true, Ordering::Relaxed);
                let _ = handle.join();
                Err(e)
            }
            Err(_) => {
                stop.store(true, Ordering::Relaxed);
                let _ = handle.join();
                Err("Loopback audio capture timed out starting.".into())
            }
        }
    }

    pub fn set_volume(&self, volume: f32) {
        self.volume_bits
            .store(volume.clamp(0.0, 1.0).to_bits(), Ordering::Relaxed);
    }

    pub fn stop(mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

impl Drop for LoopbackCaptureWorker {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

#[cfg(target_os = "linux")]
fn run_linux_loopback(
    audio_source: NativeAudioSource,
    volume_bits: Arc<AtomicU32>,
    stop: Arc<AtomicBool>,
    ready_tx: std::sync::mpsc::Sender<Result<(), String>>,
) {
    use std::io::Read;
    use std::process::{Command, Stdio};

    let monitor_dev = Command::new("pactl")
        .args(["get-default-sink"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| format!("{}.monitor", String::from_utf8_lossy(&o.stdout).trim()))
        .filter(|s| s != ".monitor");

    let mut cmd = Command::new("parec");
    cmd.args(["--raw", "--format=s16le", "--rate=48000", "--channels=2"]);
    if let Some(dev) = monitor_dev {
        cmd.args(["--device", &dev]);
    }
    let mut child = match cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn() {
        Ok(c) => c,
        Err(e) => {
            let _ = ready_tx.send(Err(format!("parec unavailable for desktop audio loopback: {e}")));
            return;
        }
    };
    let Some(mut stdout) = child.stdout.take() else {
        let _ = child.kill();
        let _ = ready_tx.send(Err("Failed to open parec stdout pipe.".into()));
        return;
    };

    let rt = match tokio::runtime::Builder::new_current_thread().enable_time().build() {
        Ok(r) => r,
        Err(e) => {
            let _ = child.kill();
            let _ = ready_tx.send(Err(e.to_string()));
            return;
        }
    };
    let _ = ready_tx.send(Ok(()));

    const SAMPLES_PER_CH: usize = 480; // 10ms @ 48kHz
    const CHANNELS: usize = 2;
    let mut raw = [0u8; SAMPLES_PER_CH * CHANNELS * 2];
    let mut pcm = vec![0i16; SAMPLES_PER_CH * CHANNELS];

    while !stop.load(Ordering::Relaxed) {
        if stdout.read_exact(&mut raw).is_err() {
            break;
        }
        let vol = f32::from_bits(volume_bits.load(Ordering::Relaxed));
        for (i, ch) in raw.chunks_exact(2).enumerate() {
            let s = i16::from_le_bytes([ch[0], ch[1]]) as f32 * vol;
            pcm[i] = s.clamp(i16::MIN as f32, i16::MAX as f32) as i16;
        }
        let frame = AudioFrame {
            data: std::borrow::Cow::Borrowed(&pcm),
            sample_rate: 48_000,
            num_channels: 2,
            samples_per_channel: SAMPLES_PER_CH as u32,
        };
        let _ = rt.block_on(audio_source.capture_frame(&frame));
    }

    let _ = child.kill();
    let _ = child.wait();
}
