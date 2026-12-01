#!/usr/bin/env bash
# Cloud Nine desktop edition installer for Arch / CachyOS (other systems: server/install.sh).   One command, as your normal user:   bash setup.sh
# It asks two things (music folder, admin password), then does everything else. Safe to re-run.
#
# Unattended:  CN_MUSIC_DIR=/path CN_ADMIN_PASS=xxxxxxxx CN_SKIP_TAILSCALE=1 bash setup.sh
#              (or CN_TS_AUTHKEY=tskey-auth-… instead of CN_SKIP_TAILSCALE to sign in to Tailscale with a key)
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DIR=$PWD; CONF=/etc/music-server
[ "$EUID" -ne 0 ] || { echo "Run it as your normal user (not root/sudo): it asks for sudo itself."; exit 1; }
HERE=$DIR/scripts; source scripts/common.sh       # public_url, site_config
ks() { secret-tool lookup service music-server key "$1" 2>/dev/null || true; }

echo "==> Questions (the rest runs by itself)"
if [ -f .env ]; then
  MUSIC_DIR=$(grep -oP '^MUSIC_DIR=\K.*' .env)
  echo "Music folder: $MUSIC_DIR (from .env)"
else
  def=$HOME/Music/CloudNine
  MUSIC_DIR=${CN_MUSIC_DIR:-}
  [ -n "$MUSIC_DIR" ] || read -rp "Music folder [$def]: " MUSIC_DIR || true    # no answer = default
  MUSIC_DIR=$(realpath -m "${MUSIC_DIR:-$def}")
fi
ADMIN_PASS=${CN_ADMIN_PASS:-}
if [ -z "$ADMIN_PASS" ] && command -v secret-tool >/dev/null; then ADMIN_PASS=$(ks navidrome-admin); fi
while [ ${#ADMIN_PASS} -lt 8 ]; do
  read -rp "Choose the admin password (both apps, 8+ characters): " ADMIN_PASS || { echo; echo "No password given (set CN_ADMIN_PASS for unattended installs)."; exit 1; }
done

echo "==> Packages"
# -Syu, not -S: on Arch, installing without a full upgrade = partial upgrade (breaks things)
sudo pacman -Syu --needed --noconfirm docker docker-compose tailscale hypridle libsecret gnome-keyring python curl
sudo systemctl enable --now docker.socket               # docker starts on demand, not at boot
if [ ! -d "/lib/modules/$(uname -r)" ]; then          # the update installed a new kernel: Docker needs it running
  echo; echo "✦ Your system was updated with a new kernel. Reboot, then run the same command again:  bash $DIR/setup.sh"; exit 0
fi

echo "==> Config"
mkdir -p data/navidrome "$MUSIC_DIR"
[ -f .env ] || printf "PUID=%s\nPGID=%s\nMUSIC_DIR=%s\nDOWNTIFY_RATE=10mbit\n" "$(id -u)" "$(id -g)" "$MUSIC_DIR" > .env
grep -q "^TZ=" .env || echo "TZ=$(timedatectl show -p Timezone --value 2>/dev/null || echo UTC)" >> .env
sudo install -d -o root -g root -m 755 "$CONF"
# Navidrome encrypts passwords with this key. NEVER regenerate it: every password would become unreadable.
sudo test -f "$CONF/navidrome.secret.env" || sudo sh -c "umask 077; printf 'ND_PASSWORDENCRYPTIONKEY=%s\n' \"\$(head -c 48 /dev/urandom | base64 | tr -dc A-Za-z0-9 | head -c 48)\" > $CONF/navidrome.secret.env"
sudo install -o root -g root -m 644 docker-compose.yml .env "$CONF/"     # the root 'music' command only trusts these copies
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

echo "==> Commands"
for c in music-adduser music-resetpw music-deluser music-deezer; do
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
sudo docker compose --project-directory "$DIR" -f "$CONF/docker-compose.yml" --env-file "$CONF/.env" pull -q --ignore-buildable
sudo docker compose --project-directory "$DIR" -f "$CONF/docker-compose.yml" --env-file "$CONF/.env" build -q   # Octo-Fiesta + its patch

echo "==> Starting Cloud Nine"
music on
for _ in $(seq 60); do
  curl -sf -o /dev/null http://127.0.0.1:4533/ping && curl -sf -o /dev/null http://127.0.0.1:8000/api/server/info && break
  sleep 1
done

echo "==> Admin accounts"
ND_PASS="$ADMIN_PASS" python3 -I -B scripts/music-accounts.py init >/dev/null
if printf '%s' "$ADMIN_PASS" | secret-tool store --label="music-server: Navidrome admin (admin)" service music-server key navidrome-admin 2>/dev/null &&
   printf '%s' "$ADMIN_PASS" | secret-tool store --label="music-server: Downtify admin (admin)" service music-server key downtify-admin 2>/dev/null; then
  echo "🔐 Admin password saved in your keyring"
else
  echo "(no keyring running: music-adduser will ask for the admin password once)"
fi

URL=
if [ -z "${CN_SKIP_TAILSCALE:-}" ]; then
  echo "==> Public address (Tailscale Funnel)"
  sudo systemctl enable --now tailscaled
  if ! tailscale status >/dev/null 2>&1; then
    if [ -n "${CN_TS_AUTHKEY:-}" ]; then sudo tailscale up --operator="$USER" --auth-key="$CN_TS_AUTHKEY"
    else echo "Sign in to Tailscale with the link below:"; sudo tailscale up --operator="$USER"; fi
  fi
  sudo tailscale funnel --bg 4533 >/dev/null
  sudo tailscale funnel --bg --set-path=/rest http://127.0.0.1:4534/rest >/dev/null   # music apps go through Octo-Fiesta
  sudo tailscale funnel --bg --https=8443 8000 >/dev/null
  sudo tailscale funnel --bg --set-path=/welcome "$DIR/invite/site" >/dev/null
  URL=$(public_url); site_config "$URL" "$DIR"
fi

cat <<EOF

================ ✦ Cloud Nine is ready ✦ ================
  Music app (Navidrome):   http://localhost:4533      login: admin
  Downloads (Downtify):    http://localhost:8000      login: admin
  Public address:          ${URL:-(skipped: run  bash setup.sh  again without CN_SKIP_TAILSCALE)}
  Welcome site:            ${URL:+$URL/welcome/}
  Invite someone:          music-adduser <name>   (asks for their email)
  Turn on / off:           music on   |   music off
==========================================================
EOF
