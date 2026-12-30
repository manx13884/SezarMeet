//! Zero-jank binary RGBA video frame mailbox & pure-Rust YUV/BGRA converters.
//!
//! Decouples WebRTC decode/capture threads from Flutter's UI thread:
//! - Writers (`DesktopCapturer`, OS camera capture, `NativeVideoStream`) overwrite
//!   only the latest frame slot per stream key (`"local:camera"`, `"local:screen_share"`,
//!   `"<identity>:camera"`, `"<identity>:screen_share"`).
//! - Flutter polls via binary C ABI (`sezar_core_copy_video_frame`) with sequence-number
//!   dirty checking — zero JSON/base64 overhead, zero unbounded queues.

use livekit::webrtc::video_frame::{I420Buffer, VideoBuffer, VideoFormatType};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

#[derive(Clone)]
pub struct VideoFrameSlot {
    pub seq: u64,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

fn store() -> &'static Mutex<HashMap<String, VideoFrameSlot>> {
    static STORE: OnceLock<Mutex<HashMap<String, VideoFrameSlot>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Computes target `(dst_w, dst_h)` keeping aspect ratio inside `(max_w, max_h)`,
/// always returning even dimensions >= 2 (required by I420 4:2:0 subsampling).
pub fn fit_even_dimensions(src_w: u32, src_h: u32, max_w: u32, max_h: u32) -> (u32, u32) {
    if src_w == 0 || src_h == 0 {
        return (2, 2);
    }
    let mw = max_w.max(2);
    let mh = max_h.max(2);
    let scale = (mw as f64 / src_w as f64)
        .min(mh as f64 / src_h as f64)
        .min(1.0);
    let mut dw = ((src_w as f64 * scale).round() as u32).max(2);
    let mut dh = ((src_h as f64 * scale).round() as u32).max(2);
    dw &= !1;
    dh &= !1;
    (dw.max(2), dh.max(2))
}

/// Stores the latest RGBA8888 frame under `stream_key`, bumping its monotonic sequence number.
pub fn put_rgba_frame(stream_key: &str, width: u32, height: u32, rgba: Vec<u8>) {
    let expected = (width as usize)
        .saturating_mul(height as usize)
        .saturating_mul(4);
    if width == 0 || height == 0 || rgba.len() < expected {
        return;
    }
    let mut map = store().lock().unwrap();
    let next_seq = map.get(stream_key).map(|s| s.seq + 1).unwrap_or(1);
    map.insert(
        stream_key.to_string(),
        VideoFrameSlot {
            seq: next_seq,
            width,
            height,
            rgba,
        },
    );
}

/// Removes a single stream (e.g. camera stopped or remote track unsubscribed).
pub fn remove_stream(stream_key: &str) {
    store().lock().unwrap().remove(stream_key);
}

/// Removes all remote video streams for a departing participant identity.
pub fn remove_participant_streams(identity: &str) {
    let prefix = format!("{identity}:");
    store()
        .lock()
        .unwrap()
        .retain(|k, _| !k.starts_with(&prefix));
}

/// Clears all remote (and optionally local) streams on disconnect.
pub fn clear_streams(include_local: bool) {
    if include_local {
        store().lock().unwrap().clear();
    } else {
        store()
            .lock()
            .unwrap()
            .retain(|k, _| k.starts_with("local:"));
    }
}

/// Lists active video stream keys along with `(key, seq, width, height)`.
pub fn list_streams() -> Vec<(String, u64, u32, u32)> {
    store()
        .lock()
        .unwrap()
        .iter()
        .map(|(k, v)| (k.clone(), v.seq, v.width, v.height))
        .collect()
}

/// Queries metadata for a stream key without copying pixels.
pub fn get_frame_info(stream_key: &str) -> Option<(u64, u32, u32)> {
    store()
        .lock()
        .unwrap()
        .get(stream_key)
        .map(|s| (s.seq, s.width, s.height))
}

/// Copies the latest frame for `stream_key` if `slot.seq > min_seq`.
/// Returns:
/// - `Ok(Some((seq, width, height)))` when copied
/// - `Ok(None)` when absent or unchanged (`slot.seq <= min_seq`)
/// - `Err((seq, width, height, needed_bytes))` when `dst` is too small
pub fn copy_frame_if_newer(
    stream_key: &str,
    min_seq: u64,
    dst: &mut [u8],
) -> Result<Option<(u64, u32, u32)>, (u64, u32, u32, usize)> {
    let map = store().lock().unwrap();
    let Some(slot) = map.get(stream_key) else {
        return Ok(None);
    };
    if slot.seq <= min_seq {
        return Ok(None);
    }
    let needed = (slot.width as usize) * (slot.height as usize) * 4;
    if dst.len() < needed {
        return Err((slot.seq, slot.width, slot.height, needed));
    }
    dst[..needed].copy_from_slice(&slot.rgba[..needed]);
    Ok(Some((slot.seq, slot.width, slot.height)))
}

/// Converts any decoded `libwebrtc` `VideoBuffer` into a downscaled RGBA8888 buffer
/// using `libwebrtc`'s native `libyuv` backend.
pub fn video_buffer_to_rgba_scaled(
    buffer: &dyn VideoBuffer,
    max_w: u32,
    max_h: u32,
) -> (u32, u32, Vec<u8>) {
    let (dw, dh) = fit_even_dimensions(buffer.width(), buffer.height(), max_w, max_h);
    let stride = dw * 4;
    let mut out = vec![0u8; (stride * dh) as usize];
    // Note: in libyuv / libwebrtc, `VideoFormatType::ABGR` corresponds to little-endian RGBA byte order (R, G, B, A).
    buffer.to_argb(VideoFormatType::ABGR, &mut out, stride, dw as i32, dh as i32);
    // Ensure opaque alpha for Flutter rendering even if source was BGRX/I420.
    for px in out.chunks_exact_mut(4) {
        px[3] = 255;
    }
    (dw, dh, out)
}

#[inline]
fn rgb_to_y(r: i32, g: i32, b: i32) -> u8 {
    (((66 * r + 129 * g + 25 * b + 128) >> 8) + 16).clamp(16, 235) as u8
}

#[inline]
fn rgb_to_u(r: i32, g: i32, b: i32) -> u8 {
    (((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128).clamp(16, 240) as u8
}

#[inline]
fn rgb_to_v(r: i32, g: i32, b: i32) -> u8 {
    (((112 * r - 94 * g - 18 * b + 128) >> 8) + 128).clamp(16, 240) as u8
}

/// Converts a BGRA/BGRX desktop or camera buffer into a scaled RGBA8888 preview buffer.
pub fn bgra_to_rgba_scaled(
    src: &[u8],
    src_stride: usize,
    src_w: u32,
    src_h: u32,
    max_w: u32,
    max_h: u32,
) -> (u32, u32, Vec<u8>) {
    let (dw, dh) = fit_even_dimensions(src_w, src_h, max_w, max_h);
    let mut rgba = vec![0u8; (dw * dh * 4) as usize];
    if src_w == 0 || src_h == 0 || src.is_empty() {
        return (dw, dh, rgba);
    }
    for y in 0..dh {
        let sy = ((y as u64 * src_h as u64) / dh as u64) as usize;
        let row_off = sy * src_stride;
        if row_off + (src_w as usize) * 4 > src.len() {
            break;
        }
        let dst_row = (y as usize) * (dw as usize) * 4;
        for x in 0..dw {
            let sx = ((x as u64 * src_w as u64) / dw as u64) as usize;
            let si = row_off + sx * 4;
            let di = dst_row + (x as usize) * 4;
            rgba[di] = src[si + 2];
            rgba[di + 1] = src[si + 1];
            rgba[di + 2] = src[si];
            rgba[di + 3] = 255;
        }
    }
    (dw, dh, rgba)
}

/// Converts a BGRA/BGRX frame (e.g. `DesktopCapturer` output) directly into a scaled `I420Buffer`.
pub fn bgra_to_i420_scaled(
    src: &[u8],
    src_stride: usize,
    src_w: u32,
    src_h: u32,
    max_w: u32,
    max_h: u32,
) -> I420Buffer {
    let (dw, dh) = fit_even_dimensions(src_w, src_h, max_w, max_h);
    let mut i420 = I420Buffer::new(dw, dh);
    let (sy_stride, su_stride, sv_stride) = i420.strides();
    let (y_plane, u_plane, v_plane) = i420.data_mut();
    if src_w == 0 || src_h == 0 || src.is_empty() {
        return i420;
    }

    for y in 0..dh {
        let src_y = ((y as u64 * src_h as u64) / dh as u64) as usize;
        let row_off = src_y * src_stride;
        if row_off + (src_w as usize) * 4 > src.len() {
            break;
        }
        let y_row = (y as usize) * (sy_stride as usize);
        let sub_row = (y as usize / 2) * (su_stride as usize);
        let sub_v_row = (y as usize / 2) * (sv_stride as usize);
        for x in 0..dw {
            let src_x = ((x as u64 * src_w as u64) / dw as u64) as usize;
            let si = row_off + src_x * 4;
            let b = src[si] as i32;
            let g = src[si + 1] as i32;
            let r = src[si + 2] as i32;
            y_plane[y_row + x as usize] = rgb_to_y(r, g, b);
            if (y & 1) == 0 && (x & 1) == 0 {
                let cx = (x / 2) as usize;
                u_plane[sub_row + cx] = rgb_to_u(r, g, b);
                v_plane[sub_v_row + cx] = rgb_to_v(r, g, b);
            }
        }
    }
    i420
}

#[inline]
fn yuv_to_rgb(y: i32, u: i32, v: i32) -> (u8, u8, u8) {
    let c = (y - 16).max(0);
    let d = u - 128;
    let e = v - 128;
    let r = ((298 * c + 409 * e + 128) >> 8).clamp(0, 255) as u8;
    let g = ((298 * c - 100 * d - 208 * e + 128) >> 8).clamp(0, 255) as u8;
    let b = ((298 * c + 516 * d + 128) >> 8).clamp(0, 255) as u8;
    (r, g, b)
}

/// Converts packed `YUYV` / `YUY2` (4:2:2) webcam frames directly into `I420Buffer` + RGBA preview.
pub fn yuyv_to_i420_and_rgba(
    src: &[u8],
    width: u32,
    height: u32,
    preview_max_w: u32,
    preview_max_h: u32,
) -> (I420Buffer, (u32, u32, Vec<u8>)) {
    let w = (width & !1).max(2);
    let h = (height & !1).max(2);
    let mut i420 = I420Buffer::new(w, h);
    let (sy_stride, su_stride, sv_stride) = i420.strides();
    let (y_plane, u_plane, v_plane) = i420.data_mut();

    let (pw, ph) = fit_even_dimensions(w, h, preview_max_w, preview_max_h);
    let mut rgba = vec![0u8; (pw * ph * 4) as usize];

    let row_bytes = (width as usize) * 2;
    for y in 0..h {
        let src_row = (y as usize) * row_bytes;
        if src_row + (w as usize) * 2 > src.len() {
            break;
        }
        let y_row = (y as usize) * (sy_stride as usize);
        let u_row = (y as usize / 2) * (su_stride as usize);
        let v_row = (y as usize / 2) * (sv_stride as usize);
        for x in (0..w).step_by(2) {
            let si = src_row + (x as usize) * 2;
            let y0 = src[si];
            let u = src[si + 1];
            let y1 = src[si + 2];
            let v = src[si + 3];
            y_plane[y_row + x as usize] = y0;
            y_plane[y_row + x as usize + 1] = y1;
            if (y & 1) == 0 {
                let cx = (x / 2) as usize;
                u_plane[u_row + cx] = u;
                v_plane[v_row + cx] = v;
            }
        }
    }

    for py in 0..ph {
        let sy = ((py as u64 * h as u64) / ph as u64) as usize;
        let src_row = sy * row_bytes;
        if src_row + (w as usize) * 2 > src.len() {
            break;
        }
        let dst_row = (py as usize) * (pw as usize) * 4;
        for px in 0..pw {
            let sx = ((px as u64 * w as u64) / pw as u64) as usize;
            let pair = (sx & !1) * 2;
            let yv = if (sx & 1) == 0 {
                src[src_row + pair]
            } else {
                src[src_row + pair + 2]
            };
            let u = src[src_row + pair + 1];
            let v = src[src_row + pair + 3];
            let (r, g, b) = yuv_to_rgb(yv as i32, u as i32, v as i32);
            let di = dst_row + (px as usize) * 4;
            rgba[di] = r;
            rgba[di + 1] = g;
            rgba[di + 2] = b;
            rgba[di + 3] = 255;
        }
    }

    (i420, (pw, ph, rgba))
}

/// Converts semi-planar `NV12` webcam frames directly into `I420Buffer` + RGBA preview.
pub fn nv12_to_i420_and_rgba(
    src: &[u8],
    width: u32,
    height: u32,
    preview_max_w: u32,
    preview_max_h: u32,
) -> (I420Buffer, (u32, u32, Vec<u8>)) {
    let w = (width & !1).max(2);
    let h = (height & !1).max(2);
    let mut i420 = I420Buffer::new(w, h);
    let (sy_stride, su_stride, sv_stride) = i420.strides();
    let (y_plane, u_plane, v_plane) = i420.data_mut();
    let y_size = (width as usize) * (height as usize);
    let (pw, ph) = fit_even_dimensions(w, h, preview_max_w, preview_max_h);
    let mut rgba = vec![0u8; (pw * ph * 4) as usize];
    if src.len() < y_size + (width as usize) * (height as usize / 2) {
        return (i420, (pw, ph, rgba));
    }
    let uv_base = y_size;

    for y in 0..h {
        let srow = (y as usize) * (width as usize);
        let drow = (y as usize) * (sy_stride as usize);
        y_plane[drow..drow + w as usize].copy_from_slice(&src[srow..srow + w as usize]);
        if (y & 1) == 0 {
            let uv_row = uv_base + (y as usize / 2) * (width as usize);
            let du = (y as usize / 2) * (su_stride as usize);
            let dv = (y as usize / 2) * (sv_stride as usize);
            for cx in 0..(w as usize / 2) {
                u_plane[du + cx] = src[uv_row + cx * 2];
                v_plane[dv + cx] = src[uv_row + cx * 2 + 1];
            }
        }
    }

    for py in 0..ph {
        let sy = ((py as u64 * h as u64) / ph as u64) as usize;
        let dst_row = (py as usize) * (pw as usize) * 4;
        let uv_row = uv_base + (sy / 2) * (width as usize);
        for px in 0..pw {
            let sx = ((px as u64 * w as u64) / pw as u64) as usize;
            let yv = src[sy * (width as usize) + sx];
            let cx = sx / 2;
            let u = src[uv_row + cx * 2];
            let v = src[uv_row + cx * 2 + 1];
            let (r, g, b) = yuv_to_rgb(yv as i32, u as i32, v as i32);
            let di = dst_row + (px as usize) * 4;
            rgba[di] = r;
            rgba[di + 1] = g;
            rgba[di + 2] = b;
            rgba[di + 3] = 255;
        }
    }

    (i420, (pw, ph, rgba))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mailbox_sequence_copy_and_cleanup() {
        let key = "unit_test:camera";
        remove_stream(key);
        assert!(get_frame_info(key).is_none());

        put_rgba_frame(key, 2, 2, vec![255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
        let (seq, w, h) = get_frame_info(key).unwrap();
        assert_eq!((w, h), (2, 2));
        assert!(seq >= 1);

        let mut small = [0u8; 4];
        assert!(copy_frame_if_newer(key, 0, &mut small).is_err());

        let mut buf = [0u8; 16];
        let copied = copy_frame_if_newer(key, 0, &mut buf).unwrap().unwrap();
        assert_eq!(copied, (seq, 2, 2));
        assert_eq!(&buf[0..4], &[255, 0, 0, 255]);
        assert!(copy_frame_if_newer(key, seq, &mut buf).unwrap().is_none());

        remove_stream(key);
        assert!(get_frame_info(key).is_none());
    }

    #[test]
    fn bgra_and_yuyv_conversions_produce_valid_even_buffers() {
        // 4x2 solid blue in BGRA (B=255, G=0, R=0, A=255)
        let bgra = [255u8, 0, 0, 255].repeat(8);
        let (rw, rh, rgba) = bgra_to_rgba_scaled(&bgra, 16, 4, 2, 4, 2);
        assert_eq!((rw, rh), (4, 2));
        assert_eq!(&rgba[0..4], &[0, 0, 255, 255]);

        let i420 = bgra_to_i420_scaled(&bgra, 16, 4, 2, 4, 2);
        assert_eq!((i420.width(), i420.height()), (4, 2));

        // 4x2 YUYV neutral gray (Y=128, U=128, V=128)
        let yuyv = [128u8, 128, 128, 128].repeat(4);
        let (cam_i420, (pw, ph, cam_rgba)) = yuyv_to_i420_and_rgba(&yuyv, 4, 2, 4, 2);
        assert_eq!((cam_i420.width(), cam_i420.height()), (4, 2));
        assert_eq!((pw, ph), (4, 2));
        assert_eq!(cam_rgba.len(), 32);
        assert_eq!(cam_rgba[3], 255);
    }

    #[test]
    fn fit_even_dimensions_preserves_aspect_and_parity() {
        let (w, h) = fit_even_dimensions(1920, 1080, 640, 640);
        assert_eq!((w, h), (640, 360));
        assert_eq!(w % 2, 0);
        assert_eq!(h % 2, 0);
        let (w2, h2) = fit_even_dimensions(321, 241, 1000, 1000);
        assert_eq!(w2 % 2, 0);
        assert_eq!(h2 % 2, 0);
    }
}
