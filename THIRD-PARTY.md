# Third-party files

Cloud Nine's own code is under the [0BSD license](LICENSE). These files are not: they keep their own
licenses and are separate programs or works that Cloud Nine only ships next to its code.

| Files | From | License |
|---|---|---|
| `patches/deezer.py` | modified copy of `deezer.py` from [Downtify](https://github.com/henriquesebastiao/downtify) | AGPL-3.0 |
| `patches/octo-fiesta/*.patch` | changes to [Octo-Fiesta](https://github.com/V1ck3s/octo-fiesta) (the Dockerfile builds Octo-Fiesta with them) | GPL-3.0 |
| `invite/site/assets/fonts/cinzel.woff2` | [Cinzel](https://github.com/NDISCOVER/Cinzel) | SIL OFL 1.1 ([text](invite/site/assets/fonts/OFL-Cinzel.txt)) |
| `invite/site/assets/fonts/inter.woff2` | [Inter](https://github.com/rsms/inter) | SIL OFL 1.1 ([text](invite/site/assets/fonts/OFL-Inter.txt)) |
| `invite/source/sfx/*`, `invite/site/assets/sfx/*` | freesound.org, see [CREDITS.txt](invite/source/sfx/CREDITS.txt) | CC0 |
| `invite/source/*.jpg`, `invite/source/*.avif` and the images built from them in `invite/site/assets/` | photos (gates, sky, parchment) | not covered by the 0BSD license |

The apps themselves (Navidrome, Downtify, Octo-Fiesta, Tailscale) are downloaded as Docker images
when you install; they are not part of this repository.
