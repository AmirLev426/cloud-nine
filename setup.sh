#!/usr/bin/env bash
# Cloud Nine — (re)install on CachyOS / Arch.   Run:  bash ~/Music/music-server/setup.sh
# Safe to re-run: it never overwrites .env or the Navidrome password key.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DIR=$PWD; CONF=/etc/music-server

echo "==> Packages (Docker, Tailscale, idle detection, keyring tool)"
# -Syu, not -S: on Arch, installing without a full upgrade = partial upgrade (breaks things)
sudo pacman -Syu --needed --noconfirm docker docker-compose tailscale hypridle libsecret
sudo systemctl enable --now docker.socket tailscaled      # docker starts on demand, not at boot

echo "==> Config"
mkdir -p data/navidrome
[ -f .env ] || printf "PUID=%s\nPGID=%s\nMUSIC_DIR=/mnt/music/MusicServer/Library\nDOWNTIFY_RATE=10mbit\n" "$(id -u)" "$(id -g)" > .env
sudo install -d -o root -g root -m 755 "$CONF"
# Navidrome encrypts passwords with this key. NEVER regenerate it: every password would become unreadable.
sudo test -f "$CONF/navidrome.secret.env" || sudo sh -c "umask 077; printf 'ND_PASSWORDENCRYPTIONKEY=%s\n' \"\$(head -c 48 /dev/urandom | base64 | tr -dc A-Za-z0-9 | head -c 48)\" > $CONF/navidrome.secret.env"
sudo install -o root -g root -m 644 docker-compose.yml .env "$CONF/"     # the root 'music' command only trusts these copies
sudo install -o root -g root -m 755 scripts/music /usr/local/bin/music

echo "==> Your commands and idle sync"
mkdir -p ~/.local/bin ~/.local/share/applications ~/.config/systemd/user
install -m 755 scripts/feishin-music ~/.local/bin/feishin-music
ln -sf "$DIR/scripts/music-adduser" ~/.local/bin/music-adduser
ln -sf "$DIR/scripts/music-resetpw" ~/.local/bin/music-resetpw
ln -sf "$DIR/scripts/music-deluser" ~/.local/bin/music-deluser
printf '[Unit]\nDescription=Sync playlists while the PC is idle\nAfter=graphical-session.target\nPartOf=graphical-session.target\n[Service]\nExecStart=/usr/bin/hypridle -c %s/scripts/music-idle.conf\nRestart=on-failure\n[Install]\nWantedBy=graphical-session.target\n' "$DIR" > ~/.config/systemd/user/music-idle.service
systemctl --user daemon-reload && systemctl --user enable --now music-idle.service || true

echo "==> Downloading the app images"
sudo docker compose --project-directory "$DIR" -f "$CONF/docker-compose.yml" --env-file "$CONF/.env" pull

echo "==> Starting Cloud Nine"
sudo /usr/local/bin/music on || echo "⚠ Not started: mount the SATA drive (/mnt/music) first, then run: music on"

echo "==> Tailscale (public address)"
tailscale status >/dev/null 2>&1 || sudo tailscale up --operator="$USER" || true
URL=$(tailscale funnel status 2>/dev/null | grep -oE 'https://[^ :]+\.ts\.net' | head -1 || true)

cat <<EOF

================ DONE ================
Still to do by hand (needs your choices / passwords):
  1. Let 'music' run without a password:
       echo "$USER ALL=(root) NOPASSWD: /usr/local/bin/music" | sudo tee /etc/sudoers.d/music-server && sudo chmod 440 /etc/sudoers.d/music-server
  2. First run only: open http://localhost:4533 (create the Navidrome admin) and http://localhost:8000
     (Downtify: admin / downtify → change it in Settings > General > Account).
  3. Publish it (if not done yet):
       tailscale funnel --bg 4533 && tailscale funnel --bg --https=8443 8000 && tailscale funnel --bg --set-path=/welcome $DIR/invite/site
Address for Substreamer: ${URL:-https://<name>.<tailnet>.ts.net (after step 3)}
======================================
EOF
