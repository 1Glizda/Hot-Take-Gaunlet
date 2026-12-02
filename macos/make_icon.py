#!/usr/bin/env python3
"""Generate a crisp macOS .iconset from extracted Bracketeering sprites."""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT_ICONSET = Path(sys.argv[1])
OUT_ICONSET.mkdir(parents=True, exist_ok=True)

SIZE = 1024
canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

# Synthwave dark purple -> deep indigo vertical gradient
grad = Image.new("RGBA", (SIZE, SIZE))
gd = ImageDraw.Draw(grad)
for y in range(SIZE):
    t = y / (SIZE - 1)
    r = int(28 * (1 - t) + 10 * t)
    g = int(8 * (1 - t) + 3 * t)
    b = int(68 * (1 - t) + 32 * t)
    gd.line([(0, y), (SIZE, y)], fill=(r, g, b, 255))

# Magenta & cyan radial glow accents
glow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
gdraw = ImageDraw.Draw(glow)
gdraw.ellipse([140, -140, 884, 520], fill=(255, 42, 133, 130))
gdraw.ellipse([180, 560, 844, 1140], fill=(0, 240, 255, 110))
glow = glow.filter(ImageFilter.GaussianBlur(radius=110))
grad = Image.alpha_composite(grad, glow)

# Draw stylized bracket tree lines behind logo
bdraw = ImageDraw.Draw(grad)
line_col = (0, 240, 255, 115)
bdraw.line([(160, 260), (310, 260), (310, 440), (160, 440)], fill=line_col, width=16)
bdraw.line([(310, 350), (450, 350)], fill=line_col, width=16)
bdraw.line([(160, 584), (310, 584), (310, 764), (160, 764)], fill=line_col, width=16)
bdraw.line([(310, 674), (450, 674)], fill=line_col, width=16)
bdraw.line([(450, 350), (450, 674)], fill=(255, 230, 0, 150), width=18)
bdraw.line([(864, 260), (714, 260), (714, 440), (864, 440)], fill=(255, 42, 133, 125), width=16)
bdraw.line([(714, 350), (574, 350)], fill=(255, 42, 133, 125), width=16)
bdraw.line([(864, 584), (714, 584), (714, 764), (864, 764)], fill=(255, 42, 133, 125), width=16)
bdraw.line([(714, 674), (574, 674)], fill=(255, 42, 133, 125), width=16)
bdraw.line([(574, 350), (574, 674)], fill=(255, 230, 0, 150), width=18)

# Composite official Bracketeering chrome wordmark (vip_banner.webp) over bracket lines
logo_path = ROOT / "assets" / "sprites" / "ui" / "vip_banner.webp"
if not logo_path.exists():
    logo_path = ROOT / "assets" / "sprites" / "ui" / "logo_main.webp"
if logo_path.exists():
    logo = Image.open(logo_path).convert("RGBA")
    target_w = 820
    target_h = int(logo.height * (target_w / logo.width))
    logo = logo.resize((target_w, target_h), Image.Resampling.LANCZOS)
    lx = (SIZE - target_w) // 2
    ly = (SIZE - target_h) // 2
    shadow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 210), (lx, ly + 16), logo.split()[3])
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=18))
    grad = Image.alpha_composite(grad, shadow)
    grad.alpha_composite(logo, (lx, ly))

# Apply macOS rounded squircle mask (with standard 100px outer margin for macOS icon grid)
pad = 92
mask = Image.new("L", (SIZE, SIZE), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle([pad, pad, SIZE - pad, SIZE - pad], radius=190, fill=255)
canvas.paste(grad, (0, 0), mask)

# Neon border stroke
border = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
bd = ImageDraw.Draw(border)
bd.rounded_rectangle([pad + 4, pad + 4, SIZE - pad - 4, SIZE - pad - 4], radius=186, outline=(0, 240, 255, 210), width=14)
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
    resized = canvas.resize((px, px), Image.Resampling.LANCZOS)
    resized.save(OUT_ICONSET / fname, "PNG")

print(f"Generated {len(sizes)} iconset PNGs in {OUT_ICONSET}")
