#!/bin/sh
# One-time move of an older desktop install (repo-root docker-compose.yml) onto the server setup
# (server/compose.yaml + server/desktop.yaml). Run as root by setup.sh; safe to re-run (each step is
# skipped once done). Nothing is deleted: the old Downtify volume and /etc/music-server/*.secret.env stay
# as a backup. Usage: desktop-migrate.sh <repo dir> <uid> <gid>
set -eu
DIR=$1; PUID=$2; PGID=$3
CONF=${CN_CONF:-/etc/music-server}
NEW=$DIR/server
D=${CN_DOCKER:-docker}
say() { echo "  $*"; }
mkdir -p "$NEW/data/navidrome" "$NEW/data/downtify" "$NEW/data/portal" "$NEW/data/shared"

# 1. old containers: stop and remove (their data stays in place), remembering Downtify's volume
OLDVOL=$($D inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' downtify 2>/dev/null || true)
for c in downtify navidrome octo-fiesta; do
  if $D inspect "$c" >/dev/null 2>&1; then $D rm -f "$c" >/dev/null && say "old $c container removed (its data is kept)"; fi
done
[ -n "$OLDVOL" ] || OLDVOL=$($D volume ls -q 2>/dev/null | grep -m1 '_downtify_data$' || true)

# 2. Navidrome: same database, same password key (without the key every password would be lost)
if [ -f "$DIR/data/navidrome/navidrome.db" ] && [ ! -f "$NEW/data/navidrome/navidrome.db" ]; then
  rmdir "$NEW/data/navidrome" 2>/dev/null || true
  mv "$DIR/data/navidrome" "$NEW/data/navidrome" && say "Navidrome library database moved to server/data/navidrome"
fi
if [ ! -f "$NEW/secrets.env" ]; then
  KEY=$(sed -n 's/^ND_PASSWORDENCRYPTIONKEY=//p' "$CONF/navidrome.secret.env" 2>/dev/null || true)
  [ -n "$KEY" ] || KEY=$(head -c 64 /dev/urandom | base64 | tr -dc A-Za-z0-9 | head -c 40)
  ( umask 077
    printf '# Cloud Nine secrets — keep private. NEVER change ND_PASSWORDENCRYPTIONKEY (all passwords depend on it).\n' > "$NEW/secrets.env"
    printf 'ND_PASSWORDENCRYPTIONKEY=%s\nTS_AUTHKEY=\n' "$KEY" >> "$NEW/secrets.env" )
  [ -f "$CONF/navidrome.secret.env" ] && say "Navidrome password key carried over"
fi
grep -q '^ND_REVERSEPROXYUSERHEADER=' "$NEW/secrets.env" ||
  printf '# Cloud Nine page -> Navidrome sign-in header (random, keep private)\nND_REVERSEPROXYUSERHEADER=X-Cn-User-%s\n' \
    "$(head -c 64 /dev/urandom | base64 | tr -dc A-Za-z0-9 | head -c 24)" >> "$NEW/secrets.env"
chown "$PUID:$PGID" "$NEW/secrets.env"; chmod 600 "$NEW/secrets.env"

# 3. Downtify: copy its data (accounts, monitored playlists, history) out of the old Docker volume
if [ -n "$OLDVOL" ] && [ -z "$(ls -A "$NEW/data/downtify" 2>/dev/null)" ]; then
  $D run --rm -v "$OLDVOL:/from:ro" -v "$NEW/data/downtify:/to" --entrypoint sh python:3.13-alpine -c 'cp -a /from/. /to/' &&
    say "Downtify data copied from volume $OLDVOL (the volume stays as a backup)"
fi

# 4. Deezer ARL
ARL=$(sed -n 's/^Deezer__Arl=//p' "$CONF/octo-fiesta.secret.env" 2>/dev/null || true)
if [ -n "$ARL" ] && [ ! -s "$NEW/data/shared/sources.key" ]; then
  ( umask 077; printf '%s\n' "$ARL" > "$NEW/data/shared/sources.key" ) && say "Deezer ARL kept for the Sources add-on (Settings → Music → Sources)"
fi

chown -R "$PUID:$PGID" "$NEW/data/navidrome" "$NEW/data/downtify" "$NEW/data/portal" "$NEW/data/shared"
