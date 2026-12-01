#!/bin/sh
# Cloud Nine — server edition installer: Debian / Ubuntu / Raspberry Pi OS / OpenMediaVault,
# Synology, Unraid, TrueNAS SCALE, any Linux with Docker.   Run:  sh server/install.sh
# Asks 5 things, then runs by itself. Safe to re-run (never overwrites your settings or passwords).
# Unattended: CN_MUSIC_DIR=… CN_ADMIN_PASS=… CN_HOSTNAME=… CN_TS_AUTHKEY=… CN_DEEZER_ARL=… CN_INSTALL_DOCKER=1 sh server/install.sh
set -eu
. "$(dirname "$0")/lib.sh"
host_tz() { cat /etc/timezone 2>/dev/null || readlink /etc/localtime 2>/dev/null | sed -n "s|.*zoneinfo/||p" | grep . || echo UTC; }
ask() {  # ask VAR "question" default  (an env var CN_… wins; no keyboard = default)
  eval "v=\${$1:-}"; if [ -z "$v" ]; then printf '%s [%s]: ' "$2" "$3"; read -r v || v=; fi
  eval "$1=\${v:-\$3}"
}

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
  echo "==> Questions (the rest runs by itself)"
  def=$HOME/Music/CloudNine
  for d in /volume1/music /mnt/user/music; do [ -d "$d" ] && def=$d/CloudNine && break; done   # Synology, Unraid
  MUSIC_DIR=${CN_MUSIC_DIR:-}; ask MUSIC_DIR "Music folder" "$def"
  ADMIN_PASS=${CN_ADMIN_PASS:-}
  while [ ${#ADMIN_PASS} -lt 8 ]; do
    printf 'Choose the admin password (both apps, 8+ characters): '; read -r ADMIN_PASS || { echo; echo "Set CN_ADMIN_PASS for unattended installs."; exit 1; }
  done
  TS_HOSTNAME=${CN_HOSTNAME:-}; ask TS_HOSTNAME "Name of the public address (must not be used by another of your devices)" "cloudnine-nas"
  TS_AUTHKEY=${CN_TS_AUTHKEY:-}
  [ -n "${CN_TS_AUTHKEY+x}" ] || { printf 'Tailscale auth key (Enter = sign in with a link instead): '; read -r TS_AUTHKEY || TS_AUTHKEY=; }
  DEEZER_ARL=${CN_DEEZER_ARL:-}
  [ -n "${CN_DEEZER_ARL+x}" ] || { printf 'Deezer ARL for Deezer results in search (hidden; Enter = skip, add it later with ./cn deezer): '
    stty -echo 2>/dev/null || true; read -r DEEZER_ARL || DEEZER_ARL=; stty echo 2>/dev/null || true; echo; }

  mkdir -p "$MUSIC_DIR"
  if [ "$(id -u)" -eq 0 ]; then                       # Unraid/TrueNAS shells are root: files belong to the share's owner
    PUID=$(stat -c %u "$MUSIC_DIR"); PGID=$(stat -c %g "$MUSIC_DIR")
    [ "$PUID" -ne 0 ] || { PUID=1000; PGID=1000; chown "$PUID:$PGID" "$MUSIC_DIR"; }
  else PUID=$(id -u); PGID=$(id -g); fi
  [ -f .env ] || printf 'MUSIC_DIR=%s\nPUID=%s\nPGID=%s\nTS_HOSTNAME=%s\nTZ=%s\n' \
      "$MUSIC_DIR" "$PUID" "$PGID" "$TS_HOSTNAME" "$(host_tz)" > .env
  if [ ! -f secrets.env ]; then
    ( umask 077
      KEY=$(head -c 48 /dev/urandom | base64 | tr -dc A-Za-z0-9 | head -c 40)
      printf '# Cloud Nine secrets — keep private. NEVER change ND_PASSWORDENCRYPTIONKEY (all passwords depend on it).\n' > secrets.env
      printf 'ND_PASSWORDENCRYPTIONKEY=%s\nADMIN_PASS=%s\nTS_AUTHKEY=%s\n' "$KEY" "$ADMIN_PASS" "$TS_AUTHKEY" >> secrets.env
      printf '# Optional: Deezer ARL of a throwaway free Deezer account (Deezer results in search). Change it with ./cn deezer\nDeezer__Arl=%s\n' "$DEEZER_ARL" >> secrets.env
      printf '# Optional, to email invitations: a Gmail address + its App Password (myaccount.google.com/apppasswords)\nGMAIL_USER=\nGMAIL_APP_PASSWORD=\n' >> secrets.env )
  fi
fi
PUID=$(sed -n 's/^PUID=//p' .env); PGID=$(sed -n 's/^PGID=//p' .env)

echo "==> Folders"
mkdir -p data/navidrome data/downtify data/tailscale
if [ "$(id -u)" -eq 0 ]; then chown -R "$PUID:$PGID" data/navidrome data/downtify; fi

echo "==> Downloading and starting the apps (first time: a few minutes)"
$DC pull -q --ignore-pull-failures 2>/dev/null || $DC pull -q   # octo-fiesta is built here, not downloaded
echo "==> Building Octo-Fiesta (first time: 5-15 min, more on a small NAS)"
$DC build -q octo-fiesta
$DC up -d
i=0; until $DC exec -T navidrome wget -qO- http://127.0.0.1:4533/ping </dev/null >/dev/null 2>&1 &&
           $DC exec -T navidrome wget -qO- http://127.0.0.1:8000/api/server/info </dev/null >/dev/null 2>&1; do
  i=$((i+1)); [ $i -lt 90 ] || { echo "✗ The apps didn't start: see  ./cn logs navidrome  and  ./cn logs downtify"; exit 1; }; sleep 2
done

echo "==> Admin accounts"
$DC run --rm tools init

echo "==> Public address (Tailscale)"
URL=$(public_url); i=0; shown=
while [ -z "$URL" ] && [ -z "${CN_SKIP_TAILSCALE:-}" ] && [ $i -lt 100 ]; do
  L=$($DC logs tailscale 2>&1 | grep -o 'https://login.tailscale.com/a/[A-Za-z0-9]*' | tail -1 || true)
  if [ -n "$L" ] && [ "$L" != "$shown" ]; then echo "Open this link to sign in to Tailscale (waiting up to 5 min):  $L"; shown=$L; fi
  i=$((i+1)); sleep 3; URL=$(public_url)
done

[ -z "$URL" ] || { printf 'window.CLOUD_NINE_URL = "%s";\n' "$URL" > ../invite/site/config.js; } 2>/dev/null || true   # for previews of the invitation page

cat <<EOF

================ ✦ Cloud Nine is ready ✦ ================
  Public address:   ${URL:-(not signed in to Tailscale yet: run  sh install.sh  again)}
  Welcome site:     ${URL:+$URL/welcome/}
  On your network:  http://<this-machine>:4533 (music)   :8000 (downloads)   login: admin
  Invite someone:   ./cn adduser <name> [email]
  Other commands:   ./cn resetpw <name>  |  ./cn deluser <name>  |  ./cn status  |  ./cn deezer (Deezer ARL)
  Funnel must be allowed once in your Tailscale admin console (Access controls → "funnel").
==========================================================
EOF
