# Shared by music-adduser and music-resetpw (sourced, not run). Expects HERE to be set.

EMAIL_RE='^[^[:space:]@"<>,;]+@[^[:space:]@"<>,;]+\.[A-Za-z]{2,}$'
USER_RE='^[A-Za-z0-9._-]{2,32}$'

gen_pass() {   # 16 random letters/digits (the invitation page accepts exactly [A-Za-z0-9]{12,64})
  python3 -I -B -c 'import secrets,string; a=string.ascii_letters+string.digits; print("".join(secrets.choice(a) for _ in range(16)))'
}

public_url() {   # https://<machine>.<tailnet>.ts.net, learned from Tailscale (empty if not signed in)
  tailscale status --json --peers=false 2>/dev/null | python3 -I -c 'import json,sys
n=json.load(sys.stdin).get("Self",{}).get("DNSName","").rstrip(".")
print("https://"+n if n.endswith(".ts.net") else "")' 2>/dev/null || true
}
site_config() {   # site_config URL DIR: tell the invitation page its address (for previews outside Tailscale)
  if [ -n "$1" ]; then printf 'window.CLOUD_NINE_URL = "%s";\n' "$1" > "$2/invite/site/config.js"; fi
}

start_server() {   # start both apps and wait until they really answer (a cold start takes ~5-8 s)
  music on >/dev/null
  for _ in $(seq 30); do
    curl -sf -o /dev/null http://127.0.0.1:4533/ping && curl -sf -o /dev/null http://127.0.0.1:8001/api/server/info && return 0
    sleep 1
  done
  echo "✗ The server didn't answer within 30 s (is the music drive mounted? try: music on) — nothing changed"; exit 1
}

ks() { secret-tool lookup service music-server key "$1" 2>/dev/null || true; }   # "not found" is not an error

admin_creds() {   # sets NA NP DA DP SAVE; admin passwords come from the keyring after the first successful run
  NA=$(python3 -I -B -c "import sqlite3,sys;c=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True);print(c.execute('select user_name from user where is_admin=1 order by created_at limit 1').fetchone()[0])" "$HERE/../server/data/navidrome/navidrome.db" 2>/dev/null || true)
  [ -n "$NA" ] || read -rp "Navidrome admin username: " NA
  DA=${DOWNTIFY_ADMIN:-admin}
  NP=$(ks navidrome-admin); DP=$(ks downtify-admin); SAVE=
  [ -n "$NP" ] || { read -rp "Navidrome password ($NA): " NP; SAVE=1; }
  [ -n "$DP" ] || { read -rp "Downtify password ($DA): " DP; SAVE=1; }
}

run_accounts() {   # $1 = create|reset|delete. Prints the script's stdout; status lines go to stderr.
  local out rc=0
  out=$(CN_DT_URL=http://127.0.0.1:8001 NEW_USER="$U" NEW_PASS="$P" NEW_EMAIL="${EMAIL:-}" ND_ADMIN="$NA" ND_PASS="$NP" DT_ADMIN="$DA" DT_PASS="$DP" \
        python3 -I -B "$HERE/music-accounts.py" "$1") || rc=$?
  if [ "$rc" -eq 2 ]; then          # only a rejected password forgets the saved ones
    secret-tool clear service music-server key navidrome-admin 2>/dev/null || true; secret-tool clear service music-server key downtify-admin 2>/dev/null || true
    echo "(saved admin passwords cleared — run again to retype them)" >&2
  fi
  if [ -n "$SAVE" ] && [ "$rc" -ne 2 ] && [ "$rc" -ne 3 ]; then   # the admin logins worked: keep them
    if printf '%s' "$NP" | secret-tool store --label="music-server: Navidrome admin ($NA)" service music-server key navidrome-admin 2>/dev/null &&
       printf '%s' "$DP" | secret-tool store --label="music-server: Downtify admin ($DA)" service music-server key downtify-admin 2>/dev/null; then
      echo "🔐 Admin passwords saved in your keyring — you won't be asked again." >&2
    else echo "(no keyring available: you'll be asked for the admin passwords next time)" >&2; fi
  fi
  unset NP DP
  [ "$rc" -eq 0 ] || exit 1
  printf '%s' "$out"
}

send_email() {   # $1 = recipient. INVITE_PASS (and INVITE_KIND for resets) must be exported.
  if secret-tool lookup service music-server key gmail-app-password >/dev/null 2>&1; then
    local prev ok
    prev=$(python3 -I -B "$HERE/music-invite.py" preview "$U" "$M"); trap "rm -f '$prev'" EXIT   # expanded now: survives Ctrl+C
    xdg-open "$prev" >/dev/null 2>&1 &
    read -rp "👀 Preview opened in your browser. Send it to $1? [y/N] " ok
    if [[ "$ok" =~ ^[yY]$ ]]; then
      python3 -I -B "$HERE/music-invite.py" send "$U" "$M" "$1" >/dev/null && echo "✉ Sent to $1." \
        || echo "✗ Sending failed (wrong App Password? secret-tool clear service music-server key gmail-app-password). The message is in your clipboard."
    else echo "Not sent. The message is in your clipboard."; fi
    sleep 2; rm -f "$prev"   # give the browser time to load it, then delete (it contains the password)
  else
    python3 -I -B "$HERE/music-invite.py" gmail "$U" "$M" "$1" | { read -r link; xdg-open "$link" >/dev/null 2>&1 & }
    echo "✉ Gmail opened with the email ready — check it and click Send."
  fi
}
