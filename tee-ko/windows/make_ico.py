#!/usr/bin/env python3
"""Generate a crisp multi-resolution Windows .ico for Tee K.O. LAN."""
import math
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT_ICO = Path(sys.argv[1])
OUT_ICO.parent.mkdir(parents=True, exist_ok=True)

SIZE = 1024
canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

# Deep Dojo Night -> Slate gradient
grad = Image.new("RGBA", (SIZE, SIZE))
gd = ImageDraw.Draw(grad)
for y in range(SIZE):
    t = y / (SIZE - 1)
    r = int(22 * (1 - t) + 11 * t)
    g = int(32 * (1 - t) + 18 * t)
    b = int(56 * (1 - t) + 32 * t)
    gd.line([(0, y), (SIZE, y)], fill=(r, g, b, 255))

# Sunburst rays
rays = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
rdraw = ImageDraw.Draw(rays)
cx, cy = SIZE // 2, SIZE // 2 - 12
for i in range(16):
    a0 = (i * 2 * math.pi) / 16
    a1 = ((i + 0.45) * 2 * math.pi) / 16
    p1 = (cx + math.cos(a0) * 760, cy + math.sin(a0) * 760)
    p2 = (cx + math.cos(a1) * 760, cy + math.sin(a1) * 760)
    rdraw.polygon([(cx, cy), p1, p2], fill=(255, 210, 63, 42))
grad = Image.alpha_composite(grad, rays)

glow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
gdraw = ImageDraw.Draw(glow)
gdraw.ellipse([150, 130, 874, 850], fill=(243, 41, 56, 100))
gdraw.ellipse([250, 210, 774, 730], fill=(255, 210, 63, 90))
glow = glow.filter(ImageFilter.GaussianBlur(radius=90))
grad = Image.alpha_composite(grad, glow)

# Comic Crimson T-shirt silhouette
shirt_layer = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
sd = ImageDraw.Draw(shirt_layer)
shirt_pts = [
    (378, 198),
    (238, 228),
    (132, 368),
    (234, 464),
    (314, 392),
    (304, 804),
    (720, 804),
    (710, 392),
    (790, 464),
    (892, 368),
    (786, 228),
    (646, 198),
    (578, 248),
    (446, 248),
]
sh_shadow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
ImageDraw.Draw(sh_shadow).polygon([(x, y + 22) for x, y in shirt_pts], fill=(5, 8, 17, 215))
sh_shadow = sh_shadow.filter(ImageFilter.GaussianBlur(radius=20))
grad = Image.alpha_composite(grad, sh_shadow)

sd.polygon(shirt_pts, fill=(216, 34, 48, 255))
sd.line(shirt_pts + [shirt_pts[0]], fill=(11, 18, 32, 255), width=28, joint="curve")
sd.arc([390, 172, 634, 278], 12, 168, fill=(11, 18, 32, 255), width=22)
sd.line([(224, 306), (284, 366)], fill=(11, 18, 32, 220), width=16)
sd.line([(800, 306), (740, 366)], fill=(11, 18, 32, 220), width=16)
grad = Image.alpha_composite(grad, shirt_layer)

# ChineseRocks-Bold lettering
font_path = ROOT / "assets" / "fonts" / "ChineseRocks-Bold.ttf"
if font_path.exists():
    f_top = ImageFont.truetype(str(font_path), 178)
    f_bot = ImageFont.truetype(str(font_path), 232)
else:
    f_top = ImageFont.load_default()
    f_bot = ImageFont.load_default()

td = ImageDraw.Draw(grad)
bb1 = td.textbbox((0, 0), "TEE", font=f_top)
x1 = (SIZE - (bb1[2] - bb1[0])) // 2 - bb1[0]
y1 = 300 - bb1[1]
td.text((x1, y1 + 12), "TEE", font=f_top, fill=(11, 18, 32, 255), stroke_width=16, stroke_fill=(11, 18, 32, 255))
td.text((x1, y1), "TEE", font=f_top, fill=(255, 255, 255, 255), stroke_width=14, stroke_fill=(11, 18, 32, 255))

bb2 = td.textbbox((0, 0), "K.O.", font=f_bot)
x2 = (SIZE - (bb2[2] - bb2[0])) // 2 - bb2[0]
y2 = 492 - bb2[1]
td.text((x2, y2 + 14), "K.O.", font=f_bot, fill=(11, 18, 32, 255), stroke_width=18, stroke_fill=(11, 18, 32, 255))
td.text((x2, y2), "K.O.", font=f_bot, fill=(255, 210, 63, 255), stroke_width=16, stroke_fill=(11, 18, 32, 255))

# Windows rounded-square badge mask (tighter padding than macOS so it looks bold on Windows taskbar/desktop)
pad = 44
mask = Image.new("L", (SIZE, SIZE), 0)
ImageDraw.Draw(mask).rounded_rectangle([pad, pad, SIZE - pad, SIZE - pad], radius=180, fill=255)
canvas.paste(grad, (0, 0), mask)

border = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
bd = ImageDraw.Draw(border)
bd.rounded_rectangle([pad + 6, pad + 6, SIZE - pad - 6, SIZE - pad - 6], radius=176, outline=(255, 210, 63, 240), width=18)
bd.rounded_rectangle([pad + 22, pad + 22, SIZE - pad - 22, SIZE - pad - 22], radius=162, outline=(143, 248, 255, 135), width=6)
canvas = Image.alpha_composite(canvas, border)

ico_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
canvas.save(OUT_ICO, format="ICO", sizes=ico_sizes)
print(f"Generated Windows ICO ({OUT_ICO.stat().st_size:,} B) with {len(ico_sizes)} resolutions -> {OUT_ICO}")
