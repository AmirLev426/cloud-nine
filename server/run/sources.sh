#!/bin/sh
# Cloud Nine's sources slot: runs an optional add-on (Settings → Music → Sources) and nothing else.
# The Cloud Nine page downloads the add-on, checks it against the pinned SHA-256 and unpacks it into
# data/shared/sources/<version>/, then writes that folder's name to data/shared/sources/current.
# This waits until there is one, runs its `run` with only these variables (never Cloud Nine's secrets), and
# starts again whenever the add-on or its key (data/shared/sources.key) changes, or stops when it's turned off.
sh_=${CN_SHARED:-/shared}; d=$sh_/sources; key=$sh_/sources.key
state() { printf '%s %s' "$(cat "$d/current" 2>/dev/null)" "$(stat -c %Y "$key" 2>/dev/null)"; }
pid=
trap '[ -n "$pid" ] && kill "$pid" 2>/dev/null; exit 0' TERM INT
while :; do
  now=$(state); v=$(cat "$d/current" 2>/dev/null)
  case "$v" in ''|*/*|.*) v= ;; esac
  if [ -n "$v" ] && [ -x "$d/$v/run" ]; then
    k=$(cat "$key" 2>/dev/null)
    env -i PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin TZ="${TZ:-UTC}" \
      CN_LISTEN=127.0.0.1:4534 CN_NAVIDROME=http://127.0.0.1:4533 CN_MUSIC="${CN_MUSIC:-/music}" \
      CN_STATE="${CN_STATE:-/state}" SOURCE_KEY="$k" "$d/$v/run" & pid=$!
    k=
    while kill -0 "$pid" 2>/dev/null && [ "$(state)" = "$now" ]; do sleep 5; done
    kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; pid=
    [ "$(state)" = "$now" ] && sleep 10          # it stopped by itself: wait a little before starting it again
  else
    while [ "$(state)" = "$now" ]; do sleep 10; done
  fi
done
