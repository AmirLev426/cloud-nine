#!/bin/sh
# Octo-Fiesta for Cloud Nine. The Deezer ARL can be set from the Cloud Nine page (data/shared/deezer.arl,
# owner-only); when it changes, this stops Octo-Fiesta and exits with code 1, so Docker starts it again
# with the new one (server: restart unless-stopped; desktop: restart on-failure, so `music off` still stops it).
# An ARL in secrets.env (Deezer__Arl, older installs) is used when that file doesn't exist.
f=${CN_SHARED:-/shared}/deezer.arl
[ -s "$f" ] && Deezer__Arl=$(cat "$f") && export Deezer__Arl
last=$(stat -c %Y "$f" 2>/dev/null)
${CN_OCTO_CMD:-dotnet octo-fiesta.dll} & pid=$!
trap 'kill "$pid" 2>/dev/null; wait "$pid"; exit 0' TERM INT
while kill -0 "$pid" 2>/dev/null; do
  sleep 5
  [ "$(stat -c %Y "$f" 2>/dev/null)" = "$last" ] || { kill "$pid"; wait "$pid"; exit 1; }
done
wait "$pid"
