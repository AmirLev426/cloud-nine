#!/bin/sh
# Tailscale for Cloud Nine.
# - First sign-in from the Cloud Nine page: Tailscale's own start-up (containerboot) gives up after 60 s
#   and makes a new sign-in link, which would break a link the admin is still using. So until this machine
#   is signed in (no profile saved yet, and no TS_AUTHKEY), wait for the sign-in here without a time limit.
# - The name of the public address can be changed from the Cloud Nine page: it writes
#   data/shared/ts-hostname, and this applies it (then restarts, so the HTTPS routes follow).
f=${CN_SHARED:-/shared}/ts-hostname
[ -s "$f" ] && TS_HOSTNAME=$(cat "$f") && export TS_HOSTNAME
signed_in() { grep -q '"_profiles"' "$TS_STATE_DIR/tailscaled.state" 2>/dev/null; }

if [ -z "${TS_AUTHKEY:-}" ] && ! signed_in; then
  tailscaled --socket="$TS_SOCKET" --statedir="$TS_STATE_DIR" --tun=userspace-networking & d=$!
  trap 'kill "$d" 2>/dev/null; wait "$d"; exit 0' TERM INT
  i=0; until [ -S "$TS_SOCKET" ] || [ $i -ge 100 ]; do sleep 0.2; i=$((i+1)); done
  ( last=$(cat "$f" 2>/dev/null)                    # renames made while waiting
    while kill -0 "$d" 2>/dev/null; do
      sleep 3; cur=$(cat "$f" 2>/dev/null)
      [ -n "$cur" ] && [ "$cur" != "$last" ] && tailscale --socket="$TS_SOCKET" set --hostname="$cur" && last=$cur
    done ) &
  tailscale --socket="$TS_SOCKET" up --hostname="${TS_HOSTNAME:-cloudnine}" --timeout=0 || true   # prints the link, waits for sign-in
  kill "$d" 2>/dev/null; wait "$d"
  [ -s "$f" ] && TS_HOSTNAME=$(cat "$f") && export TS_HOSTNAME
fi

last=$(cat "$f" 2>/dev/null)
${CN_CONTAINERBOOT:-/usr/local/bin/containerboot} & pid=$!
trap 'kill "$pid" 2>/dev/null; wait "$pid"; exit 0' TERM INT
while kill -0 "$pid" 2>/dev/null; do
  sleep 3
  cur=$(cat "$f" 2>/dev/null)
  if [ -n "$cur" ] && [ "$cur" != "$last" ]; then
    tailscale --socket="$TS_SOCKET" set --hostname="$cur" && { kill "$pid"; wait "$pid"; exit 0; }   # Docker starts it again
    last=$cur
  fi
done
wait "$pid"
