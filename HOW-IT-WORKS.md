# How Cloud Nine works (the short version)

Cloud Nine = **a few Docker containers on your PC** that turn your music folder into a private
"Spotify" for you and the people you invite. That's it. Everything else is glue around that.

## 1. The pieces

| Piece | What it is | What it does |
|---|---|---|
| **Navidrome** | open-source music server | Reads your music folder, streams it to apps (Subsonic API), keeps accounts, playlists, favourites |
| **Downtify** | open-source downloader | You paste a Spotify/Deezer/YouTube Music playlist → it downloads the songs into the music folder and re-syncs every 15 min |
| **Portal** ("the Cloud Nine page") | *your own code*: `server/portal/portal.py` (+ `static/app.js`) | The front door. **Every request goes through it.** Setup wizard, admin page, web player, one login for everything |
| **Tailscale Funnel** | Tailscale feature | Gives a public `https://<name>.<tailnet>.ts.net` address without opening ports on your router |
| **Sources slot** (optional) | an empty container | Can run a third-party add-on (yours is Octo-Fiesta, in the separate `cloud-nine-sources` repo) so search also finds songs *not* in the library and downloads them on play |
| **Welcome site** | plain HTML/CSS/JS in `invite/site/` | Served at `/welcome/`: Home, Get started, Help, Privacy, and the private invitation page |

## 2. How a request flows

```mermaid
flowchart LR
  Phone["Phone app (Shelv, Ultrasonic…)"] -->|HTTPS| TS[Tailscale Funnel :443]
  Browser["Browser"] -->|HTTPS| TS
  TS --> P["Portal (portal.py) :4530"]
  P -->|"/rest/* (music apps)"| S{"Sources add-on on?"}
  S -->|yes| SRC[Sources add-on] --> ND[Navidrome]
  S -->|no| ND
  P -->|"/app, everything else"| ND
  P -->|"/welcome/*"| W[invite/site files]
  P -->|"/, /_cn/* (setup, admin, player)"| P
  TS2[Tailscale Funnel :8443] --> P2["Portal, Downtify mode :4531"] --> DT[Downtify]
  DT -->|writes songs| M[(Music folder)]
  ND -->|reads, rescans every 1 min| M
```

Key ideas:
- **Navidrome and Downtify are never reachable directly from outside.** Only the portal is exposed (port 4530 → public 443,
  4531 → public 8443). Navidrome listens on `127.0.0.1` only.
- **One login.** You sign in on the portal; it then talks to Navidrome *as you* using a secret reverse-proxy header
  (`ND_REVERSEPROXYUSERHEADER`) that it strips from any outside request, so nobody can fake it. For Downtify it logs in
  for you and keeps the Downtify cookie inside your portal session.
- The routing table lives in `handle_any()` in `server/portal/portal.py` (around line 1544).
- All containers share one network namespace (the tiny `net` "pause" container), so they talk via `127.0.0.1`.

## 3. Two editions, same containers

| | **Server edition** | **Desktop edition** (what you run) |
|---|---|---|
| For | NAS / always-on Linux / Windows | an everyday Arch/CachyOS PC |
| Install | `sh server/install.sh` | `bash setup.sh` |
| Compose files | `server/compose.yaml` | `compose.yaml` **+** `server/desktop.yaml` (overrides) |
| Tailscale | its own container | the PC's own Tailscale |
| Running | always on | on demand: `music on` / `music off` / `music status` |
| Admin CLI | `./cn …` (runs `cn.py` in a throwaway container) | the Cloud Nine page |

There's also a **one-container image** (`server/image/`, `start.py` starts every part inside one container), built and
published to `ghcr.io/.../cloudnine` by GitHub Actions (`.github/workflows/image.yml`). Meant for NAS users.

**Desktop specifics** (`scripts/music`):
- It's a root wrapper installed in `/usr/local/bin/music` that only reads **root-owned copies** in `/etc/music-server/`
  (compose files, `.env`, `paths`). ⇒ after editing `server/.env` or the compose files, **re-run `bash setup.sh`** so the
  copies are refreshed.
- `music on` mounts the music drive if needed, starts the containers, caps download speed (`tc`, default 10 Mbit).
- `music sync` / `music pause`: started by the `music-idle` service when the PC is idle (Hyprland) to sync playlists.
- `scripts/feishin-music` starts Cloud Nine while Feishin is open.

## 4. Where things are stored

```
server/
  .env              folders, names, ports         (written by the installer)
  secrets.env       keys — ND_PASSWORDENCRYPTIONKEY: BACK UP, NEVER CHANGE (all passwords depend on it)
  data/navidrome/   Navidrome database
  data/downtify/    Downtify settings + monitored playlists
  data/portal/      portal settings, sessions, import jobs, caches
  data/shared/      the Sources add-on + its key, Tailscale name
  data/tailscale/   Tailscale login state (server edition)
<music folder>      the actual song files (Downtify & the add-on write here, Navidrome reads)
```
`data/` and the `.env` files are gitignored: the repo is code only, everything personal stays on the machine.

## 5. Everyday features and where they live

| Feature | How it works | Code |
|---|---|---|
| **First setup** | Installer prints a link + setup code → browser wizard sets admin password, Tailscale, email | `portal.py` (`/_cn/setup`, `first_admin`) |
| **Invite someone** | Admin page → creates the Navidrome account + Downtify account, emails a link `/welcome/invite.html#k=…`. The login is after `#`, which browsers never send to a server | `portal.py` (`add_user`, `invite_send`), `invite/site/invite.*` |
| **Web player** | Single-page app on `/` once signed in | `server/portal/static/app.js` |
| **Playlists** | Playlists page = Downtify embedded; "Monitor" a playlist link → re-synced every 15 min | Downtify + `patches/deezer.py` (fix for Deezer playlists > 400 songs) |
| **Import your music** | Deezer profile / Spotify data export / CSV → missing songs downloaded, likes & playlists recreated in Navidrome | `portal.py` (`import_*`), state in `data/portal/imports.json` |
| **Supporting artists** | Artist pages link to where to buy (MusicBrainz lookups) | `portal.py` (`support_links`) |
| **Lyrics / covers** | Portal reads `.lrc` files and fixes missing `cover.jpg` | `portal.py` (`lyrics_for`, `covers_fix`) |
| **Sources add-on** | Paste `https://…/sources.json#sha256=…` in Settings → Sources; portal downloads, checks the hash, unpacks it; `run/sources.sh` starts it; `/rest` goes through it when it's up | `portal.py` (`install_source`), `server/run/sources.sh` |
| **On-hours** | Optional systemd timer starts/stops (and can sleep/wake) the machine at set hours | `scripts/cn-schedule`, `scripts/install-schedule.sh` |
| **Accounts CLI** | `./cn adduser/resetpw/deluser…` (server) | `server/cn.py`, `scripts/music-accounts.py`, `scripts/music-invite.py` |

## 6. Listening

Any **Subsonic** app works, pointed at the public address with your Cloud Nine username/password:
Feishin (PC), Shelv (iPhone), Ultrasonic (Android), or the Cloud Nine page in a browser.

## 7. If something breaks — where to look

```bash
music status                                   # desktop: what's running
docker ps                                      # containers are named cloudnine-<app>-1
docker logs cloudnine-portal-1 --tail 50       # the front door (most problems show up here)
docker logs cloudnine-navidrome-1 --tail 50
docker logs cloudnine-downtify-1 --tail 50
```
- "Music folder not found" on `music on` → the music drive didn't mount (NTFS flagged dirty → `ntfsck`).
- Changed `.env` / compose but nothing changed → re-run `bash setup.sh` (desktop reads `/etc/music-server` copies).
- Tests: `python3 -I -B tests/test_login_link.py`.

## 8. Repo map

```
setup.sh                 desktop installer
server/                  server edition: compose.yaml, desktop.yaml, install.*, cn tools
  portal/                the Cloud Nine page (Python stdlib only, no build step) + static/app.js
  run/                   start scripts for the Sources slot and Tailscale
  image/                 the one-container image (Dockerfile + start.py)
  tailscale/serve.json   Funnel config: 443 → portal, 8443 → portal (Downtify mode)
scripts/                 music (on/off), idle sync, Feishin hook, on-hours, accounts, migration
invite/site/             welcome + invitation site (static)
patches/deezer.py        Downtify fix
tests/                   login-link test
.github/                 CI: builds the one-container image; Dependabot
```
