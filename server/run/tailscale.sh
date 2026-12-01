#!/bin/sh
# Tailscale for Cloud Nine. The name of the public address can be changed from the Cloud Nine page:
# it writes data/shared/ts-hostname, and this applies it (then restarts, so the HTTPS routes follow).
f=/shared/ts-hostname
[ -s "$f" ] && TS_HOSTNAME=$(cat "$f") && export TS_HOSTNAME
last=$(cat "$f" 2>/dev/null)
/usr/local/bin/containerboot & pid=$!
trap 'kill "$pid" 2>/dev/null; wait "$pid"; exit 0' TERM INT
while kill -0 "$pid" 2>/dev/null; do
  sleep 3
  cur=$(cat "$f" 2>/dev/null)
  if [ -n "$cur" ] && [ "$cur" != "$last" ]; then
    tailscale set --hostname="$cur" && { kill "$pid"; wait "$pid"; exit 0; }   # Docker starts it again
    last=$cur
  fi
done
wait "$pid"
