<picture><source media="(prefers-color-scheme: dark)" srcset="brand/lockup-dark.svg"><img src="brand/lockup.svg" alt="Cloud Nine" width="420"></picture>

# Music that stays yours, shared with your people

Cloud Nine turns a computer you already have into a music service for you and the people you invite.

**Website:** https://amirlev426.github.io/cloud-nine/

- **You own the files.** Your library is real files on your machine, not a licence that can expire.
- **You share with your people.** Invite anyone; they listen in the apps they like, on phone or computer.
- **No store can pull it.** Any Subsonic app works, and the server is yours. No company sits in the middle.
- **Free, offline, no ads.** No subscription, downloads that play without a connection, nothing between songs.
- **Artists get paid.** Every artist page links to where people can buy their music (Bandcamp, their own shop).

What's inside, all open source, in one install:

- **[Navidrome](https://www.navidrome.org/)**: your music library, streamed to any Subsonic music app, with offline downloads.
- **[Downtify](https://github.com/henriquesebastiao/downtify)**: paste a Spotify, Deezer or YouTube Music playlist and it keeps it synced into the library.
- **[Tailscale Funnel](https://tailscale.com/kb/1223/funnel)**: a public `https://<machine>.<tailnet>.ts.net` address, with no port forwarding and no domain to buy.
- **Invitations**: inviting someone creates their account and sends a personal link to a private invitation page
  (a short reveal, then the login). The same small site has Home, Get started, Help and Privacy pages.
- **The Cloud Nine page**: the front door. Setup in the browser, a full web player, an admin page (people,
  email, public address, sources, status), and one login for everything.
- **Sources** (optional): Cloud Nine can run an add-on you choose that lets music apps find songs outside the
  library. None is included; see [Sources](#sources-optional).

## ⚠ Legal: read this first
Cloud Nine is a tool. Whoever runs it (the **host**) decides what goes in it and who gets in (the **guests**).

- **The host is responsible** for what they download and share. Downloading from YouTube, Spotify, Deezer or
  other services may break their terms of service and copyright law where you live. Check before you do it.
- **Keep it private and free.** Invite only people you know, never sell access, never publish the files.
- **This project hosts no music** and runs no server for anyone. Each host runs their own copy on their own machine.
- **Downloading is done by separate projects** ([Downtify](https://github.com/henriquesebastiao/downtify) and
  any Sources add-on the host picks). Cloud Nine doesn't include code that gets around a service's encryption.
- **Buy the music you love.** Artist pages link to where you can buy it: it's how artists get paid.
- The first time downloads are turned on, the Cloud Nine page shows this notice and the host has to accept it.

**Rights holders:** if you think something in this repository infringes your rights, open an issue and it will
be looked at quickly.

## Requirements
- A machine that can stay on: Linux PC, Linux server, NAS, Windows 10/11 with Docker Desktop, or a Raspberry Pi 4/5 (64-bit).
- 2 GB RAM free and room for your music.
- A free [Tailscale](https://tailscale.com) account for the public address, with Funnel allowed in its access controls (see [server/README.md](server/README.md#3-finish-in-the-browser)).
- Optional: an email account to send invitations (Gmail, Outlook, Yahoo, iCloud, your provider's or your own server; most need an app password). Otherwise the invitation is shown for you to send.

## Install
Two ways to run the same setup (same apps, same Cloud Nine page); pick one per machine.

| | **Server edition** (most people) | **Desktop edition** |
|---|---|---|
| Runs on | Debian, Ubuntu, Fedora, Arch, Raspberry Pi OS, TrueNAS SCALE, Synology, Unraid, Windows… anything with Docker | an Arch / CachyOS desktop |
| How it runs | always on, restarts by itself | on demand (`music on` / `music off`), optional sync while the PC is idle (Hyprland) |
| Admin | Cloud Nine page, or `./cn …` | Cloud Nine page |
| Install | `sh server/install.sh` (Windows: `server\install.cmd`) | `bash setup.sh` |
| Guide | [server/README.md](server/README.md) | below |

```sh
git clone https://github.com/AmirLev426/cloud-nine.git
cd cloud-nine && sh server/install.sh        # server edition
```
Or, on a NAS, **one container** with no files at all: `ghcr.io/amirlev426/cloudnine`
(see [server/README.md](server/README.md#one-container-simplest-on-a-nas)).

The installer asks only for the music folder, then shows a link and a setup code: the rest (admin
password, Tailscale sign-in, email) is done in the browser. Nothing in the repository needs editing.

### Desktop edition (Arch / CachyOS)
```bash
sudo pacman -S --needed git
git clone https://github.com/AmirLev426/cloud-nine.git ~/cloud-nine
bash ~/cloud-nine/setup.sh
```
It asks for the music folder, installs and starts everything, asks you to sign in to Tailscale, then opens the
browser setup (admin password, email). If it says a reboot is needed, reboot and run it again. Safe to re-run.
Unattended: `CN_MUSIC_DIR=/path CN_ADMIN_PASS=… CN_TS_AUTHKEY=tskey-auth-… bash setup.sh` (or `CN_SKIP_TAILSCALE=1`).

**Updating an older desktop install** (before the Cloud Nine page): `git pull`, then `bash setup.sh`. It moves
everything over by itself (`scripts/desktop-migrate.sh`): the Navidrome database and its password key, Downtify's
data (its old Docker volume stays as a backup), the old Octo-Fiesta key (kept for a Sources add-on), and the admin and Gmail settings from your keyring.
The public address doesn't change (it stays this PC's Tailscale), so accounts, apps and invitation links keep working.
Back up `data/` and `/etc/music-server/` first anyway.

| Command | What it does |
|---|---|
| `music on` / `music off` / `music status` | start / stop Cloud Nine, show what's on |

It runs the server edition's `server/compose.yaml` plus `server/desktop.yaml` (on demand, local only, this PC's
Tailscale). The `music` command only reads root-owned copies in `/etc/music-server/`: after editing those files
or `server/.env`, re-run `bash setup.sh`.
On Hyprland, a user service (`music-idle`, config `scripts/music-idle.conf`) syncs playlists after 15 min idle,
and `feishin-music` starts Cloud Nine while Feishin is open. Both can be switched off on the Cloud Nine page
(Admin → On a desktop PC).

## Which music app?
Log in with the public address and your Cloud Nine username and password. Any Subsonic app works.

The same picks, in the same order, as the guests' step-by-step guide (`/welcome/setup.html`) and the page's **Apps** view:

| App | Platform | Notes |
|---|---|---|
| **Shelv Player** | iPhone, iPad | searches the server; offline: tap the download arrow on an album or playlist |
| **Ultrasonic** | Android (Play Store, F-Droid) | searches the server; offline: long-press an album → Download |
| **Feishin** | Windows, macOS, Linux | desktop player: gapless, crossfade, lyrics |
| The Cloud Nine page | any browser | full player, installable as an app |

Any other Subsonic app works too (NaviBeat, Narjo, Substreamer…). Apps that search the server also get a Sources
add-on's results, when one is on; Substreamer 8 only searches its own copy once its library sync is done.

## Sources (optional)
**What it does:** without it, search (in music apps and on the Cloud Nine page) only finds what's already in the
library. With it, search also shows songs that aren't there yet, marked "Not in library"; playing one downloads it
into the library, for everyone. Artist pages also get their full discography and an artist radio.

**How:** Cloud Nine doesn't include a downloader that gets around a streaming service's encryption. An admin can plug in
an add-on they choose: **Settings → Music → Sources** → paste the line from the add-on's release
(`https://…/sources.json#sha256=…`) and its key if it needs one → **Turn on**. Guests do nothing.
- The `#sha256=` part pins the exact files; Cloud Nine refuses anything that doesn't match.
- The add-on runs in its own container (`sources`, server and desktop editions) and only gets its own key and
  addresses, never Cloud Nine's secrets. In the one-container image it shares the container, so only use an add-on you trust.
- With no add-on, music apps talk to Navidrome directly.
- For add-on authors: a release is `sources.json` (`{"name", "version", "files": {"x86_64"|"aarch64": {"url", "sha256"}}}`)
  and a `.tar.gz` per CPU with an executable `run` at its top. Cloud Nine starts `run` with `CN_LISTEN`
  (serve the Subsonic API there), `CN_NAVIDROME`, `CN_MUSIC` (writable library), `CN_STATE` (writable folder) and
  `SOURCE_KEY`. See `server/run/sources.sh`.

**Phone data and storage**: Navidrome can shrink songs on the fly for phones. After someone's app has played
once, open Navidrome (public address) → Settings → Players, pick their app, set *Transcoding* to `mp3 audio`
and *Max bit rate* to 192 (or ask them to lower the quality in their app's settings). Offline downloads follow
the app's own download-quality setting.

**Playlists**: Cloud Nine page → Playlists (Downtify, already signed in) → Monitor → paste a public playlist link; it re-syncs every 15 minutes.

**Import your music**: Playlists → "Import your music…". Deezer: paste a public profile link. Spotify: the "Account data"
file from Spotify's "Download your data". Anything else: a CSV (TuneMyMusic, Soundiiz, Exportify, YouTube Music Takeout).
Missing songs are downloaded once through Downtify, then liked songs, artists and albums become the person's favourites
and playlists become their own playlists, filled in as songs arrive (checked every 15 minutes for a week;
state in `data/portal/imports.json`).

## On-hours (optional)
Cloud Nine page → **Settings → Server → On-hours**: run only at the hours you choose (say 08:00–01:00). On Linux with
systemd, the installers (`setup.sh`, or `server/install.sh` run as root) add a small timer that starts and stops
the apps at those times. Tick **sleep** and it also puts the machine to sleep at the stop time and wakes it at the
start time (`rtcwake`), but never while someone is using it or something blocks sleep. On Windows, most NAS
systems and the one-container image, use the system's own power schedule instead.

## Accounts & passwords
- Navidrome stores passwords encrypted with `ND_PASSWORDENCRYPTIONKEY` (`server/secrets.env`, both editions). **Back it up and never change it**: without it every password has to be reset.
- Invitations and reset emails only carry a personal link (`/welcome/invite.html#k=…`); the login is in the part after `#`,
  which browsers never send to the server.
- Users can change their own password in Navidrome (profile → Personal). Their Playlists (Downtify)
  login follows it automatically the next time they sign in on the Cloud Nine page.

## Project layout
```
cloud-nine/
├── setup.sh                          desktop edition (Arch): server setup + server/desktop.yaml
├── server/                           server edition (install.sh / install.cmd, compose.yaml, cn tools)
│   ├── portal/portal.py              the Cloud Nine page: front door, setup, admin, one login
│   └── run/                          start scripts: the sources slot and Tailscale follow the page's settings
├── scripts/                          music, music-accounts.py, music-invite.py, cn-schedule (on-hours),
│                                     desktop-migrate.sh (older desktop installs → server setup)
├── invite/site/                      the welcome site (served at /welcome/): Home, Get started, Help, Privacy, private invite; HTML/CSS/JS only
├── patches/                          deezer.py (Downtify fix)
└── tests/test_login_link.py          python3 -I -B tests/test_login_link.py   (CN_URL=https://… to use your address)
```

### Patches
- `patches/deezer.py`, mounted read-only into Downtify: reads Deezer playlists past 400 tracks. Made for the
  Downtify image pinned by digest in the compose files; re-apply it before changing that digest.

## License
Cloud Nine's own code: [AGPL-3.0-or-later](LICENSE), Copyright (C) 2026 AmirLev426.
Free for everyone, for any purpose. Keep the copyright and licence notices (credit), and if you change Cloud Nine
and let other people use it, including over a network, share your changed source code under the same licence.
`patches/deezer.py` stays AGPL-3.0 (Downtify), fonts are
SIL OFL: see [THIRD-PARTY.md](THIRD-PARTY.md).
