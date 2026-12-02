#!/usr/bin/env bash
# Cloud Nine desktop edition installer for Arch / CachyOS (other systems: server/install.sh).   One command, as your normal user:   bash setup.sh
# The same apps and Cloud Nine page as the server edition (server/compose.yaml + server/desktop.yaml), started
# on demand with `music on` / `music off`, and published through this PC's own Tailscale.
# It asks for the music folder, then does everything else; the admin password is chosen in the browser.
# Safe to re-run. An older desktop install is moved over automatically (same library, passwords and address).
#
# Unattended:  CN_MUSIC_DIR=/path CN_ADMIN_PASS=xxxxxxxx CN_SKIP_TAILSCALE=1 bash setup.sh
#              (or CN_TS_AUTHKEY=tskey-auth-… instead of CN_SKIP_TAILSCALE to sign in to Tailscale with a key)
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DIR=$PWD; CONF=/etc/music-server; SRV=$DIR/server
[ "$EUID" -ne 0 ] || { echo "Run it as your normal user (not root/sudo): it asks for sudo itself."; exit 1; }
HERE=$DIR/scripts; source scripts/common.sh       # public_url, site_config
ks() { secret-tool lookup service music-server key "$1" 2>/dev/null || true; }

echo "==> Music folder"
if [ -f "$SRV/.env" ]; then MUSIC_DIR=$(grep -oP '^MUSIC_DIR=\K.*' "$SRV/.env")
elif [ -f .env ]; then MUSIC_DIR=$(grep -oP '^MUSIC_DIR=\K.*' .env)          # older desktop install
else
  def=$HOME/Music/CloudNine
  MUSIC_DIR=${CN_MUSIC_DIR:-}
  [ -n "$MUSIC_DIR" ] || read -rp "Music folder [$def]: " MUSIC_DIR || true    # no answer = default
  MUSIC_DIR=$(realpath -m "${MUSIC_DIR:-$def}")
fi
echo "$MUSIC_DIR"

echo "==> Packages"
# -Syu, not -S: on Arch, installing without a full upgrade = partial upgrade (breaks things)
sudo pacman -Syu --needed --noconfirm docker docker-compose tailscale hypridle libsecret gnome-keyring python curl
sudo systemctl enable --now docker.socket               # docker starts on demand, not at boot
if [ ! -d "/lib/modules/$(uname -r)" ]; then          # the update installed a new kernel: Docker needs it running
  echo; echo "✦ Your system was updated with a new kernel. Reboot, then run the same command again:  bash $DIR/setup.sh"; exit 0
fi

echo "==> Settings"
mkdir -p "$MUSIC_DIR"
if [ ! -f "$SRV/.env" ]; then
  RATE=$(grep -oP '^DOWNTIFY_RATE=\K.*' .env 2>/dev/null || echo 10mbit)
  printf 'MUSIC_DIR=%s\nPUID=%s\nPGID=%s\nTZ=%s\nDOWNTIFY_RATE=%s\n' "$MUSIC_DIR" "$(id -u)" "$(id -g)" \
    "$(timedatectl show -p Timezone --value 2>/dev/null || echo UTC)" "$RATE" > "$SRV/.env"
fi
echo "==> Moving an older install over (if any)"
sudo sh scripts/desktop-migrate.sh "$DIR" "$(id -u)" "$(id -g)"
[ -z "${CN_ADMIN_PASS:-}" ] || grep -q '^ADMIN_PASS=' "$SRV/secrets.env" || printf 'ADMIN_PASS=%s\n' "$CN_ADMIN_PASS" >> "$SRV/secrets.env"
# the admin password and Gmail from the keyring (older installs): the Cloud Nine page uses them, no setup needed
ADMIN_PASS=${CN_ADMIN_PASS:-$(ks downtify-admin)}
GMAIL_USER=$(grep -oP '^GMAIL_USER=\K.*' ~/.config/music-server/smtp.conf 2>/dev/null || true)
ADMIN_PASS="$ADMIN_PASS" GMAIL_USER="$GMAIL_USER" GMAIL_PW="$(ks gmail-app-password)" python3 -I - "$SRV/data/portal" <<'EOF'
import json, os, sys
d = sys.argv[1]; os.umask(0o077)
def merge(name, new):
    p = os.path.join(d, name)
    try: cur = json.load(open(p))
    except (OSError, ValueError): cur = {}
    add = {k: v for k, v in new.items() if v and not cur.get(k)}
    if add:
        cur.update(add); json.dump(cur, open(p, "w"), indent=1)
merge("secrets.json", {"admin_pass": os.environ["ADMIN_PASS"], "gmail_app_password": os.environ["GMAIL_PW"]})
merge("settings.json", {"gmail_user": os.environ["GMAIL_USER"]})
EOF

echo "==> The music command"
sudo install -d -o root -g root -m 755 "$CONF"
# the root 'music' command only trusts these root-owned copies
sudo install -o root -g root -m 644 server/compose.yaml server/desktop.yaml "$CONF/"
sudo install -o root -g root -m 644 server/.env "$CONF/.env"
sudo rm -f "$CONF/docker-compose.yml"                  # older install
printf 'DIR=%s\n' "$DIR" | sudo tee "$CONF/paths" >/dev/null
sudo install -o root -g root -m 755 scripts/music /usr/local/bin/music
# music folder on its own drive: at shutdown, stop the containers before that drive is unmounted
mnt=$(findmnt -n -o TARGET --target "$MUSIC_DIR" 2>/dev/null || true)
if [ -n "$mnt" ] && [ "$mnt" != / ]; then
  sudo mkdir -p /etc/systemd/system/docker.service.d
  printf '[Unit]\nAfter=%s\n' "$(systemd-escape -p --suffix=mount "$mnt")" | sudo tee /etc/systemd/system/docker.service.d/music-drive.conf >/dev/null
  sudo systemctl daemon-reload
fi
# let 'music' run without a password (only that one command)
t=$(mktemp); echo "$USER ALL=(root) NOPASSWD: /usr/local/bin/music" > "$t"
sudo visudo -cqf "$t" && sudo install -o root -g root -m 440 "$t" /etc/sudoers.d/music-server; rm -f "$t"
sudo sh "$DIR/scripts/install-schedule.sh" desktop "$DIR" || echo "  (on-hours timer not installed: Settings → Schedule will say so)"
sudo rm -f /usr/local/bin/music-deezer               # older installs (Deezer is now an optional add-on)
for c in music-adduser music-resetpw music-deluser; do
  sudo ln -sf "$DIR/scripts/$c" "/usr/local/bin/$c"
  if [ -L ~/.local/bin/$c ]; then rm -f ~/.local/bin/$c; fi     # older installs put them here
done
if command -v Hyprland >/dev/null; then              # idle sync + Feishin launcher: Hyprland desktops only
  mkdir -p ~/.local/bin ~/.config/systemd/user
  install -m 755 scripts/feishin-music ~/.local/bin/feishin-music
  printf '[Unit]\nDescription=Sync playlists while the PC is idle\nAfter=graphical-session.target\nPartOf=graphical-session.target\n[Service]\nExecStart=/usr/bin/hypridle -c %s/scripts/music-idle.conf\nRestart=on-failure\n[Install]\nWantedBy=graphical-session.target\n' "$DIR" > ~/.config/systemd/user/music-idle.service
  systemctl --user daemon-reload && systemctl --user enable --now music-idle.service || true
fi

echo "==> Downloading the apps (first time: a few minutes)"
dc() { sudo docker compose --project-directory "$SRV" -f "$CONF/compose.yaml" -f "$CONF/desktop.yaml" --env-file "$CONF/.env" "$@"; }
dc pull -q

echo "==> Starting Cloud Nine"
music on
for _ in $(seq 60); do
  curl -sf -o /dev/null http://127.0.0.1:4533/ping && curl -sf -o /dev/null http://127.0.0.1:8001/api/server/info && break
  sleep 1
done
if [ -n "$ADMIN_PASS" ]; then                     # admin already chosen: one password for both apps, Downtify linked
  CN_DT_URL=http://127.0.0.1:8001 ND_PASS="$ADMIN_PASS" ND_LINK_URL=http://127.0.0.1:4533 python3 -I -B scripts/music-accounts.py init >/dev/null
  printf '%s' "$ADMIN_PASS" | secret-tool store --label="music-server: Navidrome admin (admin)" service music-server key navidrome-admin 2>/dev/null || true
  printf '%s' "$ADMIN_PASS" | secret-tool store --label="music-server: Downtify admin (admin)" service music-server key downtify-admin 2>/dev/null || true
fi

URL=
if [ -z "${CN_SKIP_TAILSCALE:-}" ]; then
  echo "==> Public address (Tailscale Funnel on this PC)"
  sudo systemctl enable --now tailscaled
  if ! tailscale status >/dev/null 2>&1; then
    if [ -n "${CN_TS_AUTHKEY:-}" ]; then sudo tailscale up --operator="$USER" --auth-key="$CN_TS_AUTHKEY"
    else echo "Sign in to Tailscale with the link below:"; sudo tailscale up --operator="$USER"; fi
  fi
  sudo tailscale funnel reset >/dev/null 2>&1 || true                    # older installs had /rest and /welcome routes
  sudo tailscale funnel --bg 4533 >/dev/null                             # everything goes through the Cloud Nine page
  sudo tailscale funnel --bg --https=8443 8000 >/dev/null                # Playlists, signed in by the page
  URL=$(public_url); site_config "$URL" "$DIR"
fi

CODE=$(cat "$SRV/data/portal/setup-code" 2>/dev/null || true)
if [ -n "$CODE" ]; then
  xdg-open "http://localhost:4533/_cn/setup?code=$CODE" >/dev/null 2>&1 || true
  NEXT="Finish in the browser: http://localhost:4533/_cn/setup  (setup code: $CODE)"
else
  NEXT="Cloud Nine page:  ${URL:-http://localhost:4533}  (sign in as admin → Admin)"
fi
cat <<EOF

================ ✦ Cloud Nine is ready ✦ ================
  $NEXT
  Public address:   ${URL:-(skipped: run  bash setup.sh  again without CN_SKIP_TAILSCALE)}
  Welcome site:     ${URL:+$URL/welcome/}
  Invite someone:   Cloud Nine page → Admin, or  music-adduser <name>
  Turn on / off:    music on   |   music off
==========================================================
EOF
