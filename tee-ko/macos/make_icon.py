#!/usr/bin/env python3
"""Generate a crisp macOS .iconset for Tee K.O. LAN using the extracted ChineseRocks font."""
import math
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT_ICONSET = Path(sys.argv[1])
OUT_ICONSET.mkdir(parents=True, exist_ok=True)

SIZE = 1024
canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

# 1. Deep Dojo Night -> Slate vertical gradient
grad = Image.new("RGBA", (SIZE, SIZE))
gd = ImageDraw.Draw(grad)
for y in range(SIZE):
    t = y / (SIZE - 1)
    r = int(22 * (1 - t) + 11 * t)
    g = int(32 * (1 - t) + 18 * t)
    b = int(56 * (1 - t) + 32 * t)
    gd.line([(0, y), (SIZE, y)], fill=(r, g, b, 255))

# 2. Sunburst Gold & Crimson dojo glow + comic rays
rays = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
rdraw = ImageDraw.Draw(rays)
cx, cy = SIZE // 2, SIZE // 2 - 12
num_rays = 16
for i in range(num_rays):
    a0 = (i * 2 * math.pi) / num_rays
    a1 = ((i + 0.45) * 2 * math.pi) / num_rays
    p1 = (cx + math.cos(a0) * 760, cy + math.sin(a0) * 760)
    p2 = (cx + math.cos(a1) * 760, cy + math.sin(a1) * 760)
    rdraw.polygon([(cx, cy), p1, p2], fill=(255, 210, 63, 38))
grad = Image.alpha_composite(grad, rays)

# Ink hatching in the lower-right corner, the shading the game's comic panels use (web/shared/comic.css),
# instead of a blurred glow
hatch = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
hd = ImageDraw.Draw(hatch)
for k in range(-SIZE, 2 * SIZE, 26):
    hd.line([(k, SIZE), (k + SIZE, 0)], fill=(255, 255, 255, 34), width=5)
corner = Image.linear_gradient("L").rotate(45, expand=True).resize((SIZE, SIZE)).point(lambda v: max(0, int((v - 150) * 2.4)))
hatch.putalpha(Image.composite(hatch.split()[3], Image.new("L", (SIZE, SIZE), 0), corner))
grad = Image.alpha_composite(grad, hatch)

# 3. Bold hand-inked Tee K.O. T-Shirt silhouette in center
shirt_layer = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
sd = ImageDraw.Draw(shirt_layer)

# Chunky comic T-shirt polygon (slightly heroic angle)
shirt_pts = [
    (385, 218),  # left collar
    (255, 245),  # left shoulder
    (158, 378),  # left sleeve outer top
    (252, 466),  # left sleeve outer bottom
    (326, 398),  # left armpit
    (316, 780),  # left hem
    (708, 780),  # right hem
    (698, 398),  # right armpit
    (772, 466),  # right sleeve outer bottom
    (866, 378),  # right sleeve outer top
    (769, 245),  # right shoulder
    (639, 218),  # right collar
    (575, 265),  # collar dip right
    (449, 265),  # collar dip left
]

# Drop shadow behind shirt
sh_shadow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
ImageDraw.Draw(sh_shadow).polygon([(x, y + 22) for x, y in shirt_pts], fill=(5, 8, 17, 210))
sh_shadow = sh_shadow.filter(ImageFilter.GaussianBlur(radius=20))
grad = Image.alpha_composite(grad, sh_shadow)

# Fill crimson shirt + heavy comic ink border
sd.polygon(shirt_pts, fill=(214, 34, 48, 255))
sd.line(shirt_pts + [shirt_pts[0]], fill=(11, 18, 32, 255), width=26, joint="curve")
# Collar inner band & comic fabric fold lines
sd.arc([396, 194, 628, 294], 12, 168, fill=(11, 18, 32, 255), width=20)
sd.line([(240, 320), (296, 375)], fill=(11, 18, 32, 220), width=14)
sd.line([(784, 320), (728, 375)], fill=(11, 18, 32, 220), width=14)
grad = Image.alpha_composite(grad, shirt_layer)

# 4. Crisp "TEE" / "K.O." lettering in extracted ChineseRocks-Bold.ttf
font_path = ROOT / "assets" / "fonts" / "ChineseRocks-Bold.ttf"
if font_path.exists():
    f_top = ImageFont.truetype(str(font_path), 165)
    f_bot = ImageFont.truetype(str(font_path), 215)
else:
    f_top = ImageFont.load_default()
    f_bot = ImageFont.load_default()

td = ImageDraw.Draw(grad)
# "TEE"
bb1 = td.textbbox((0, 0), "TEE", font=f_top)
w1 = bb1[2] - bb1[0]
x1 = (SIZE - w1) // 2 - bb1[0]
y1 = 315 - bb1[1]
td.text((x1, y1 + 12), "TEE", font=f_top, fill=(11, 18, 32, 255), stroke_width=14, stroke_fill=(11, 18, 32, 255))
td.text((x1, y1), "TEE", font=f_top, fill=(255, 255, 255, 255), stroke_width=12, stroke_fill=(11, 18, 32, 255))

# "K.O."
bb2 = td.textbbox((0, 0), "K.O.", font=f_bot)
w2 = bb2[2] - bb2[0]
x2 = (SIZE - w2) // 2 - bb2[0]
y2 = 495 - bb2[1]
td.text((x2, y2 + 14), "K.O.", font=f_bot, fill=(11, 18, 32, 255), stroke_width=16, stroke_fill=(11, 18, 32, 255))
td.text((x2, y2), "K.O.", font=f_bot, fill=(255, 210, 63, 255), stroke_width=14, stroke_fill=(11, 18, 32, 255))

# 5. Apply macOS squircle mask + Sunburst Gold rim
pad = 92
mask = Image.new("L", (SIZE, SIZE), 0)
ImageDraw.Draw(mask).rounded_rectangle([pad, pad, SIZE - pad, SIZE - pad], radius=190, fill=255)
canvas.paste(grad, (0, 0), mask)

border = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
bd = ImageDraw.Draw(border)
bd.rounded_rectangle([pad + 4, pad + 4, SIZE - pad - 4, SIZE - pad - 4], radius=186, outline=(255, 210, 63, 235), width=16)
canvas = Image.alpha_composite(canvas, border)

sizes = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]
for fname, px in sizes:
    canvas.resize((px, px), Image.Resampling.LANCZOS).save(OUT_ICONSET / fname, "PNG")

print(f"Generated {len(sizes)} Tee K.O. iconset PNGs in {OUT_ICONSET}")
