# Plan: Cloud Nine as one app (for later)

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
