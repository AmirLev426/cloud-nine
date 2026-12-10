#!/usr/bin/env python3
"""Turn the home page design (a canvas .dc.html file) into the static website/index.html.

  python3 website/export.py path/to/Home.dc.html

The canvas refers to its images and fonts as /_blob/<id>; BLOBS maps them to the files in website/assets.
Search-engine tags (canonical address, preview image, structured data) are added here, not in the design.
"""
import html, json, re, sys
from pathlib import Path

SITE = "https://amirlev426.github.io/cloud-nine/"
OUT = Path(__file__).resolve().parent
BLOBS = {
    "f1a24a9139e625c898423bf1fc9ae569": "assets/hero-en.webp",
    "735305cd5aac82741d331c0dacab757d": "assets/hero-fr.webp",
    "29c8c1be499684837c5514fbf409663c": "assets/library-en.webp",
    "f9b79d480db631f212368a9ae2d95515": "assets/library-fr.webp",
    "ade181c646803e15f44e3004e3453bd3": "assets/phone-en.webp",
    "cddf43e95341f4aef94a21ada4316757": "assets/phone-fr.webp",
    "38376970690592601914c3da29bee418": "assets/invite-form.webp",
    "3334ace8b51f06f32d481c90a387e3ec": "assets/fonts/bricolage-display.woff2",
    "d1d6e085b81f3be6c95b12394691e1e2": "assets/fonts/atkinson-400.woff2",
    "fb9e8dc232288d2cdb9a74ce4c2743ec": "assets/fonts/atkinson-700.woff2",
}
DESC = ("Cloud Nine is your own music streaming service: it runs on your computer, and you choose who listens. "
        "Import your library, play it anywhere, invite guests. Free and open source.")
LD = {"@context": "https://schema.org", "@type": "SoftwareApplication", "name": "Cloud Nine", "url": SITE,
      "description": DESC, "applicationCategory": "MultimediaApplication",
      "operatingSystem": "Linux, Windows, NAS, Raspberry Pi", "license": "https://www.gnu.org/licenses/agpl-3.0.html",
      "offers": {"@type": "Offer", "price": "0", "priceCurrency": "EUR"},
      "codeRepository": "https://github.com/AmirLev426/cloud-nine", "image": SITE + "assets/preview.png"}


def main():
    src = Path(sys.argv[1]).read_text()
    head = re.search(r"<helmet>(.*?)</helmet>", src, re.S).group(1)
    title = re.search(r"<title>.*?</title>", src, re.S).group(0)
    body = re.search(r"</helmet>(.*?)</x-dc>", src, re.S).group(1)
    script = re.search(r"data-dc-script[^>]*>(.*?)</script>", src, re.S).group(1)
    if "{{" in body or "<sc-" in body:
        sys.exit("the design uses canvas templates: extend export.py first")
    head = re.sub(r'<meta name="description"[^>]*>', "", head)
    seo = (f'<meta name="description" content="{html.escape(DESC)}">\n'
           f'<link rel="canonical" href="{SITE}">\n'
           f'<meta property="og:url" content="{SITE}">\n'
           f'<meta property="og:site_name" content="Cloud Nine">\n'
           f'<meta property="og:image" content="{SITE}assets/preview.png">\n'
           '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">\n'
           '<meta name="twitter:card" content="summary_large_image">\n'
           '<link rel="apple-touch-icon" href="assets/apple-touch-icon.png">\n'
           f'<script type="application/ld+json">{json.dumps(LD)}</script>\n')
    page = (f'<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n{title}{head}{seo}</head>\n<body>{body}\n'
            '<script>class DCLogic{constructor(p){this.props=p||{};this.state={}}setState(){}}\n'
            f'{script}\nnew Component().componentDidMount();</script>\n</body>\n</html>\n')
    for k, v in BLOBS.items():
        page = page.replace("/_blob/" + k, v)
    left = re.findall(r"/_blob/\w+", page)
    if left:
        sys.exit(f"unmapped canvas files: {sorted(set(left))}")
    (OUT / "index.html").write_text(page)
    print("wrote", OUT / "index.html", len(page), "bytes")


if __name__ == "__main__":
    main()
