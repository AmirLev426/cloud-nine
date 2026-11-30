# Third-party files

Cloud Nine's own code is under the [0BSD license](LICENSE). These files are not: they keep their own
licenses and are separate programs or works that Cloud Nine only ships next to its code.

| Files | From | License |
|---|---|---|
| `patches/deezer.py` | modified copy of `deezer.py` from [Downtify](https://github.com/henriquesebastiao/downtify) | AGPL-3.0 |
| `patches/octo-fiesta/*.patch` | changes to [Octo-Fiesta](https://github.com/V1ck3s/octo-fiesta) (the Dockerfile builds Octo-Fiesta with them) | GPL-3.0 |
| `invite/site/assets/fonts/cinzel.woff2` | [Cinzel](https://github.com/NDISCOVER/Cinzel) | SIL OFL 1.1 ([text](invite/site/assets/fonts/OFL-Cinzel.txt)) |
| `brand/lockup*.svg` (wordmark) | Cinzel letter outlines, see the row above | SIL OFL 1.1 |
| `invite/site/assets/fonts/inter.woff2` | [Inter](https://github.com/rsms/inter) | SIL OFL 1.1 ([text](invite/site/assets/fonts/OFL-Inter.txt)) |
| `invite/source/sfx/*`, `invite/site/assets/sfx/*` | freesound.org, see [CREDITS.txt](invite/source/sfx/CREDITS.txt) | CC0 |
| `invite/source/versailles_gate.png` → `frame.webp`, `door-left.webp`, `door-right.webp` | ["Château de Versailles - grille royale 02"](https://commons.wikimedia.org/wiki/File:Ch%C3%A2teau_de_Versailles_-_grille_royale_02.jpg) by François de Dijon, cropped, background removed and retouched (see `invite/build_assets.py`) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) (these 4 files only) |
| `invite/source/sky.jpg` → `invite/site/assets/sky.jpg` | [Pexels photo 14691368](https://www.pexels.com/photo/14691368/) by Ajay Gireesh | Pexels license |

The apps themselves (Navidrome, Downtify, Octo-Fiesta, Tailscale) are downloaded as Docker images
when you install; they are not part of this repository.

