# ☁️ Cloud Nine — server edition (NAS, Linux server, Windows)

Same Cloud Nine (music server, web player, playlist sync, accounts, public address),
but **always on** and needing **only Docker**. (The Arch desktop edition, `setup.sh` in the folder above, runs
this same setup on demand, with `desktop.yaml` on top.) Setup and admin happen in the browser
on the **Cloud Nine page**: one address and one login for everything.

| | PC edition (`../setup.sh`) | Server edition (this folder) |
|---|---|---|
| Runs | on demand (`music on/off`), idle sync | always on, restarts by itself |
| Needs | Arch / CachyOS | anything with Docker |
| Public address | Tailscale on the PC | Tailscale inside Docker (nothing to install) |
| Commands | `music on/off/status` (accounts: the Cloud Nine page) | `./cn adduser bob` … (`cn adduser bob` on Windows) |

⚠ Don't run both editions **on the same machine**: they would fight over the ports.
Each machine needs its **own public name** (the installer asks; e.g. `cloudnine-nas`).

## One container (simplest on a NAS)
The whole of Cloud Nine is also one image, `ghcr.io/amirlev426/cloudnine` (amd64 and arm64), built from
`image/Dockerfile` by GitHub Actions. No files to download, no installer: add one container in your NAS's
Docker app (Synology Container Manager, Unraid, TrueNAS, Portainer…) or run:
```sh
docker run -d --name cloudnine --restart unless-stopped --user 1000:1000 \
  -p 4533:4530 -p 8000:4531 \
  -v /path/to/music:/music -v /path/to/cloudnine-data:/data \
  ghcr.io/amirlev426/cloudnine
```
- Two folders: **music**, and **data** (databases, settings and `secrets.env`: back it up with your music).
  `--user` = the owner of those folders (`id -u` / `id -g`).
- Then open `http://<machine>:4533/_cn/setup`; the setup code is in `docker logs cloudnine`. Same browser setup
  and Cloud Nine page as below. Terminal: `docker exec -it cloudnine cn adduser bob`.
- Update: pull the new image and recreate the container (the data folder keeps everything).
- Optional: `-e TS_HOSTNAME=cloudnine-nas` (public name), `-e TS_AUTHKEY=…`, `-e TZ=Europe/Paris`,
  `-e CN_TAILSCALE=off` if you publish it yourself.

The rest of this page is the classic install (a folder with compose files), which builds the same apps on your machine.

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

## 3. Finish in the browser
The installer asks one thing: the **music folder** (Enter = the suggested one). It then prints a link and a
**setup code**: open `http://<this-machine>:4533/_cn/setup` on a computer or phone on your home network.
1. **Admin password**: one password for everything (you sign in as `admin`).
2. **Public address**: press **Sign in to Tailscale** (free account), come back, press **Check again**. It
   becomes `https://<name>.<your-tailnet>.ts.net`; the name must be unused in your tailnet (e.g. `cloudnine-nas`).
   The page checks the two Tailscale settings that must be on and shows the fix if one isn't:
   HTTPS certificates (login.tailscale.com → DNS) and Funnel (Access controls:
   `"nodeAttrs": [{"target": ["autogroup:member"], "attr": ["funnel"]}]`).
3. **Email** (optional): to email invitations, from any email account. Common providers are found by themselves; others take a server such as `smtp.example.com:587`. Gmail, Outlook, Yahoo and iCloud need an app password.

Lost the code? `./cn setup-code`. Unattended installs can skip the browser:
`CN_MUSIC_DIR=… CN_ADMIN_PASS=… CN_HOSTNAME=… CN_TS_AUTHKEY=… sh server/install.sh`.

## 4. Everyday use
Open the **Cloud Nine page** (your public address, or `http://<this-machine>:4533`) and sign in as `admin`:
**Settings** has, besides the player's own settings: People (invitations, new passwords, removing someone) and the
invitation email; Music (album covers, artist links, Sources: the optional add-on for songs outside the library, see
the [main README](../README.md#add-ons-optional)); Server (status, the public address, on-hours). Everyone signs in there with their music-app login; **Playlists** (Downtify) opens already signed in.

The same from a terminal, in the `server` folder:

| | Linux / NAS | Windows |
|---|---|---|
| Invite someone | `./cn adduser bob bob@mail.com` | `cn adduser bob bob@mail.com` |
| New password | `./cn resetpw bob` | `cn resetpw bob` |
| Remove someone | `./cn deluser bob` | `cn deluser bob` |
| Public address | `./cn url` | `cn url` |
| Is it running? / logs | `./cn status` · `./cn logs portal` (or navidrome, sources, downtify, tailscale) | `cn status` · `cn logs portal` |

## Files
- `server/.env`: folders, default public name, user ids. `server/secrets.env`: the Navidrome encryption key
  and the Cloud Nine page's sign-in header. **Back up `secrets.env`** and **never change `ND_PASSWORDENCRYPTIONKEY`**.
- `server/data/`: app databases, and the Cloud Nine page's settings (`data/portal`, `data/shared`: admin
  password for Downtify, the email password, the Sources add-on and its key; `data/sources`: the add-on's own files). Back it up with your music.
- `server/portal/portal.py`: the Cloud Nine page (front door, setup, admin, sign-in for both apps).
- Shared with the PC edition: `../scripts/music-accounts.py`, `../scripts/music-invite.py`,
  `../patches/deezer.py`, `../invite/`.
