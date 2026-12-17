# Third-party files

Cloud Nine's own code is under the [AGPL-3.0-or-later license](LICENSE). These files are not: they keep their own
licenses and are separate programs or works that Cloud Nine only ships next to its code.

| Files | From | License |
|---|---|---|
| `patches/deezer.py` | modified copy of `deezer.py` from [Downtify](https://github.com/henriquesebastiao/downtify) | AGPL-3.0 |
| `invite/site/assets/fonts/cinzel.woff2` (invitation email) | [Cinzel](https://github.com/NDISCOVER/Cinzel) | SIL OFL 1.1 ([text](invite/site/assets/fonts/OFL-Cinzel.txt)) |
| `brand/lockup*.svg` (wordmark) | Cinzel letter outlines, see the row above | SIL OFL 1.1 |
| `invite/site/assets/fonts/atkinson-*.woff2` | [Atkinson Hyperlegible](https://github.com/googlefonts/atkinson-hyperlegible), modified (zero without a slash, renamed "CN Atkinson") | SIL OFL 1.1 ([text](invite/site/assets/fonts/OFL-Atkinson.txt)) |
| `invite/site/assets/fonts/bricolage-display.woff2` | [Bricolage Grotesque](https://github.com/ateliertriay/bricolage) | SIL OFL 1.1 ([text](invite/site/assets/fonts/OFL-Bricolage.txt)) |

## Apps
The apps themselves (Navidrome, Downtify, Tailscale) are downloaded as Docker images
when you install; they are not part of this repository.

