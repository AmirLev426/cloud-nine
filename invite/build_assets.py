#!/usr/bin/env python3
"""Rebuild every invitation image from the originals in source/.

    python3 invite/build_assets.py

Real photos only (no generated art), credits in THIRD-PARTY.md:
  source/versailles_gate.png  -> site/assets/frame.webp, door-left.webp, door-right.webp
  source/sky.jpg              -> site/assets/sky.jpg
versailles_gate.png is the Royal Gate of Versailles photo with its background removed (rembg, BiRefNet
model) and the palace seen between the bars retouched out by cloning the same bars from just above.
If you swap in another gate, update DOOR_L / DOOR_R and the .door / .gates numbers in site/style.css.
Needs: python-pillow.
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent
SRC, OUT = ROOT / "source", ROOT / "site/assets"
OUT.mkdir(parents=True, exist_ok=True)

DOOR_L = (119, 709, 528, 1833)   # left leaf in versailles_gate.png (x0, y0, x1, y1); hinge on its left edge
DOOR_R = (528, 709, 931, 1833)   # right leaf; hinge on its right edge


def save(im, name, q=88):
    im.save(OUT / name, "WEBP", quality=q, alpha_quality=95, method=6)


def gates():
    img = Image.open(SRC / "versailles_gate.png").convert("RGBA")
    save(img.crop(DOOR_L), "door-left.webp")
    save(img.crop(DOOR_R), "door-right.webp")
    frame = img.copy()
    for box in (DOOR_L, DOOR_R):
        frame.paste((0, 0, 0, 0), box)
    save(frame, "frame.webp")
    W, H = img.size
    pct = lambda v, t: f"{100 * v / t:.2f}%"
    print(f"gate {W}x{H}: door L left {pct(DOOR_L[0], W)} width {pct(DOOR_L[2] - DOOR_L[0], W)}, "
          f"R left {pct(DOOR_R[0], W)} width {pct(DOOR_R[2] - DOOR_R[0], W)}, "
          f"top {pct(DOOR_L[1], H)} height {pct(DOOR_L[3] - DOOR_L[1], H)}")


def sky():
    s = Image.open(SRC / "sky.jpg").convert("RGB")
    s.resize((1440, round(s.height * 1440 / s.width)), Image.LANCZOS).save(OUT / "sky.jpg", quality=82, optimize=True)


if __name__ == "__main__":
    gates(); sky()
    for p in sorted(OUT.iterdir()):
        if p.is_file():
            print(f"  {p.name:20} {p.stat().st_size // 1024:4d} KB  {Image.open(p).size}")
