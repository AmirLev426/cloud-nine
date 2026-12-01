# Third-party files

Cloud Nine's own code is under the [AGPL-3.0-or-later license](LICENSE). These files are not: they keep their own
licenses and are separate programs or works that Cloud Nine only ships next to its code.

| Files | From | License |
|---|---|---|
| `patches/deezer.py` | modified copy of `deezer.py` from [Downtify](https://github.com/henriquesebastiao/downtify) | AGPL-3.0 |
| `patches/octo-fiesta/*.patch` | changes to [Octo-Fiesta](https://github.com/V1ck3s/octo-fiesta) (the Dockerfile builds Octo-Fiesta with them) | GPL-3.0 |
| `invite/site/assets/fonts/cinzel.woff2` | [Cinzel](https://github.com/NDISCOVER/Cinzel) | SIL OFL 1.1 ([text](invite/site/assets/fonts/OFL-Cinzel.txt)) |
| `brand/lockup*.svg` (wordmark) | Cinzel letter outlines, see the row above | SIL OFL 1.1 |
| `invite/site/assets/fonts/inter.woff2` | [Inter](https://github.com/rsms/inter) | SIL OFL 1.1 ([text](invite/site/assets/fonts/OFL-Inter.txt)) |

The apps themselves (Navidrome, Downtify, Octo-Fiesta, Tailscale) are downloaded as Docker images
when you install; they are not part of this repository.

