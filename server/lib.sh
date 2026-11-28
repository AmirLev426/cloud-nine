# Shared by install.sh and cn (sourced). Finds the right docker / compose commands on any Linux or NAS.
cd "$(dirname "$0")"
SUDO=; docker info >/dev/null 2>&1 || SUDO=sudo          # Synology & co: docker needs sudo
if $SUDO docker compose version >/dev/null 2>&1; then DC="$SUDO docker compose"
elif command -v docker-compose >/dev/null 2>&1; then DC="$SUDO docker-compose"
else DC=; fi
public_url() {   # https://<name>.<tailnet>.ts.net once Tailscale is signed in, else empty
  $DC exec -T tailscale tailscale status --json --peers=false 2>/dev/null |
    grep -m1 -o '"DNSName": *"[^"]*' | sed 's/.*"//; s/\.$//; s|^|https://|' | grep '\.ts\.net$' || true
}
