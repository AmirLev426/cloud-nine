#!/usr/bin/env python3
"""Rebuild every invitation image from the originals in source/.

    python3 invite/build_assets.py

Only the user's own images are used (no generated art):
  source/golden_gates.jpg     -> site/assets/frame.webp, door-left.webp, door-right.webp
  source/sky.jpg              -> site/assets/sky.jpg
  source/ancient_scroll.avif  -> site/assets/parchment.webp (card texture)
  (gates + sky)               -> email/banner.jpg
Needs: python-pillow, python-numpy, ffmpeg (for AVIF).
"""
import subprocess, tempfile
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter, ImageDraw

ROOT = Path(__file__).resolve().parent
SRC, OUT, MAIL = ROOT / "source", ROOT / "site/assets", ROOT / "email"
OUT.mkdir(parents=True, exist_ok=True); MAIL.mkdir(parents=True, exist_ok=True)


def save(im, name, q=88):
    im.save(OUT / name, "WEBP", quality=q, method=6)


def ramp(x, lo, hi):
    return np.clip((x - lo) / (hi - lo), 0, 1)


# ── gates: remove the baked-in checkerboard, split pillars / doors (+ crest halves) ──
def gates():
    a = np.asarray(Image.open(SRC / "golden_gates.jpg").convert("RGB")).astype(float)
    sat = a.max(2) - a.min(2); mn = a.min(2)
    bg = ramp(26 - sat, 0, 14) * ramp(mn, 195, 212)            # neutral + bright = checker
    al = Image.fromarray(((1 - bg) * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(.6))
    w = (1 - np.asarray(al) / 255.0)[..., None]
    rgb = np.clip(a - w * 60, 0, 255).astype(np.uint8)          # defringe white edges
    img = np.dstack([rgb, np.asarray(al)])
    H, W = img.shape[:2]; mid = 529
    yy, xx = np.mgrid[0:H, 0:W]
    cap_l = (xx < 214) & (yy > 295) & (yy < 380); cap_r = (xx >= 858) & (yy > 295) & (yy < 380)
    dl = (xx >= 183) & (xx < mid) & (yy < 906) & ~cap_l
    dr = (xx >= mid) & (xx < 889) & (yy < 906) & ~cap_r
    def part(mask, box):
        p = img.copy(); p[~mask, 3] = 0
        return Image.fromarray(p, "RGBA").crop(box)
    save(part(dl, (183, 0, mid, 906)), "door-left.webp")
    save(part(dr, (mid, 0, 889, 906)), "door-right.webp")
    fr = img.copy(); fr[dl | dr, 3] = 0
    save(Image.fromarray(fr, "RGBA"), "frame.webp")
    return Image.fromarray(img, "RGBA")


# ── sky ──
def sky():
    s = Image.open(SRC / "sky.jpg").convert("RGB")
    s.resize((1440, round(s.height * 1440 / s.width)), Image.LANCZOS).save(OUT / "sky.jpg", quality=82, optimize=True)
    return s


# ── scroll: white background out, keep the parchment as a texture ──
def scroll():
    with tempfile.TemporaryDirectory() as t:
        png = Path(t) / "scroll.png"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(SRC / "ancient_scroll.avif"), "-frames:v", "1", str(png)], check=True)
        a = np.asarray(Image.open(png).convert("RGB")).astype(float)
    sat = a.max(2) - a.min(2); mn = a.min(2)
    bg = ramp(30 - sat, 0, 16) * ramp(mn, 222, 242)              # near-white, neutral
    al = Image.fromarray(((1 - bg) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(.7))
    img = Image.fromarray(np.dstack([a.astype(np.uint8), np.asarray(al)]), "RGBA")
    x0, y0, x1, y1 = img.getbbox()
    img = img.crop((x0, y0, x1, y1))
    w, h = img.size
    # keep only the flat parchment between the rollers, used as a subtle card texture
    save(img.crop((round(140 - x0), round(170 - y0), round(600 - x0), round(570 - y0))).convert("RGB"), "parchment.webp", q=80)
    return img.size


# ── email banner: gates standing on the cloud, golden glow ──
def banner(g, s):
    W, H = 1120, 560
    sk = s.resize((W, round(s.height * W / s.width)))
    top = round(sk.height * .5) - 330
    b = sk.crop((0, top, W, top + H)).convert("RGBA")
    glow = Image.new("RGBA", (W, H)); ImageDraw.Draw(glow).ellipse((W // 2 - 240, 40, W // 2 + 240, 460), fill=(255, 240, 200, 120))
    b.alpha_composite(glow.filter(ImageFilter.GaussianBlur(70)))
    b.alpha_composite(g.resize((440, 440), Image.LANCZOS), ((W - 440) // 2, 40))
    mist = sk.crop((0, top, W, top + H)).convert("RGBA")
    m = Image.new("L", (W, H)); d = ImageDraw.Draw(m)
    for y in range(H):
        d.line([(0, y), (W, y)], fill=max(0, min(255, (y - 400) * 255 // 110)))
    mist.putalpha(m); b.alpha_composite(mist)
    # melt the bottom into the email card's cream (#fffaf0)
    cream = Image.new("RGBA", (W, H), (255, 250, 240, 255))
    f = Image.new("L", (W, H)); d = ImageDraw.Draw(f)
    for y in range(H):
        d.line([(0, y), (W, y)], fill=max(0, min(255, (y - 430) * 255 // 130)))
    cream.putalpha(f); b.alpha_composite(cream)
    b.convert("RGB").save(MAIL / "banner.jpg", quality=85, optimize=True)


if __name__ == "__main__":
    g = gates(); s = sky(); info = scroll(); banner(g, s)
    print("scroll size:", info)
    for p in sorted(OUT.iterdir()):
        print(f"  {p.name:20} {p.stat().st_size // 1024:4d} KB  {Image.open(p).size}")
