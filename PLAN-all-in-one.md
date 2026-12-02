> **Note (2026-12-02):** Octo-Fiesta and the Deezer ARL are no longer part of Cloud Nine. They moved to an optional,
> separate add-on (Settings → Sources). The notes below are the original plan.

# Plan: Cloud Nine as one app

## Status (2026-12-01)
- **Step 1, Cloud Nine page: done** for the server edition (`server/portal/portal.py`). Browser setup wizard,
  admin page, one login for Navidrome and Downtify, Downtify behind the same address/login, installers down
  to one question. Tested end to end in Docker with the real Navidrome, Downtify, Octo-Fiesta (built with
  its patches and tests) and Tailscale: setup wizard, sign-in, invite / new password / remove, automatic
  Downtify sign-in, music-app requests through Octo-Fiesta (search, stream with seeking, download, covers),
  ARL change (Octo-Fiesta restarts with it), a real Tailscale sign-in from the page, HTTPS and Funnel checks,
  renaming the address, and both public addresses opened from a phone on mobile data.
  Found and fixed: Tailscale's start-up gave up on an unfinished sign-in after 60 s and made a new link.
  Not tested: Windows; real Deezer results (needs a real ARL).
- **Step 2, Playlists with spotDL: not done, on purpose.** spotDL's built-in Spotify key is rate-limited
  (tested: HTTP 429 with a 24 h wait), so every Spotify sync would hang unless each admin creates their own
  Spotify developer key. Downtify reads Spotify without a key (public embed pages). Used the plan's
  fallback instead: Downtify stays, hidden behind the Cloud Nine login (no separate accounts to manage).
- **Step 3, one image: done.** `server/image/Dockerfile` (Downtify's pinned Alpine image as the base, plus
  Navidrome, a self-contained Octo-Fiesta with the 3 patches, Tailscale and the Cloud Nine page) and
  `server/image/start.py` (starts all parts, restarts any that stops). `.github/workflows/image.yml` builds and
  smoke-tests it on pull requests and publishes `ghcr.io/amirlev426/cloudnine` (amd64 + arm64) from main.
  Tested here as one container running as uid 1000: setup, sign-in, invite, automatic Downtify sign-in, music
  apps through Octo-Fiesta (real Deezer search results), ARL change, `cn` inside the container, restart.
  After the first publish, make the package public on GitHub (Packages → cloudnine → settings) so NAS can pull it.
- **Step 4, one edition: done.** The desktop edition runs the server setup (`server/compose.yaml` +
  `server/desktop.yaml`): on demand, local only, published by the PC's own Tailscale, so the public
  address, accounts and invite links don't change. `setup.sh` moves an older install over
  (`scripts/desktop-migrate.sh`: Navidrome database and key, Downtify's volume copied, ARL, admin and
  Gmail from the keyring; Downtify re-linked to Navidrome). The Feishin and idle-sync switches on the page
  are read by `feishin-music` and `music sync`. Tested here on a recreated old desktop install (old guest
  password works on the page and in a music app, Downtify account kept, ARL restart, `music on/off/sync/
  pause`, both switches). Not tested here: Arch itself (pacman, keyring, Hyprland, the PC's Tailscale).
- **Octo-Fiesta patches:** upstream PRs #371-373 still open, no release after v0.11 (checked 2026-12-01).


Goal: make setup and day-to-day admin simpler, with **every feature kept**. Guests change nothing:
they keep Shelv Player, NaviBeat, Narjo, Substreamer, Feishin… and the same address and login.

## Final lineup
| Piece | Role | Status |
|---|---|---|
| Navidrome | the library the music apps connect to | stays |
| Octo-Fiesta | Deezer results in the apps' search; playing one downloads it | stays (the only way Shelv & co. can search and download Deezer songs) |
| Tailscale Funnel | the public `https://…ts.net` address | stays |
| Feishin | desktop player (gapless, crossfade, lyrics, media keys, Deezer results through the public address) | stays |
| **Cloud Nine page** (new) | browser setup wizard, admin tools, Playlists tab | new |
| Downtify | Spotify / YouTube Music / Deezer playlist sync | **replaced** by the Playlists tab (spotDL), removing a second account, the `:8443` address and `patches/deezer.py` |

Everything ships as **one Docker image** (`cloudnine`) with **one login**.

## 1. Cloud Nine page (start here)
Served by a small service behind Tailscale; opens in the browser (can be installed as an app via the
browser's "Install app", or opened in Chrome/Edge app mode so it looks like its own window).

- **Setup wizard** (replaces the 4 install questions and hand-editing `.env` / `secrets.env`):
  admin password, public name, "Sign in to Tailscale" button, a check that Funnel / public access works
  (shows the exact Tailscale access-control fix if not), Deezer ARL (optional), Gmail for invitations (optional).
  Generates `ND_PASSWORDENCRYPTIONKEY` and keeps everything in the data folder.
- **Admin tools**: invite / reset password / remove user (same code as `cn.py` + `music-accounts.py`),
  set the Deezer ARL, status, logs, backup reminder.
- **Switches**:
  - "Start the server when Feishin opens" (today's `feishin-music`), on/off.
  - "Sync playlists while the PC is idle" (today's `music-idle`), on/off.
  - (Both only matter on a desktop install.)
- **Single sign-on**: the page checks the login against Navidrome and passes users through with
  Navidrome's reverse-proxy login (`ND_REVERSEPROXYUSERHEADER` / `ND_REVERSEPROXYWHITELIST`).
- `/rest` keeps going to Octo-Fiesta, so music apps are unaffected. `cn` stays for terminal users.

## 2. Playlists tab (replaces Downtify)
- Guests and admins paste a Spotify, YouTube Music or Deezer playlist link; it re-syncs every 15 minutes;
  list, status and remove.
- Spotify / YouTube Music: **spotDL** (its playlist sync). Deezer: Octo-Fiesta, or spotDL if it handles the link.
- To check first: whether Octo-Fiesta can keep re-syncing a Deezer playlist like Downtify does; spotDL on
  playlists over 400 songs (what `patches/deezer.py` fixed); keep the download speed cap (`DOWNTIFY_RATE`).
- Fallback if it's harder than expected: keep Downtify, hidden behind the same login, without its own accounts.

## 3. One image
- Single `cloudnine` image containing Navidrome, Octo-Fiesta (with the 3 patches), Tailscale (userspace),
  spotDL and the Cloud Nine page; built automatically on GitHub whenever a version is bumped.
- Install = run one container and choose two folders (music, data), from the NAS's own UI
  (Synology, Unraid, TrueNAS) or one `docker run` line; then open `http://<machine>:4533` for the wizard.
- Backups = copy the data folder.

## 4. One edition
- The desktop edition (Arch / Hyprland) uses the same image: `music on` / `music off` start and stop the
  container; Feishin and idle-sync switches as above.
- Then remove `setup.sh`'s separate stack, `docker-compose.yml`, the duplicate `scripts/music-*`,
  `install.sh` / `install.cmd` / `install.ps1`, and shrink the per-platform guides.

## Stays outside Cloud Nine
- Docker on the machine (Docker Desktop on Windows).
- Allowing Funnel once in Tailscale's access controls (the wizard detects it and explains the fix).
