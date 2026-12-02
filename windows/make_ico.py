#!/usr/bin/env python3
"""Generate a crisp multi-resolution Windows .ico matching the Bracketeering macOS icon."""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT_ICO = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "windows" / "app.ico"
OUT_ICO.parent.mkdir(parents=True, exist_ok=True)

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
gdraw.ellipse([120, -140, 904, 520], fill=(255, 42, 133, 140))
gdraw.ellipse([160, 560, 864, 1140], fill=(0, 240, 255, 120))
glow = glow.filter(ImageFilter.GaussianBlur(radius=110))
grad = Image.alpha_composite(grad, glow)

# Stylized bracket tree lines behind logo
bdraw = ImageDraw.Draw(grad)
line_col = (0, 240, 255, 125)
bdraw.line([(120, 240), (290, 240), (290, 430), (120, 430)], fill=line_col, width=18)
bdraw.line([(290, 335), (440, 335)], fill=line_col, width=18)
bdraw.line([(120, 594), (290, 594), (290, 784), (120, 784)], fill=line_col, width=18)
bdraw.line([(290, 689), (440, 689)], fill=line_col, width=18)
bdraw.line([(440, 335), (440, 689)], fill=(255, 230, 0, 165), width=20)
bdraw.line([(904, 240), (734, 240), (734, 430), (904, 430)], fill=(255, 42, 133, 135), width=18)
bdraw.line([(734, 335), (584, 335)], fill=(255, 42, 133, 135), width=18)
bdraw.line([(904, 594), (734, 594), (734, 784), (904, 784)], fill=(255, 42, 133, 135), width=18)
bdraw.line([(734, 689), (584, 689)], fill=(255, 42, 133, 135), width=18)
bdraw.line([(584, 335), (584, 689)], fill=(255, 230, 0, 165), width=20)

# Composite official Bracketeering chrome wordmark
logo_path = ROOT / "assets" / "sprites" / "ui" / "vip_banner.webp"
if not logo_path.exists():
    logo_path = ROOT / "assets" / "sprites" / "ui" / "logo_main.webp"
if logo_path.exists():
    logo = Image.open(logo_path).convert("RGBA")
    target_w = 880
    target_h = int(logo.height * (target_w / logo.width))
    logo = logo.resize((target_w, target_h), Image.Resampling.LANCZOS)
    lx = (SIZE - target_w) // 2
    ly = (SIZE - target_h) // 2
    shadow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 220), (lx, ly + 16), logo.split()[3])
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=18))
    grad = Image.alpha_composite(grad, shadow)
    grad.alpha_composite(logo, (lx, ly))

# Windows rounded square icon mask (smaller padding than macOS so it fills taskbar crisply)
pad = 40
mask = Image.new("L", (SIZE, SIZE), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle([pad, pad, SIZE - pad, SIZE - pad], radius=180, fill=255)
canvas.paste(grad, (0, 0), mask)

border = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
bd = ImageDraw.Draw(border)
bd.rounded_rectangle([pad + 6, pad + 6, SIZE - pad - 6, SIZE - pad - 6], radius=174, outline=(0, 240, 255, 220), width=18)
canvas = Image.alpha_composite(canvas, border)

ico_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
canvas.save(OUT_ICO, format="ICO", sizes=ico_sizes)
print(f"Generated Windows icon: {OUT_ICO} ({OUT_ICO.stat().st_size} bytes)")
