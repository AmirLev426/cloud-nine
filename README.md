<picture><source media="(prefers-color-scheme: dark)" srcset="brand/lockup-dark.svg"><img src="brand/lockup.svg" alt="Cloud Nine" width="420"></picture>

# Your own music server for family & friends

Cloud Nine bundles a few open-source apps into one install:

- **[Navidrome](https://www.navidrome.org/)**: your music library, streamed to any Subsonic music app (phone or PC), with offline downloads.
- **[Downtify](https://github.com/henriquesebastiao/downtify)**: a download page; paste a Spotify, Deezer or YouTube Music playlist and it keeps it synced into the library.
- **[Octo-Fiesta](https://github.com/V1ck3s/octo-fiesta)**: a proxy in front of Navidrome. Music apps that search the server also get Deezer results; playing one downloads it into the library.
- **[Tailscale Funnel](https://tailscale.com/kb/1223/funnel)**: a public `https://<machine>.<tailnet>.ts.net` address, with no port forwarding and no domain to buy.
- **An invitation page and email**: inviting someone creates their account and sends a personal link to a private invitation page (a short reveal, then the login). The same small site has Home, Get started, Help and Privacy pages.
- **The Cloud Nine page**: the front door. Setup in the browser, an admin page (invite, passwords, Deezer,
  email, public address, status), and one login that opens the music library and the Playlists page.

Built for a handful of people (about 5).

## ⚠ Read this first
For **personal use only**. Downloading from Deezer, YouTube or Spotify may break their terms of service
and copyright law where you live, and you are responsible for what you download and share.
Octo-Fiesta needs a Deezer **ARL** (a login cookie). Treat it like a password: use a throwaway free
Deezer account and **never share your ARL**.

## Requirements
- A machine that can stay on: Linux PC, Linux server, NAS, Windows 10/11 with Docker Desktop, or a Raspberry Pi 4/5 (64-bit).
- 2 GB RAM free and room for your music.
- A free [Tailscale](https://tailscale.com) account for the public address, with Funnel allowed in its access controls (see [server/README.md](server/README.md#3-the-4-questions)).
- Optional: a Gmail address and [App Password](https://myaccount.google.com/apppasswords) to email invitations (otherwise the invitation is printed for you to send).

## Install
Two ways to run the same setup (same apps, same Cloud Nine page); pick one per machine.

| | **Server edition** (most people) | **Desktop edition** |
|---|---|---|
| Runs on | Debian, Ubuntu, Fedora, Arch, Raspberry Pi OS, TrueNAS SCALE, Synology, Unraid, Windows… anything with Docker | an Arch / CachyOS desktop |
| How it runs | always on, restarts by itself | on demand (`music on` / `music off`), optional sync while the PC is idle (Hyprland) |
| Octo-Fiesta (Deezer search) | ✅ | ✅ |
| Admin | Cloud Nine page, or `./cn …` | Cloud Nine page, or `music-adduser …` |
| Install | `sh server/install.sh` (Windows: `server\install.cmd`) | `bash setup.sh` |
| Guide | [server/README.md](server/README.md) | below |

```sh
git clone https://github.com/AmirLev426/cloud-nine.git
cd cloud-nine && sh server/install.sh        # server edition
```
Or, on a NAS, **one container** with no files at all: `ghcr.io/amirlev426/cloudnine`
(see [server/README.md](server/README.md#one-container-simplest-on-a-nas)).

The installer asks only for the music folder, then shows a link and a setup code: the rest (admin
password, Tailscale sign-in, Deezer, email) is done in the browser. Nothing in the repository needs editing.

### Desktop edition (Arch / CachyOS)
```bash
sudo pacman -S --needed git
git clone https://github.com/AmirLev426/cloud-nine.git ~/cloud-nine
bash ~/cloud-nine/setup.sh
```
It asks for the music folder, installs and starts everything, asks you to sign in to Tailscale, then opens the
browser setup (admin password, Deezer, email). If it says a reboot is needed, reboot and run it again. Safe to re-run.
Unattended: `CN_MUSIC_DIR=/path CN_ADMIN_PASS=… CN_TS_AUTHKEY=tskey-auth-… bash setup.sh` (or `CN_SKIP_TAILSCALE=1`).

**Updating an older desktop install** (before the Cloud Nine page): `git pull`, then `bash setup.sh`. It moves
everything over by itself (`scripts/desktop-migrate.sh`): the Navidrome database and its password key, Downtify's
data (its old Docker volume stays as a backup), the Deezer ARL, and the admin and Gmail settings from your keyring.
The public address doesn't change (it stays this PC's Tailscale), so accounts, apps and invitation links keep working.
Back up `data/` and `/etc/music-server/` first anyway.

| Command | What it does |
|---|---|
| `music on` / `music off` / `music status` | start / stop Cloud Nine, show what's on |
| `music-adduser <name>` | new account + invitation email (also on the Cloud Nine page → Admin) |
| `music-resetpw <name>` / `music-deluser <name>` | new password (emailed) / remove someone (admins are refused) |
| `music-deezer` | set or replace Octo-Fiesta's Deezer ARL (also on the Cloud Nine page) |

It runs the server edition's `server/compose.yaml` plus `server/desktop.yaml` (on demand, local only, this PC's
Tailscale). The `music` command only reads root-owned copies in `/etc/music-server/`: after editing those files
or `server/.env`, re-run `bash setup.sh`.
On Hyprland, a user service (`music-idle`, config `scripts/music-idle.conf`) syncs playlists after 15 min idle,
and `feishin-music` starts Cloud Nine while Feishin is open. Both can be switched off on the Cloud Nine page
(Admin → On a desktop PC).

## Which music app?
Log in with the public address and your Cloud Nine username and password. Deezer results need a Deezer ARL (`music-deezer` or `./cn deezer`).

| App | Platform | Deezer results in search? |
|---|---|---|
| **Shelv Player** | iOS, iPadOS | ✅ it searches the server. Its offline download works with Deezer songs too |
| **Ultrasonic** | Android (Play Store, F-Droid) | ✅ it searches the server. Offline: long-press an album → Download |
| NaviBeat, Narjo | iOS | ✅ they search the server |
| Substreamer 8 | iOS, Android | ❌ once its library sync is complete it only searches its local copy. Your library, playlists and offline downloads work fine |
| Feishin | Windows, macOS, Linux | ✅ through the public address (not through `localhost:4533`, which skips Octo-Fiesta) |
| Any Subsonic app | | your library works. Deezer results only if the app sends its searches to the server |

Playing a Deezer result downloads it (MP3 128 kbps with a free Deezer account) into `Octo-Fiesta/` in your
music folder. Starring a Deezer playlist downloads all of it. Clean that folder by hand now and then.

**Phone data and storage**: Navidrome can shrink songs on the fly for phones. After someone's app has played
once, open Navidrome (public address) → Settings → Players, pick their app, set *Transcoding* to `mp3 audio`
and *Max bit rate* to 192 (or ask them to lower the quality in their app's settings). Offline downloads follow
the app's own download-quality setting.

**Playlists**: Cloud Nine page → Playlists (Downtify, already signed in) → Monitor → paste a public playlist link; it re-syncs every 15 minutes.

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
│   └── run/                          start scripts: Octo-Fiesta and Tailscale follow the page's settings
├── scripts/                          music, music-adduser/resetpw/deluser/deezer, music-accounts.py, music-invite.py,
│                                     desktop-migrate.sh (older desktop installs → server setup)
├── invite/site/                      the welcome site (served at /welcome/): Home, Get started, Help, Privacy, private invite; HTML/CSS/JS only
├── patches/                          deezer.py (Downtify fix) · octo-fiesta/ (local build with 3 patches)
└── tests/test_login_link.py          python3 -I -B tests/test_login_link.py   (CN_URL=https://… to use your address)
```

### Patches
- `patches/deezer.py`, mounted read-only into Downtify: reads Deezer playlists past 400 tracks. Made for the
  Downtify image pinned by digest in the compose files; re-apply it before changing that digest.
- `patches/octo-fiesta/`: Octo-Fiesta v0.11 built locally with three fixes, all offered upstream:
  album dedup in search ([#371](https://github.com/V1ck3s/octo-fiesta/pull/371)), `download` of Deezer songs
  (for apps like Shelv, [#372](https://github.com/V1ck3s/octo-fiesta/pull/372)), and full Deezer discographies with
  track counts on artist pages ([#373](https://github.com/V1ck3s/octo-fiesta/pull/373)). Once upstream
  releases them, switch `image:` back to `ghcr.io/v1ck3s/octo-fiesta` and delete the folder.

## License
Cloud Nine's own code: [AGPL-3.0-or-later](LICENSE), Copyright (C) 2026 AmirLev426.
Free for everyone, for any purpose. Keep the copyright and licence notices (credit), and if you change Cloud Nine
and let other people use it, including over a network, share your changed source code under the same licence.
`patches/deezer.py` stays AGPL-3.0 (Downtify), `patches/octo-fiesta/*` stays GPL-3.0 (Octo-Fiesta), fonts are
SIL OFL: see [THIRD-PARTY.md](THIRD-PARTY.md).
