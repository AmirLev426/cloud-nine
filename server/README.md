# ☁️ Cloud Nine — server edition (NAS, Linux server, Windows)

Same Cloud Nine (music app, downloads, Deezer/Spotify playlist sync, invitation page, public address),
but **always on** and needing **only Docker**. (The Arch desktop edition is `setup.sh` in the folder above;
this folder doesn't touch it.) Octo-Fiesta (Deezer results in search) is built during install; give it a Deezer ARL when asked, or later with `./cn deezer`.

| | PC edition (`../setup.sh`) | Server edition (this folder) |
|---|---|---|
| Runs | on demand (`music on/off`), idle sync | always on, restarts by itself |
| Needs | Arch / CachyOS | anything with Docker |
| Public address | Tailscale on the PC | Tailscale inside Docker (nothing to install) |
| Commands | `music-adduser bob` … | `./cn adduser bob` … (`cn adduser bob` on Windows) |

⚠ Don't run both editions **on the same machine**: they would fight over the ports.
Each machine needs its **own public name** (the installer asks; e.g. `cloudnine-nas`).

## 1. Get the files
- **With git:** `git clone https://github.com/AmirLev426/cloud-nine.git`
- **Without git** (Synology, Windows): on GitHub, green **Code** button → **Download ZIP**, then unzip.

## 2. Install — pick your machine

**Debian / Ubuntu / Raspberry Pi OS / OpenMediaVault / any Linux server** (SSH in, or open a terminal)
```sh
cd cloud-nine && sh server/install.sh
```
No Docker yet? The installer offers to install it (Debian, Ubuntu, Raspberry Pi OS, OMV, Fedora, Arch).

**Synology (DSM 7.2+)**
1. Package Center → install **Container Manager**.
2. Control Panel → Terminal & SNMP → enable **SSH**.
3. Put the unzipped folder in a shared folder, e.g. `/volume1/docker/cloud-nine`.
4. SSH in (`ssh you@nas-ip`), then: `cd /volume1/docker/cloud-nine && sudo sh server/install.sh`
   Suggested music folder: `/volume1/music/CloudNine`.

**Unraid**
1. Apps → install **Docker Compose Manager** (adds `docker compose`).
2. Copy the folder to `/mnt/user/appdata/cloud-nine`.
3. Terminal (top-right `>_`): `cd /mnt/user/appdata/cloud-nine && sh server/install.sh`
   Suggested music folder: `/mnt/user/music/CloudNine`.

**TrueNAS SCALE (24.10+)**
1. Apps → Configuration → Choose Pool (this starts Docker).
2. Make a dataset for the app (e.g. `/mnt/tank/apps/cloud-nine`) and one for music (`/mnt/tank/music`).
3. Copy the folder there, then System → Shell: `cd /mnt/tank/apps/cloud-nine && sudo sh server/install.sh`
   Suggested music folder: `/mnt/tank/music/CloudNine`.

**Windows 10/11**
1. Unzip the folder somewhere permanent (e.g. `Documents\cloud-nine`).
2. Double-click **`server\install.cmd`**. No Docker Desktop yet? It installs it (then restart Windows and run it again).
3. In Docker Desktop: Settings → General → tick **Start Docker Desktop when you sign in** (the server only runs while Windows is on).

## 3. The 4 questions
1. **Music folder**: where songs are saved (Enter = suggested one).
2. **Admin password**: one password for both apps (user `admin`).
3. **Public name**: becomes `https://<name>.<your-tailnet>.ts.net`. Must be unused in your tailnet (e.g. `cloudnine-nas` if a desktop install already uses `cloudnine`).
4. **Tailscale auth key**: optional. Press Enter and the installer shows a link to sign in instead.
   (A key: login.tailscale.com → Settings → Keys → Generate auth key.)

Funnel (public access) must be allowed once for your Tailscale account: if the address doesn't open
from your phone's mobile data, open login.tailscale.com → Access controls and make sure the policy has
`"nodeAttrs": [{"target": ["autogroup:member"], "attr": ["funnel"]}]`.

## 4. Everyday use (in the `server` folder)
| | Linux / NAS | Windows |
|---|---|---|
| Invite someone | `./cn adduser bob bob@mail.com` | `cn adduser bob bob@mail.com` |
| New password | `./cn resetpw bob` | `cn resetpw bob` |
| Remove someone | `./cn deluser bob` | `cn deluser bob` |
| Public address | `./cn url` | `cn url` |
| Is it running? / logs | `./cn status` · `./cn logs navidrome` | `cn status` · `cn logs navidrome` |

Without email set up, `cn adduser` prints the invitation to send yourself. To email it automatically,
fill `GMAIL_USER` and `GMAIL_APP_PASSWORD` in `server/secrets.env` (an App Password from
myaccount.google.com/apppasswords).

## Files
- `server/.env`: folders, public name, user ids. `server/secrets.env`: passwords and the Navidrome
  encryption key. **Back up `secrets.env`** and **never change `ND_PASSWORDENCRYPTIONKEY`**.
- `server/data/`: app databases (back it up with your music).
- Shared with the PC edition: `../scripts/music-accounts.py`, `../scripts/music-invite.py`,
  `../patches/deezer.py`, `../invite/`.
