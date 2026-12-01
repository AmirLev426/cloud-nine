#!/bin/sh
# Cloud Nine — server edition installer: Debian / Ubuntu / Raspberry Pi OS / OpenMediaVault,
# Synology, Unraid, TrueNAS SCALE, any Linux with Docker.   Run:  sh server/install.sh
# Asks for the music folder, starts everything, then you finish in the browser (admin password, public
# address, Deezer, email). Safe to re-run: never overwrites your settings or passwords, and updates older installs.
# Unattended: CN_MUSIC_DIR=… CN_ADMIN_PASS=… CN_HOSTNAME=… CN_TS_AUTHKEY=… CN_DEEZER_ARL=… CN_INSTALL_DOCKER=1 sh server/install.sh
set -eu
. "$(dirname "$0")/lib.sh"
host_tz() { cat /etc/timezone 2>/dev/null || readlink /etc/localtime 2>/dev/null | sed -n "s|.*zoneinfo/||p" | grep . || echo UTC; }
ask() {  # ask VAR "question" default  (an env var CN_… wins; no keyboard = default)
  eval "v=\${$1:-}"; if [ -z "$v" ]; then printf '%s [%s]: ' "$2" "$3"; read -r v || v=; fi
  eval "$1=\${v:-\$3}"
}
rand() { head -c 64 /dev/urandom | base64 | tr -dc A-Za-z0-9 | head -c "$1"; }

echo "==> Docker"
if [ -z "$DC" ]; then
  S=; [ "$(id -u)" -eq 0 ] || S=sudo
  if command -v apt-get >/dev/null 2>&1 || command -v dnf >/dev/null 2>&1 || command -v pacman >/dev/null 2>&1; then
    ok=${CN_INSTALL_DOCKER:-}; [ -n "$ok" ] || { printf 'Docker is missing. Install it now? [Y/n] '; read -r ok || ok=y; }
    case "$ok" in n|N) echo "Install Docker, then run this again."; exit 1 ;; esac
    if command -v pacman >/dev/null 2>&1; then $S pacman -Syu --needed --noconfirm docker docker-compose   # Arch: full upgrade, never partial
    else curl -fsSL https://get.docker.com | $S sh; fi                                                   # Debian/Ubuntu/Fedora: official script
    $S systemctl enable --now docker >/dev/null 2>&1 || true                                            # Fedora/Arch don't start it by themselves
    find_docker
  fi
  [ -n "$DC" ] || { echo "Docker with Compose is needed: install it from your NAS's app center (Synology: Container Manager), then run this again."; exit 1; }
fi
echo "using: $DC"

if [ ! -f .env ] || [ ! -f secrets.env ]; then
  echo "==> One question (the rest is in the browser)"
  def=$HOME/Music/CloudNine
  for d in /volume1/music /mnt/user/music; do [ -d "$d" ] && def=$d/CloudNine && break; done   # Synology, Unraid
  MUSIC_DIR=${CN_MUSIC_DIR:-}; ask MUSIC_DIR "Music folder" "$def"
  mkdir -p "$MUSIC_DIR"
  if [ "$(id -u)" -eq 0 ]; then                       # Unraid/TrueNAS shells are root: files belong to the share's owner
    PUID=$(stat -c %u "$MUSIC_DIR"); PGID=$(stat -c %g "$MUSIC_DIR")
    [ "$PUID" -ne 0 ] || { PUID=1000; PGID=1000; chown "$PUID:$PGID" "$MUSIC_DIR"; }
  else PUID=$(id -u); PGID=$(id -g); fi
  [ -f .env ] || printf 'MUSIC_DIR=%s\nPUID=%s\nPGID=%s\nTS_HOSTNAME=%s\nTZ=%s\n' \
      "$MUSIC_DIR" "$PUID" "$PGID" "${CN_HOSTNAME:-cloudnine}" "$(host_tz)" > .env
  if [ ! -f secrets.env ]; then
    ( umask 077
      printf '# Cloud Nine secrets — keep private. NEVER change ND_PASSWORDENCRYPTIONKEY (all passwords depend on it).\n' > secrets.env
      printf 'ND_PASSWORDENCRYPTIONKEY=%s\nTS_AUTHKEY=%s\n' "$(rand 40)" "${CN_TS_AUTHKEY:-}" >> secrets.env
      # unattended installs only; otherwise the browser setup asks for these
      [ -z "${CN_ADMIN_PASS:-}" ] || printf 'ADMIN_PASS=%s\n' "$CN_ADMIN_PASS" >> secrets.env
      [ -z "${CN_DEEZER_ARL:-}" ] || printf 'Deezer__Arl=%s\n' "$CN_DEEZER_ARL" >> secrets.env )
  fi
fi
# every install, new or older: the secret header the Cloud Nine page uses to sign people in to Navidrome
grep -q '^ND_REVERSEPROXYUSERHEADER=' secrets.env ||
  printf '# Cloud Nine page -> Navidrome sign-in header (random, keep private)\nND_REVERSEPROXYUSERHEADER=X-Cn-User-%s\n' "$(rand 24)" >> secrets.env
PUID=$(sed -n 's/^PUID=//p' .env); PGID=$(sed -n 's/^PGID=//p' .env)

echo "==> Folders"
mkdir -p data/navidrome data/downtify data/tailscale data/portal data/shared data/tsrun
[ -z "${CN_HOSTNAME:-}" ] || [ -s data/shared/ts-hostname ] || echo "$CN_HOSTNAME" > data/shared/ts-hostname
if [ "$(id -u)" -eq 0 ]; then chown -R "$PUID:$PGID" data/navidrome data/downtify data/portal data/shared; fi

echo "==> Downloading and starting the apps (first time: a few minutes)"
$DC pull -q --ignore-pull-failures 2>/dev/null || $DC pull -q   # octo-fiesta is built here, not downloaded
echo "==> Building Octo-Fiesta (first time: 5-15 min, more on a small NAS)"
$DC build -q octo-fiesta
$DC up -d --remove-orphans
i=0; until $DC exec -T navidrome wget -qO- http://127.0.0.1:4533/ping </dev/null >/dev/null 2>&1 &&
           $DC exec -T navidrome wget -qO- http://127.0.0.1:8000/api/server/info </dev/null >/dev/null 2>&1; do
  i=$((i+1)); [ $i -lt 90 ] || { echo "✗ The apps didn't start: see  ./cn logs navidrome  and  ./cn logs downtify"; exit 1; }; sleep 2
done

if grep -q '^ADMIN_PASS=.' secrets.env; then          # unattended, or an older install: the admin is already chosen
  echo "==> Admin accounts"
  $DC run --rm tools init
  $DC restart portal >/dev/null 2>&1 || true          # it sees the admin and skips the browser setup
fi

URL=$(public_url)
[ -z "$URL" ] || { printf 'window.CLOUD_NINE_URL = "%s";\n' "$URL" > ../invite/site/config.js; } 2>/dev/null || true   # for previews of the invitation page
IP=$(hostname -I 2>/dev/null | awk '{print $1}'); IP=${IP:-<this-machine>}
PORT=$(sed -n 's/^ND_PORT=//p' .env); PORT=${PORT:-4533}
DPORT=$(sed -n 's/^DT_PORT=//p' .env); DPORT=${DPORT:-8000}
i=0; while [ ! -s data/portal/settings.json ] && [ ! -s data/portal/setup-code ] && [ $i -lt 30 ]; do i=$((i+1)); sleep 1; done
CODE=$(cat data/portal/setup-code 2>/dev/null || true)

if [ -n "$CODE" ]; then cat <<EOF

================ ✦ Almost there ✦ ================
  On a computer or phone on your home network, open:
      http://$IP:$PORT/_cn/setup
  Setup code:  $CODE
  It asks for the admin password and signs you in to Tailscale (the public
  address); Deezer and email are optional. The rest is on the Cloud Nine page.
==================================================
EOF
else cat <<EOF

================ ✦ Cloud Nine is ready ✦ ================
  Cloud Nine page:  ${URL:-http://$IP:$PORT}   (sign in as admin → Admin)
  On your network:  http://$IP:$PORT   ·   Playlists: http://$IP:$DPORT
  Public address:   ${URL:-(not signed in to Tailscale yet: Cloud Nine page → Admin → Public address)}
  Welcome site:     ${URL:+$URL/welcome/}
  Terminal:         ./cn adduser <name> [email] | resetpw | deluser | status | logs [app] | deezer
==========================================================
EOF
fi
