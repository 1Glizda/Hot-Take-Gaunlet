#!/usr/bin/env python3
"""Generate the macOS .iconset for Bracketeering LAN: the chrome wordmark over the game's arena backdrop."""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT_ICONSET = Path(sys.argv[1])
OUT_ICONSET.mkdir(parents=True, exist_ok=True)

SIZE = 1024
canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

# Arena under the night sky, as on the big screen (web/screen/backdrop.js): dark sky, stars,
# two spotlights (magenta, cyan) onto a stage floor with a ring in the game's gold
import random
random.seed(7)  # same stars on every build
grad = Image.new("RGBA", (SIZE, SIZE))
gd = ImageDraw.Draw(grad)
for y in range(SIZE):
    t = y / (SIZE - 1)
    gd.line([(0, y), (SIZE, y)], fill=(int(22 - 15 * t), int(16 - 11 * t), int(44 - 29 * t), 255))  # #16102C -> #07050F
# Translucent shapes go on their own layer: ImageDraw writes alpha into the pixel instead of blending
sky = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
sd = ImageDraw.Draw(sky)
for _ in range(28):  # few and large: tiny stars turn to noise at Dock size
    x, y, r = random.uniform(120, 904), random.uniform(120, 360), random.choice([3, 4, 5])
    col = random.choice([(255, 255, 255), (255, 255, 255), (103, 232, 249), (244, 114, 182)])
    sd.ellipse([x - r, y - r, x + r, y + r], fill=col + (random.randint(110, 230),))
grad = Image.alpha_composite(grad, sky)

beams = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
bdraw = ImageDraw.Draw(beams)
for top, foot, col in [(200, 600, (217, 62, 157)), (824, 424, (56, 189, 248))]:
    for i in range(24):  # stacked translucent wedges: bright at the lamp, fading to the floor
        f = i / 24
        bdraw.polygon([(top - 10, 90), (top + 10, 90), (foot + 150 * (1 - f * 0.4), 800), (foot - 150 * (1 - f * 0.4), 800)], fill=col + (44,))
beams = beams.filter(ImageFilter.GaussianBlur(radius=6))
fade = Image.linear_gradient("L").resize((SIZE, SIZE)).point(lambda v: 255 - int(v * 0.45))
beams.putalpha(Image.composite(beams.split()[3], Image.new("L", (SIZE, SIZE), 0), fade))
grad = Image.alpha_composite(grad, beams)

stage = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
st = ImageDraw.Draw(stage)
st.rectangle([0, 720, SIZE, SIZE], fill=(11, 8, 24, 200))  # stage floor; the beams' feet show through a little
st.line([(0, 720), (SIZE, 720)], fill=(103, 232, 249, 110), width=4)
st.ellipse([250, 770, 774, 870], outline=(252, 211, 77, 150), width=7)
grad = Image.alpha_composite(grad, stage)

# Composite official Bracketeering chrome wordmark (vip_banner.webp) over bracket lines
logo_path = ROOT / "assets" / "sprites" / "ui" / "vip_banner.webp"
if not logo_path.exists():
    logo_path = ROOT / "assets" / "sprites" / "ui" / "logo_main.webp"
if logo_path.exists():
    logo = Image.open(logo_path).convert("RGBA")
    target_w = 680  # leaves ~80px of air to the squircle edge (840 wide inside the mask)
    target_h = int(logo.height * (target_w / logo.width))
    logo = logo.resize((target_w, target_h), Image.Resampling.LANCZOS)
    lx = (SIZE - target_w) // 2
    ly = 500 - target_h // 2  # where the two spotlights cross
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

# Thin neutral rim so the dark icon reads on a dark Dock
border = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
ImageDraw.Draw(border).rounded_rectangle([pad + 2, pad + 2, SIZE - pad - 2, SIZE - pad - 2], radius=188, outline=(255, 255, 255, 40), width=4)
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
