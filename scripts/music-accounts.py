#!/usr/bin/env python3
"""Create, reset or delete a user in Navidrome and Downtify (called by music-adduser / -resetpw / -deluser).

  music-accounts.py create     -> NEW_USER NEW_PASS [NEW_EMAIL]
  music-accounts.py reset      -> NEW_USER NEW_PASS   (prints the user's email on stdout, if known)
  music-accounts.py delete     -> NEW_USER            (both apps; a name missing in one app is skipped)
  music-accounts.py init       -> ND_PASS (= the one admin password for both apps; used by setup.sh)
                                  creates the Navidrome admin, replaces Downtify's default password,
                                  links Downtify to Navidrome. Safe to re-run.

All secrets come from environment variables (never the command line, which other processes
can read): NEW_PASS ND_ADMIN ND_PASS DT_ADMIN DT_PASS. Status lines go to stderr.
Exit 2: admin password rejected. Exit 3: server unreachable/other. Exit 1: user missing or admin.\nExit 4: create refused by an app (all-or-nothing, nothing created). Nothing changes on any non-zero exit.
"""
import json, os, re, sys, urllib.request, urllib.error, http.cookiejar

ND = "http://127.0.0.1:4533"                                  # desktop: through the Cloud Nine page (passes /auth, /api)
DT = os.environ.get("CN_DT_URL", "http://127.0.0.1:8000")    # desktop, from the PC: 8001 (8000 is the page's Playlists door)
e = os.environ
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
EMAIL_RE = re.compile(r"^[^\s@\"<>,;]+@[^\s@\"<>,;]+\.[A-Za-z]{2,}$")
USER_RE = re.compile(r"^[A-Za-z0-9._-]{2,32}$")
say = lambda *a: print(*a, file=sys.stderr)


def call(url, data=None, method=None, headers=None):
    h = {"Content-Type": "application/json", "Origin": DT, **(headers or {})}
    req = urllib.request.Request(url, data=json.dumps(data).encode() if data is not None else None, headers=h, method=method)
    with opener.open(req, timeout=20) as r:
        body = r.read()
        return json.loads(body) if body else {}


def login():
    """Exit 2 = an admin password was rejected (caller may forget saved passwords).
    Exit 3 = server unreachable / rate-limited / other error (saved passwords are kept)."""
    def attempt(name, fn):
        try:
            return fn()
        except urllib.error.HTTPError as err:          # subclass of URLError: must come first
            if err.code in (401, 403):
                say(f"✗ {name} admin login failed: wrong password — nothing changed"); sys.exit(2)
            say(f"✗ {name} answered HTTP {err.code} — nothing changed, try again in a minute"); sys.exit(3)
        except Exception as err:
            say(f"✗ {name} not reachable ({type(err).__name__}) — nothing changed"); sys.exit(3)
    tok = attempt("Navidrome", lambda: call(f"{ND}/auth/login", {"username": e["ND_ADMIN"], "password": e["ND_PASS"]})["token"])
    attempt("Downtify", lambda: call(f"{DT}/api/auth/login", {"username": e["DT_ADMIN"], "password": e["DT_PASS"]}))
    return {"x-nd-authorization": f"Bearer {tok}"}


def create(nd, u, p):
    """All or nothing: exit 4 (nothing sent, nothing left half-created) if either app refuses."""
    email = e.get("NEW_EMAIL", "")
    if email and not EMAIL_RE.match(email):
        email = ""
    try:
        nu = call(f"{ND}/api/user", {"userName": u, "name": u, "email": email, "password": p, "isAdmin": False}, headers=nd)
    except urllib.error.HTTPError as err:
        say(f"✗ Navidrome refused '{u}' (HTTP {err.code}, the name is probably taken) — nothing created")
        sys.exit(4)
    try:
        call(f"{DT}/api/users", {"username": u, "password": p, "role": "user"})
    except urllib.error.HTTPError as err:
        detail = ""
        try: detail = json.loads(err.read() or b"{}").get("detail", "")
        except Exception: pass
        call(f"{ND}/api/user/{nu['id']}", method="DELETE", headers=nd)          # undo, so nothing is left half-made
        say(f"✗ Downtify refused '{u}' (HTTP {err.code}{': ' + str(detail) if detail else ''}) — Navidrome account removed again, nothing created")
        sys.exit(4)
    say("✓ Navidrome account created" + (" (email saved for password resets)" if email else ""))
    say("✓ Downtify account created")


def reset(nd, u, p):
    users = call(f"{ND}/api/user?_end=1000", headers=nd)
    nu = next((x for x in users if x.get("userName") == u), None)
    if not nu:
        say(f"✗ No Navidrome user called '{u}' — nothing changed"); sys.exit(1)
    if nu.get("isAdmin"):
        say("✗ Refusing to reset an admin account with this tool — nothing changed"); sys.exit(1)
    dt = call(f"{DT}/api/users")
    dt = dt.get("users", dt) if isinstance(dt, dict) else dt
    du = next((x for x in dt if x.get("username") == u), None)
    if du and du.get("role") == "admin":
        say("✗ Refusing to reset an admin account with this tool — nothing changed"); sys.exit(1)
    body = {k: nu[k] for k in ("id", "userName", "name", "email", "isAdmin") if k in nu}
    body["password"] = p
    call(f"{ND}/api/user/{nu['id']}", body, method="PUT", headers=nd)
    say("✓ Navidrome password reset")
    if du:
        call(f"{DT}/api/users/{int(du['id'])}", {"password": p}, method="PATCH")
        say("✓ Downtify password reset (signed out of the website everywhere)")
    else:
        say("• No Downtify account with that name (skipped)")
    email = nu.get("email") or ""
    print(email if EMAIL_RE.match(email) else "")


def delete(nd, u):
    """Look the user up in both apps first; refuse admins anywhere before deleting anything."""
    users = call(f"{ND}/api/user?_end=1000", headers=nd)
    nu = next((x for x in users if x.get("userName") == u), None)
    dt = call(f"{DT}/api/users")
    dt = dt.get("users", dt) if isinstance(dt, dict) else dt
    du = next((x for x in dt if x.get("username") == u), None)
    if not nu and not du:
        say(f"✗ No user called '{u}' in Navidrome or Downtify — nothing changed"); sys.exit(1)
    if (nu and nu.get("isAdmin")) or (du and du.get("role") == "admin"):
        say("✗ Refusing to delete an admin account with this tool — nothing changed"); sys.exit(1)
    if nu:
        call(f"{ND}/api/user/{nu['id']}", method="DELETE", headers=nd)
        say("✓ Navidrome account deleted (their playlists, likes and play history too)")
    else:
        say("• No Navidrome account with that name (skipped)")
    if du:
        try:
            call(f"{DT}/api/users/{int(du['id'])}", method="DELETE")
        except urllib.error.HTTPError as err:
            say(f"✗ Downtify refused to delete '{u}' (HTTP {err.code}) — Navidrome part is done; run the same command again"); sys.exit(3)
        say("✓ Downtify account deleted (signed out everywhere)")
    else:
        say("• No Downtify account with that name (skipped)")


def init():
    """First run: one admin password for both apps, and Downtify linked to Navidrome."""
    p = e["ND_PASS"]
    try:
        tok = call(f"{ND}/auth/login", {"username": "admin", "password": p})["token"]
        say("✓ Navidrome admin already set up")
    except urllib.error.HTTPError:
        try:
            tok = call(f"{ND}/auth/createAdmin", {"username": "admin", "password": p})["token"]
            say("✓ Navidrome admin created")
        except urllib.error.HTTPError:
            say("✗ Navidrome already has an admin with another password — nothing changed"); sys.exit(2)
    try:
        call(f"{DT}/api/auth/login", {"username": "admin", "password": p})
        say("✓ Downtify admin already set up")
    except urllib.error.HTTPError:
        try:
            call(f"{DT}/api/auth/login", {"username": "admin", "password": "downtify"})
        except urllib.error.HTTPError:
            say("✗ Downtify admin has another password — nothing changed"); sys.exit(2)
        call(f"{DT}/api/me/password", {"current_password": "downtify", "new_password": p}, method="PUT")
        say("✓ Downtify admin password set")
    call(f"{DT}/api/settings/update", {"navidrome": {"enabled": True, "url": e.get("ND_LINK_URL", "http://navidrome:4533"), "username": "admin",
                                                    "password": p, "public_playlist": True, "scan_after_download": True}}, method="POST")
    say("✓ Downtify linked to Navidrome (synced playlists visible to everyone)")
    return tok


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "create"
    if mode == "init":
        if len(e.get("ND_PASS", "")) < 8:
            say("admin password: at least 8 characters"); sys.exit(1)
        return init()
    u, p = e["NEW_USER"], e.get("NEW_PASS", "")
    if mode not in ("create", "reset", "delete") or not USER_RE.match(u) or (mode != "delete" and len(p) < 12):
        say("invalid input"); sys.exit(1)
    nd = login()
    try:
        {"create": lambda: create(nd, u, p), "reset": lambda: reset(nd, u, p), "delete": lambda: delete(nd, u)}[mode]()
    finally:
        try: call(f"{DT}/api/auth/logout", {}, method="POST")
        except Exception: pass


if __name__ == "__main__":
    main()
