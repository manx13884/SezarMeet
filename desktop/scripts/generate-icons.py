#!/usr/bin/env python3
"""Generate crisp native app icons (PNG, tray PNG, multi-size Windows ICO) using Pillow."""

from pathlib import Path
from PIL import Image, ImageDraw

OUT_DIR = Path(__file__).resolve().parent.parent / "build"
OUT_DIR.mkdir(parents=True, exist_ok=True)


def render_icon(size: int, bg: bool = True) -> Image.Image:
    # Supersample 4x for razor-sharp anti-aliasing
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    if bg:
        pad = int(s * 0.04)
        radius = int(s * 0.22)
        draw.rounded_rectangle(
            [pad, pad, s - pad, s - pad],
            radius=radius,
            fill=(15, 22, 31, 255),
            outline=(20, 184, 166, 200),
            width=max(2, int(s * 0.032)),
        )

    teal = (20, 184, 166, 255)
    stroke = max(3, int(s * (0.075 if bg else 0.1)))

    # Padlock shackle (top arc + straight legs)
    cx = s / 2
    shackle_w = s * (0.28 if bg else 0.34)
    shackle_top = s * (0.22 if bg else 0.13)
    shackle_bottom = s * (0.48 if bg else 0.45)
    arc_h = shackle_w * 0.92
    draw.arc(
        [cx - shackle_w / 2, shackle_top, cx + shackle_w / 2, shackle_top + arc_h],
        start=180,
        end=360,
        fill=teal,
        width=stroke,
    )
    leg_y1 = shackle_top + arc_h / 2
    draw.line([cx - shackle_w / 2 + stroke * 0.48, leg_y1, cx - shackle_w / 2 + stroke * 0.48, shackle_bottom], fill=teal, width=stroke)
    draw.line([cx + shackle_w / 2 - stroke * 0.48, leg_y1, cx + shackle_w / 2 - stroke * 0.48, shackle_bottom], fill=teal, width=stroke)

    # Padlock body
    body_w = s * (0.50 if bg else 0.62)
    body_h = s * (0.35 if bg else 0.43)
    body_top = s * (0.43 if bg else 0.40)
    body_rad = max(4, int(s * 0.065))
    draw.rounded_rectangle(
        [cx - body_w / 2, body_top, cx + body_w / 2, body_top + body_h],
        radius=body_rad,
        fill=teal,
    )

    # Keyhole cutout
    kh_r = s * (0.052 if bg else 0.065)
    kh_cy = body_top + body_h * 0.42
    cut = (15, 22, 31, 255) if bg else (0, 0, 0, 0)
    draw.ellipse([cx - kh_r, kh_cy - kh_r, cx + kh_r, kh_cy + kh_r], fill=cut)
    slot_w = kh_r * 0.58
    draw.rounded_rectangle(
        [cx - slot_w, kh_cy, cx + slot_w, kh_cy + body_h * 0.34],
        radius=max(1, int(slot_w)),
        fill=cut,
    )

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main():
    icon_512 = render_icon(512, bg=True)
    icon_512.save(OUT_DIR / "icon.png", "PNG")

    icon_256 = render_icon(256, bg=True)
    icon_256.save(OUT_DIR / "icon-256.png", "PNG")

    tray_32 = render_icon(32, bg=True)
    tray_32.save(OUT_DIR / "tray.png", "PNG")

    # Multi-size Windows .ico
    icon_512.save(
        OUT_DIR / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print(f"Generated icons in {OUT_DIR}: icon.png, icon-256.png, tray.png, icon.ico")


if __name__ == "__main__":
    main()
