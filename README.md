# ☁️ Cloud Nine — free offline music for family & friends

## Install (Arch / CachyOS)
```bash
sudo pacman -S --needed git
git clone https://github.com/AmirLev426/cloud-nine.git ~/Music/music-server
bash ~/Music/music-server/setup.sh
```
It asks two things (music folder, one admin password for both apps), then installs and starts everything,
and finally asks you to sign in to Tailscale for the public address. If it says a reboot is needed, reboot
and run the same `bash …/setup.sh` again. Safe to re-run any time.
Then: `music-adduser <name>` to invite someone.

**NAS, Linux server or Windows?** Use the always-on server edition instead: see [server/README.md](server/README.md)
(Synology, Unraid, TrueNAS, OpenMediaVault, Debian/Ubuntu, Raspberry Pi, Windows).

**How it runs (on demand — nothing runs at boot):**
| Command / menu entry | What runs | Use it for |
|---|---|---|
| `music on` · "Music Server On" / "Music Downloads" | Navidrome + Downtify + Octo-Fiesta | Listening, download page, playlist syncs, search-anything. Downloads capped to `DOWNTIFY_RATE` (.env, 10mbit); Downtify gets 1 low-priority core |
| `music off` · "Music Server Off" | nothing | |
| `music status` | | what's on, song count |
| automatic | Downtify | after 15 min idle → syncs liked songs; stops when you're back |

Opening **Feishin** starts Navidrome automatically and stops it when Feishin closes.
Idle sync = user service `music-idle` (hypridle, config `scripts/music-idle.conf`). Disable: `systemctl --user disable --now music-idle`.

**Library:** `/mnt/music/MusicServer/Library` (internal SATA SSD, `~/Music/Library` links there, set as `MUSIC_DIR` in `.env`). `MusiqueMP3 (rare)/` = songs not on Deezer, copied from the external SSD.

**iPhone & friends:** Substreamer server `https://your-server.your-tailnet.ts.net` (works anywhere, no Tailscale app needed). Downtify page: same address + `:8443`. Invitation page: `/welcome/`. Server must be on (`music on`).

**Friends (≤5):** `music-adduser <name>` (creates them in Navidrome + Downtify and emails the invitation). No per-user download limit in this Downtify version.

**Search anything (Octo-Fiesta):** on the public address, music apps (`/rest`, the Subsonic API) go through Octo-Fiesta, a proxy in front of Navidrome; the web page and `/welcome` go straight to Navidrome. Feishin on this PC uses localhost:4533, so it skips it. In Substreamer/Feishin, search shows Deezer results too; playing one downloads it (MP3 128, free Deezer) into `Library/Octo-Fiesta/`. Partial album → open it, play or "download" it in Substreamer to fetch the missing tracks. Star a Deezer playlist → all of it downloads. Uses a **server-only** free Deezer account: set/replace its ARL with `music-deezer` (stored root-only in `/etc/music-server/octo-fiesta.secret.env`). Clean up `Library/Octo-Fiesta/` by hand now and then.

**Deezer likes:** Downtify → Playlist Monitor ("Coups de cœur", checked every 15 min while Downtify is on).

Images are pinned in `docker-compose.yml` (Downtify by digest because of `patches/deezer.py`). After editing `scripts/music`, `docker-compose.yml` or `.env`: re-run `bash setup.sh`.

## Project layout
```
music-server/
├── docker-compose.yml · .env · setup.sh
├── scripts/          music (→ /usr/local/bin/music), music-adduser, music-resetpw, music-deluser, music-deezer, common.sh (shared),
│                     music-accounts.py, music-invite.py, music-idle.conf, feishin-music
├── tests/            test_login_link.py  (python3 -I -B tests/test_login_link.py)
├── invite/
│   ├── source/       original images (gates, sky, scroll)
│   ├── site/         animated invitation page (served at https://<server>/welcome/)
│   └── build_assets.py   rebuilds site/assets from source/
└── data/navidrome/   Navidrome database

```
Publish the invitation page: `tailscale funnel --bg --set-path=/welcome ~/Music/music-server/invite/site`
Preview a moment of the intro: open `invite/site/index.html#t=3000` (frozen at 3 s).
**After editing `docker-compose.yml` or `.env`:** `sudo install -m644 docker-compose.yml .env /etc/music-server/` (the `music` command only reads these root-owned copies).

## Accounts & passwords
- Add someone: `music-adduser <name>` (asks their email, generates a 16-char password, emails the invitation).
- Forgot password: they reply to the invitation email → you run `music-resetpw <name>` → new password in both apps, emailed to them. Admin accounts are refused.
- Remove someone: `music-deluser <name>` (type the name again to confirm) → deleted from both apps. Songs stay; their playlists/likes go. Admin accounts are refused.
- They can change their own password: open the music address in a browser → profile → Personal → Change password (Downtify: Settings → General → Account).
- Storage: Downtify = scrypt hashes. Navidrome = AES-GCM encrypted with a private key in `/etc/music-server/navidrome.secret.env` (root-only; it has to be reversible for the Subsonic protocol). **Back up that file**: without it, every Navidrome password must be reset.
- Admin passwords (Navidrome + Downtify, used by music-adduser/resetpw): system keyring, saved after the first successful run. Forget them: `secret-tool clear service music-server key navidrome-admin` (and `downtify-admin`).
- Gmail App Password (for sending emails): system keyring (`secret-tool lookup service music-server key gmail-app-password`).

- `patches/octo-fiesta/` (Dockerfile + album-dedup.patch + download-external.patch: `download` of a Deezer song works like `stream`, for apps like Shelv that save offline with it; artist-page.patch: artist pages list the whole Deezer discography (not just 25 albums) with track counts, and Deezer albums link back to the local artist): Octo-Fiesta is built locally from tag v0.11 plus a fix so search doesn't show a Deezer copy of an album you already have. Upstream PR: https://github.com/V1ck3s/octo-fiesta/pull/371. Once upstream releases it, switch `image:` back to `ghcr.io/v1ck3s/octo-fiesta` and delete the folder.
- `patches/deezer.py` (mounted read-only into Downtify): fixes Deezer playlists over 400 tracks (Deezer stopped sending the next-page link). Made for the pinned Downtify image: before changing that digest, re-apply the patch to the new image's deezer.py (or drop the mount if upstream fixed it).
