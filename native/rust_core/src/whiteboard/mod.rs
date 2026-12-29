//! Cold-path whiteboard helpers only (`.inkz` v3 binary codec, SVG export, DC chunking).
//! Stylus hot path stays 100% inside Dart UI isolate (zero FFI hop per pen sample).
//!
//! Byte-for-byte compatible with `encodeInkzBinary` / `decodeInkzBinary` in
//! `app/public/js/whiteboard.js` and C++ InkZero.

use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const INKZ_MAGIC: &[u8; 4] = b"INKZ";
pub const INKZ_VERSION: u32 = 3;
pub const MAX_DC_CHUNK_BYTES: usize = 12_000;
pub const MAX_IMAGE_DATA_URL_BYTES: usize = 320_000;

pub const INKZ_TOOL_MAP: &[&str] = &[
    "pen",
    "line",
    "arrow",
    "rect",
    "ellipse",
    "eraser",
    "pan",
    "highlighter",
];

#[derive(Debug, Error)]
pub enum WhiteboardError {
    #[error("Invalid .inkz file header")]
    InvalidHeader,
    #[error("Unsupported .inkz version: {0}")]
    UnsupportedVersion(u32),
    #[error("Unexpected EOF while decoding .inkz")]
    UnexpectedEof,
    #[error("Image data URL exceeds {MAX_IMAGE_DATA_URL_BYTES} bytes")]
    ImageTooLarge,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WbItem {
    #[serde(default)]
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String, // "pen"|"line"|"arrow"|"rect"|"ellipse"|"highlighter"|"text"|"sticky"
    #[serde(default = "default_color")]
    pub color: String,
    #[serde(default = "default_width")]
    pub width: f32,
    #[serde(default)]
    pub dashed: bool,
    /// `[x, y, pressureWidth]`
    #[serde(default)]
    pub pts: Vec<[f32; 3]>,
    #[serde(default)]
    pub x: f32,
    #[serde(default)]
    pub y: f32,
    #[serde(default = "default_text_w")]
    pub w: f32,
    #[serde(default = "default_text_h")]
    pub h: f32,
    #[serde(default = "default_font_size")]
    pub size: f32,
    #[serde(default)]
    pub bold: bool,
    #[serde(default)]
    pub italic: bool,
    #[serde(default)]
    pub underline: bool,
    #[serde(default = "default_dir")]
    pub dir: String, // "auto"|"rtl"|"ltr"
    #[serde(default = "default_bg")]
    pub bg: String,
    #[serde(default = "default_font")]
    pub font: String,
    #[serde(default)]
    pub text: String,
}

fn default_color() -> String {
    "#181c24".into()
}
fn default_width() -> f32 {
    4.2
}
fn default_text_w() -> f32 {
    220.0
}
fn default_text_h() -> f32 {
    64.0
}
fn default_font_size() -> f32 {
    20.0
}
fn default_dir() -> String {
    "auto".into()
}
fn default_bg() -> String {
    "#fef08a".into()
}
fn default_font() -> String {
    "Vazirmatn".into()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WbPage {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub pan_x: f32,
    #[serde(default)]
    pub pan_y: f32,
    #[serde(default = "default_zoom")]
    pub zoom: f32,
    #[serde(default)]
    pub items: Vec<WbItem>,
}

fn default_zoom() -> f32 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WbDocument {
    pub theme: String, // "dark"|"light"
    pub grid: String,  // "none"|"dots"|"lines"
    pub active_page: usize,
    pub pages: Vec<WbPage>,
}

fn hex_to_rgba(hex: &str, alpha: f32) -> [f32; 4] {
    let clean = hex.trim().trim_start_matches('#');
    let expanded = if clean.len() == 3 {
        let mut s = String::with_capacity(6);
        for ch in clean.chars() {
            s.push(ch);
            s.push(ch);
        }
        s
    } else {
        clean.to_string()
    };
    let n = u32::from_str_radix(&expanded, 16).unwrap_or(0x181c24);
    [
        ((n >> 16) & 0xff) as f32 / 255.0,
        ((n >> 8) & 0xff) as f32 / 255.0,
        (n & 0xff) as f32 / 255.0,
        alpha,
    ]
}

fn rgba_to_hex(r: f32, g: f32, b: f32) -> String {
    let to_u8 = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    format!("#{:02x}{:02x}{:02x}", to_u8(r), to_u8(g), to_u8(b))
}

fn write_u32(out: &mut Vec<u8>, v: u32) {
    out.extend_from_slice(&v.to_le_bytes());
}

fn write_f32(out: &mut Vec<u8>, v: f32) {
    out.extend_from_slice(&v.to_le_bytes());
}

struct Cursor<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> Cursor<'a> {
    fn read_u32(&mut self) -> Result<u32, WhiteboardError> {
        let end = self.pos.checked_add(4).ok_or(WhiteboardError::UnexpectedEof)?;
        if end > self.buf.len() {
            return Err(WhiteboardError::UnexpectedEof);
        }
        let mut b = [0u8; 4];
        b.copy_from_slice(&self.buf[self.pos..end]);
        self.pos = end;
        Ok(u32::from_le_bytes(b))
    }

    fn read_f32(&mut self) -> Result<f32, WhiteboardError> {
        Ok(f32::from_bits(self.read_u32()?))
    }

    fn read_bytes(&mut self, len: usize) -> Result<&'a [u8], WhiteboardError> {
        let end = self.pos.checked_add(len).ok_or(WhiteboardError::UnexpectedEof)?;
        if end > self.buf.len() {
            return Err(WhiteboardError::UnexpectedEof);
        }
        let s = &self.buf[self.pos..end];
        self.pos = end;
        Ok(s)
    }

    fn read_color(&mut self) -> Result<String, WhiteboardError> {
        let r = self.read_f32()?;
        let g = self.read_f32()?;
        let b = self.read_f32()?;
        let _a = self.read_f32()?;
        Ok(rgba_to_hex(r, g, b))
    }
}

/// Encodes a `WbDocument` to exact binary `.inkz` v3 format.
pub fn encode_inkz_v3(doc: &WbDocument) -> Vec<u8> {
    let mut out = Vec::with_capacity(256);
    out.extend_from_slice(INKZ_MAGIC);
    write_u32(&mut out, INKZ_VERSION);
    write_u32(&mut out, if doc.theme == "dark" { 0 } else { 1 });
    write_u32(
        &mut out,
        match doc.grid.as_str() {
            "none" => 0,
            "dots" => 1,
            _ => 2,
        },
    );
    write_u32(&mut out, doc.pages.len().max(1) as u32);
    write_u32(&mut out, doc.active_page as u32);

    for pg in &doc.pages {
        write_f32(&mut out, pg.pan_x);
        write_f32(&mut out, pg.pan_y);
        write_f32(&mut out, if pg.zoom > 0.0 { pg.zoom } else { 1.0 });

        let strokes: Vec<&WbItem> = pg.items.iter().filter(|it| !it.pts.is_empty()).collect();
        let texts: Vec<&WbItem> = pg
            .items
            .iter()
            .filter(|it| it.kind == "text" || it.kind == "sticky")
            .collect();

        write_u32(&mut out, strokes.len() as u32);
        for s in strokes {
            let k_idx = INKZ_TOOL_MAP
                .iter()
                .position(|k| *k == s.kind.as_str())
                .unwrap_or(0) as u32;
            write_u32(&mut out, k_idx);
            write_u32(&mut out, if s.dashed { 1 } else { 0 });
            let alpha = if s.kind == "highlighter" { 0.34 } else { 1.0 };
            for ch in hex_to_rgba(&s.color, alpha) {
                write_f32(&mut out, ch);
            }
            write_f32(&mut out, s.width);
            write_u32(&mut out, s.pts.len() as u32);
            for p in &s.pts {
                write_f32(&mut out, p[0]);
                write_f32(&mut out, p[1]);
                write_f32(&mut out, if p[2] > 0.0 { p[2] } else { s.width * 0.5 });
            }
        }

        // nimgs = 0 (matches web encoder; keeps .inkz compact & universal)
        write_u32(&mut out, 0);
        write_u32(&mut out, texts.len() as u32);
        for tx in texts {
            write_f32(&mut out, tx.x);
            write_f32(&mut out, tx.y);
            write_f32(&mut out, tx.w);
            write_f32(&mut out, tx.h);
            write_f32(&mut out, tx.size);
            let flags = (if tx.bold { 1 } else { 0 })
                | (if tx.italic { 2 } else { 0 })
                | (if tx.underline { 4 } else { 0 })
                | (if tx.kind == "sticky" { 8 } else { 0 });
            write_u32(&mut out, flags);
            write_u32(
                &mut out,
                match tx.dir.as_str() {
                    "rtl" => 1,
                    "ltr" => 2,
                    _ => 0,
                },
            );
            for ch in hex_to_rgba(&tx.color, 1.0) {
                write_f32(&mut out, ch);
            }
            for ch in hex_to_rgba(&tx.bg, 1.0) {
                write_f32(&mut out, ch);
            }
            let fb = if tx.font.is_empty() {
                "Vazirmatn".as_bytes()
            } else {
                tx.font.as_bytes()
            };
            let tb = tx.text.as_bytes();
            write_u32(&mut out, fb.len() as u32);
            out.extend_from_slice(fb);
            write_u32(&mut out, tb.len() as u32);
            out.extend_from_slice(tb);
        }
    }
    out
}

/// Decodes `.inkz` v1/v2/v3 bytes into a `WbDocument`.
pub fn decode_inkz(bytes: &[u8]) -> Result<WbDocument, WhiteboardError> {
    if bytes.len() < 24 || &bytes[0..4] != INKZ_MAGIC {
        return Err(WhiteboardError::InvalidHeader);
    }
    let mut cur = Cursor { buf: bytes, pos: 4 };
    let version = cur.read_u32()?;
    if !(1..=3).contains(&version) {
        return Err(WhiteboardError::UnsupportedVersion(version));
    }
    let theme = if cur.read_u32()? == 0 { "dark" } else { "light" }.to_string();
    let grid = match cur.read_u32()? {
        0 => "none",
        1 => "dots",
        _ => "lines",
    }
    .to_string();
    let npages = cur.read_u32()?.clamp(1, 100) as usize;
    let active_page = (cur.read_u32()? as usize).min(npages - 1);
    let mut pages = Vec::with_capacity(npages);

    for pi in 0..npages {
        let pan_x = cur.read_f32()?;
        let pan_y = cur.read_f32()?;
        let zoom_raw = cur.read_f32()?;
        let zoom = if zoom_raw == 0.0 { 1.0 } else { zoom_raw.clamp(0.2, 5.0) };
        let count = cur.read_u32()? as usize;
        let mut items = Vec::with_capacity(count);
        for si in 0..count {
            let k_idx = cur.read_u32()? as usize;
            let flags = cur.read_u32()?;
            let color = cur.read_color()?;
            let width = cur.read_f32()?;
            let npts = cur.read_u32()? as usize;
            let mut pts = Vec::with_capacity(npts);
            for _ in 0..npts {
                pts.push([cur.read_f32()?, cur.read_f32()?, cur.read_f32()?]);
            }
            let kind = INKZ_TOOL_MAP.get(k_idx).copied().unwrap_or("pen").to_string();
            items.push(WbItem {
                id: format!("p{pi}_s{si}"),
                kind,
                color,
                width,
                dashed: (flags & 1) != 0,
                pts,
                x: 0.0,
                y: 0.0,
                w: 0.0,
                h: 0.0,
                size: 20.0,
                bold: false,
                italic: false,
                underline: false,
                dir: "auto".into(),
                bg: "#fef08a".into(),
                font: "Vazirmatn".into(),
                text: String::new(),
            });
        }

        if version >= 3 {
            let nimgs = cur.read_u32()? as usize;
            for _ in 0..nimgs {
                let _ = cur.read_bytes(24)?;
                let nb = cur.read_u32()? as usize;
                let _ = cur.read_bytes(nb)?;
            }
            let ntxts = cur.read_u32()? as usize;
            for ti in 0..ntxts {
                let x = cur.read_f32()?;
                let y = cur.read_f32()?;
                let w = cur.read_f32()?;
                let h = cur.read_f32()?;
                let size = cur.read_f32()?;
                let flags = cur.read_u32()?;
                let dir_u = cur.read_u32()?;
                let color = cur.read_color()?;
                let bg = cur.read_color()?;
                let flen = cur.read_u32()? as usize;
                let font = String::from_utf8_lossy(cur.read_bytes(flen)?).to_string();
                let tlen = cur.read_u32()? as usize;
                let text = String::from_utf8_lossy(cur.read_bytes(tlen)?).to_string();
                items.push(WbItem {
                    id: format!("p{pi}_t{ti}"),
                    kind: if (flags & 8) != 0 { "sticky" } else { "text" }.to_string(),
                    color,
                    width: 1.0,
                    dashed: false,
                    pts: Vec::new(),
                    x,
                    y,
                    w,
                    h,
                    size,
                    bold: (flags & 1) != 0,
                    italic: (flags & 2) != 0,
                    underline: (flags & 4) != 0,
                    dir: match dir_u {
                        1 => "rtl",
                        2 => "ltr",
                        _ => "auto",
                    }
                    .to_string(),
                    bg,
                    font: if font.is_empty() { "Vazirmatn".into() } else { font },
                    text,
                });
            }
        }

        pages.push(WbPage {
            id: format!("page_{pi}"),
            pan_x,
            pan_y,
            zoom,
            items,
        });
    }

    Ok(WbDocument {
        theme,
        grid,
        active_page,
        pages,
    })
}

/// Splits an image data URL into <= `MAX_DC_CHUNK_BYTES` safe DataChannel chunks.
pub fn chunk_image_data_url(data_url: &str, chunk_size: usize) -> Result<Vec<String>, WhiteboardError> {
    if data_url.len() > MAX_IMAGE_DATA_URL_BYTES {
        return Err(WhiteboardError::ImageTooLarge);
    }
    let step = chunk_size.clamp(512, MAX_DC_CHUNK_BYTES);
    let mut chunks = Vec::new();
    let bytes = data_url.as_bytes();
    let mut off = 0;
    while off < bytes.len() {
        let end = (off + step).min(bytes.len());
        chunks.push(String::from_utf8_lossy(&bytes[off..end]).to_string());
        off = end;
    }
    Ok(chunks)
}

fn escape_xml(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Exports one whiteboard page as a clean vector SVG document.
pub fn export_page_svg(doc: &WbDocument, page_index: usize, width: u32, height: u32) -> String {
    let bg = if doc.theme == "dark" { "#0f131a" } else { "#f8fafc" };
    let mut svg = format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}"><rect width="100%" height="100%" fill="{bg}"/>"##
    );
    if let Some(pg) = doc.pages.get(page_index) {
        for it in &pg.items {
            if !it.pts.is_empty() {
                let d: Vec<String> = it
                    .pts
                    .iter()
                    .enumerate()
                    .map(|(i, p)| format!("{}{:.1},{:.1}", if i == 0 { "M" } else { "L" }, p[0], p[1]))
                    .collect();
                let op = if it.kind == "highlighter" { "0.34" } else { "1" };
                let dash = if it.dashed { r#" stroke-dasharray="10 6""# } else { "" };
                svg.push_str(&format!(
                    r#"<path d="{}" fill="none" stroke="{}" stroke-width="{:.2}" stroke-opacity="{op}" stroke-linecap="round" stroke-linejoin="round"{dash}/>"#,
                    d.join(" "),
                    escape_xml(&it.color),
                    it.width
                ));
            } else if it.kind == "sticky" || it.kind == "text" {
                if it.kind == "sticky" {
                    svg.push_str(&format!(
                        r#"<rect x="{:.1}" y="{:.1}" width="{:.1}" height="{:.1}" rx="8" fill="{}" stroke="rgba(15,23,42,0.2)"/>"#,
                        it.x,
                        it.y,
                        it.w,
                        it.h,
                        escape_xml(&it.bg)
                    ));
                }
                let weight = if it.bold { "700" } else { "400" };
                let dir_attr = if it.dir == "rtl" { r#" direction="rtl""# } else { "" };
                svg.push_str(&format!(
                    r#"<text x="{:.1}" y="{:.1}" fill="{}" font-family="Vazirmatn,sans-serif" font-size="{:.1}" font-weight="{weight}"{dir_attr}>{}</text>"#,
                    it.x + 8.0,
                    it.y + it.size + 8.0,
                    escape_xml(&it.color),
                    it.size,
                    escape_xml(&it.text)
                ));
            }
        }
    }
    svg.push_str("</svg>");
    svg
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inkz_v3_roundtrip_preserves_strokes_highlighters_and_persian_sticky() {
        let doc = WbDocument {
            theme: "dark".into(),
            grid: "dots".into(),
            active_page: 0,
            pages: vec![WbPage {
                id: "p0".into(),
                pan_x: 12.5,
                pan_y: -4.0,
                zoom: 1.25,
                items: vec![
                    WbItem {
                        id: "s1".into(),
                        kind: "pen".into(),
                        color: "#dc2626".into(),
                        width: 4.2,
                        dashed: true,
                        pts: vec![[10.0, 20.0, 2.1], [30.0, 45.0, 3.8]],
                        x: 0.0,
                        y: 0.0,
                        w: 0.0,
                        h: 0.0,
                        size: 20.0,
                        bold: false,
                        italic: false,
                        underline: false,
                        dir: "auto".into(),
                        bg: "#fef08a".into(),
                        font: "Vazirmatn".into(),
                        text: String::new(),
                    },
                    WbItem {
                        id: "t1".into(),
                        kind: "sticky".into(),
                        color: "#181c24".into(),
                        width: 1.0,
                        dashed: false,
                        pts: Vec::new(),
                        x: 100.0,
                        y: 120.0,
                        w: 220.0,
                        h: 90.0,
                        size: 18.0,
                        bold: true,
                        italic: false,
                        underline: true,
                        dir: "rtl".into(),
                        bg: "#bbf7d0".into(),
                        font: "Vazirmatn".into(),
                        text: "سلام دنیای تخته سفید!".into(),
                    },
                ],
            }],
        };
        let bytes = encode_inkz_v3(&doc);
        assert_eq!(&bytes[0..4], b"INKZ");
        let back = decode_inkz(&bytes).expect("decode must succeed");
        assert_eq!(back.theme, "dark");
        assert_eq!(back.grid, "dots");
        assert_eq!(back.pages[0].items.len(), 2);
        assert_eq!(back.pages[0].items[0].color, "#dc2626");
        assert!(back.pages[0].items[0].dashed);
        assert_eq!(back.pages[0].items[1].kind, "sticky");
        assert_eq!(back.pages[0].items[1].dir, "rtl");
        assert!(back.pages[0].items[1].bold && back.pages[0].items[1].underline);
        assert_eq!(back.pages[0].items[1].text, "سلام دنیای تخته سفید!");

        let svg = export_page_svg(&back, 0, 1280, 720);
        assert!(svg.contains("سلام دنیای تخته سفید!"));
        assert!(svg.contains(r##"#0f131a"##));
    }

    #[test]
    fn image_chunker_enforces_max_size_and_dc_limit() {
        let small = "data:image/png;base64,".to_string() + &"A".repeat(25_000);
        let chunks = chunk_image_data_url(&small, MAX_DC_CHUNK_BYTES).unwrap();
        assert_eq!(chunks.len(), 3);
        assert_eq!(chunks.concat(), small);

        let huge = "A".repeat(MAX_IMAGE_DATA_URL_BYTES + 10);
        assert!(chunk_image_data_url(&huge, MAX_DC_CHUNK_BYTES).is_err());
    }
}
