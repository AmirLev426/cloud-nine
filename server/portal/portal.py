#!/usr/bin/env python3
"""Cloud Nine page: one address, one login, setup and admin in the browser.

Sits in front of everything (Python standard library only, runs in python:3.13-alpine):
  :4530  the public address and http://<machine>:4533
         /            Cloud Nine home (Listen · Playlists · Admin)
         /_cn/...     sign in, setup wizard, admin page
         /welcome/    the invitation page
         /rest/...    music apps -> Octo-Fiesta (Deezer results) -> Navidrome
         anything else -> Navidrome, signed in as the Cloud Nine user (reverse-proxy login)
  :4531  https://<address>:8443 and http://<machine>:8000 -> Downtify, signed in as the same user

Security notes
  * Navidrome trusts the user named in a secret header (ND_REVERSEPROXYUSERHEADER) from 127.0.0.1.
    Every request coming in has that header (and any remote-*/x-cn-* header) removed first, so only
    this program can set it, and only for a signed-in session.
  * Before setup is finished, the wizard needs the setup code printed by the installer (and kept in
    data/portal/setup-code), so nobody else can claim the server first.
  * Downtify accounts are an internal detail: on sign-in the user's Navidrome password is used for
    Downtify too; a missing or out-of-date Downtify account is created or fixed with its admin login.
"""
import base64, hashlib, hmac, html, http.client, http.cookies, http.server, json, os, re, secrets
import select, socket, socketserver, string, subprocess, sys, threading, time, urllib.parse
from pathlib import Path

ND = ("127.0.0.1", 4533)
OCTO = ("127.0.0.1", 4534)
DT = ("127.0.0.1", 8000)
APP = Path(os.environ.get("CN_APP", "/app"))                 # the repository (read-only)
DATA = Path(os.environ.get("CN_DATA", "/data"))              # portal state (settings, sessions)
SHARED = Path(os.environ.get("CN_SHARED", "/shared"))        # read by Tailscale and Octo-Fiesta
TS_SOCK = os.environ.get("CN_TS_SOCKET", "/var/run/tailscale/tailscaled.sock")
HDR = os.environ.get("ND_REVERSEPROXYUSERHEADER", "")
DESKTOP = os.environ.get("CN_EDITION") == "desktop"     # on-demand PC install: Feishin / idle-sync switches
IMAGE = os.environ.get("CN_EDITION") == "image"         # the one-container image (server/image)
LAN_PORTS = {"main": os.environ.get("ND_PORT", "4533"), "dt": os.environ.get("DT_PORT", "8000")}
USER_RE = re.compile(r"^[A-Za-z0-9._-]{2,32}$")
EMAIL_RE = re.compile(r"^[^\s@\"<>,;]+@[^\s@\"<>,;]+\.[A-Za-z]{2,}$")
ARL_RE = re.compile(r"^[A-Za-z0-9]{100,300}$")
HOST_RE = re.compile(r"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")
HOP = {"connection", "keep-alive", "proxy-connection", "transfer-encoding", "te", "trailer", "upgrade",
       "proxy-authenticate", "proxy-authorization"}
SESSION_DAYS = 30
lock = threading.RLock()


# ───────────────────────── state ─────────────────────────
def _read(p, default):
    try:
        return json.loads(Path(p).read_text())
    except (OSError, ValueError):
        return default


def _write(p, obj, private=False):
    p = Path(p); tmp = p.with_suffix(".tmp")
    old = os.umask(0o077 if private else 0o022)
    try:
        tmp.write_text(json.dumps(obj, indent=1)); os.replace(tmp, p)
    finally:
        os.umask(old)


def settings():
    return {"setup_done": False, "feishin_autostart": True, "idle_sync": True, "gmail_user": "",
            **_read(DATA / "settings.json", {})}


def save_settings(**kw):
    with lock:
        s = settings(); s.update(kw); _write(DATA / "settings.json", s)


def secret(name, default=""):
    return _read(DATA / "secrets.json", {}).get(name) or default


def save_secret(**kw):
    with lock:
        s = _read(DATA / "secrets.json", {}); s.update(kw); _write(DATA / "secrets.json", s, private=True)


def admin_pass():          # Downtify's admin password (Navidrome needs none: reverse-proxy login)
    return secret("admin_pass") or os.environ.get("ADMIN_PASS", "")


def gmail():
    return (settings()["gmail_user"] or os.environ.get("GMAIL_USER", ""),
            secret("gmail_app_password") or os.environ.get("GMAIL_APP_PASSWORD", ""))


class Sessions:
    """Server-side sessions (data/portal/sessions.json, owner-only), so restarts don't sign people out."""
    def __init__(self):
        self.d = {k: v for k, v in _read(DATA / "sessions.json", {}).items() if v.get("exp", 0) > time.time()}

    def _save(self):
        _write(DATA / "sessions.json", self.d, private=True)

    def new(self, user, admin, dt_cookie=""):
        sid = secrets.token_urlsafe(32)
        with lock:
            self.d[sid] = {"user": user, "admin": admin, "exp": time.time() + SESSION_DAYS * 86400,
                           "csrf": secrets.token_urlsafe(16), "dt": dt_cookie}
            self._save()
        return sid

    def get(self, sid):
        s = self.d.get(sid or "")
        return s if s and s["exp"] > time.time() else None

    def update(self, sid, **kw):
        with lock:
            if sid in self.d:
                self.d[sid].update(kw); self._save()

    def drop(self, sid=None, user=None):
        with lock:
            for k in [k for k, v in self.d.items() if k == sid or (user and v["user"] == user)]:
                del self.d[k]
            self._save()


SESSIONS = None


def setup_code():
    p = DATA / "setup-code"
    if not p.exists():
        old = os.umask(0o077)
        try:
            p.write_text("".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(8)) + "\n")
        finally:
            os.umask(old)
    return p.read_text().strip()


# ───────────────────────── backends ─────────────────────────
def http_json(addr, method, path, body=None, headers=None, timeout=20):
    """(status, parsed JSON or None, response headers)"""
    c = http.client.HTTPConnection(*addr, timeout=timeout)
    h = {"Content-Type": "application/json", **(headers or {})}
    try:
        c.request(method, path, json.dumps(body) if body is not None else None, h)
        r = c.getresponse(); raw = r.read()
        try:
            data = json.loads(raw) if raw else None
        except ValueError:
            data = None
        return r.status, data, r.headers
    finally:
        c.close()


def up(addr, path):
    try:
        return http_json(addr, "GET", path, timeout=3)[0] < 500
    except OSError:
        return False


def nd_as(user):           # headers that make Navidrome act as this user (only this program can send them)
    return {HDR: user} if HDR else {}


def nd_login(user, pw):
    """Check a username/password with Navidrome. Returns its answer (has isAdmin) or None."""
    try:
        st, d, _ = http_json(ND, "POST", "/auth/login", {"username": user, "password": pw})
        return d if st == 200 and d and d.get("token") else None
    except OSError:
        return None


def dt_cookie_from(headers):
    for v in headers.get_all("Set-Cookie") or []:
        m = re.match(r"downtify_session=([^;]+)", v)
        if m:
            return m.group(1)
    return ""


DT_ORIGIN = {"Origin": "http://127.0.0.1:8000"}


def dt_call(method, path, body=None, cookie=""):
    h = {**DT_ORIGIN, **({"Cookie": f"downtify_session={cookie}"} if cookie else {})}
    return http_json(DT, method, path, body, h)


def dt_admin():
    """Downtify admin session cookie, or '' (no admin password known / Downtify off)."""
    pw = admin_pass()
    if not pw:
        return ""
    try:
        st, _, h = dt_call("POST", "/api/auth/login", {"username": "admin", "password": pw})
        return dt_cookie_from(h) if st == 200 else ""
    except OSError:
        return ""


def dt_users(adm):
    st, d, _ = dt_call("GET", "/api/users", cookie=adm)
    d = d.get("users", d) if isinstance(d, dict) else d
    return d if st == 200 and isinstance(d, list) else []


def dt_sign_in(user, pw):
    """Downtify session for this user, creating or fixing their Downtify account if needed."""
    try:
        st, _, h = dt_call("POST", "/api/auth/login", {"username": user, "password": pw})
        if st == 200:
            return dt_cookie_from(h)
        adm = dt_admin()
        if not adm or user == "admin":
            return ""
        du = next((x for x in dt_users(adm) if x.get("username") == user), None)
        if du is None:
            dt_call("POST", "/api/users", {"username": user, "password": pw, "role": "user"}, adm)
        elif du.get("role") != "admin":
            dt_call("PATCH", f"/api/users/{int(du['id'])}", {"password": pw}, adm)
        st, _, h = dt_call("POST", "/api/auth/login", {"username": user, "password": pw})
        return dt_cookie_from(h) if st == 200 else ""
    except (OSError, ValueError, KeyError):
        return ""


def ts_status():
    """Tailscale's own status (read-only local API over its socket), or {}."""
    class C(http.client.HTTPConnection):
        def connect(self):
            self.sock = socket.socket(socket.AF_UNIX); self.sock.settimeout(4); self.sock.connect(TS_SOCK)
    try:
        c = C("local-tailscaled.sock"); c.request("GET", "/localapi/v0/status?peers=false")
        r = c.getresponse()
        return json.loads(r.read()) if r.status == 200 else {}
    except (OSError, ValueError):
        return {}


def public_url(st=None):
    st = st if st is not None else ts_status()
    n = (st.get("Self") or {}).get("DNSName", "").rstrip(".")
    return f"https://{n}" if n.endswith(".ts.net") else ""


def ts_report():
    st = ts_status()
    me = st.get("Self") or {}
    caps = " ".join(list((me.get("CapMap") or {}).keys()) + list(me.get("Capabilities") or []))
    return {"reachable": bool(st), "state": st.get("BackendState", ""), "auth_url": st.get("AuthURL", ""),
            "url": public_url(st), "name": me.get("HostName", ""), "https": bool(st.get("CertDomains")),
            "funnel": "funnel" in caps}


def invite_text(user, pw, kind):
    url = public_url() or "https://<address>"
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(DATA), "INVITE_PASS": pw,
           **({"INVITE_KIND": "reset"} if kind == "reset" else {})}
    r = subprocess.run([sys.executable, "-I", "-B", str(APP / "scripts/music-invite.py"), "text", user, url],
                       env=env, stdout=subprocess.PIPE, text=True, timeout=30)
    return r.stdout.strip(), url


def invite_send(user, pw, kind, email):
    gu, gp = gmail()
    if not (gu and gp and email):
        return False
    env = {"PATH": os.environ.get("PATH", ""), "INVITE_PASS": pw, "GMAIL_USER": gu, "GMAIL_APP_PASSWORD": gp,
           "HOME": str(DATA), **({"INVITE_KIND": "reset"} if kind == "reset" else {})}
    r = subprocess.run([sys.executable, "-I", "-B", str(APP / "scripts/music-invite.py"), "send", user,
                        public_url() or "https://<address>", email], env=env, stdout=subprocess.DEVNULL, timeout=60)
    return r.returncode == 0


_SUBSONIC = {}


def subsonic_auth(user):
    """This user's Subsonic token login (what Navidrome's own player uses), for the Cloud Nine player."""
    hit = _SUBSONIC.get(user)
    if hit and hit[1] > time.time():
        return hit[0]
    try:
        c = http.client.HTTPConnection(*ND, timeout=10)
        c.request("GET", "/app/", headers=nd_as(user))
        body = c.getresponse().read().decode("utf-8", "replace")
        c.close()
    except OSError:
        return None
    body = body.replace('\\"', '"')
    m = re.search(r'"subsonicSalt":"([0-9a-f]+)","subsonicToken":"([0-9a-f]+)"', body)
    if not m:
        return None
    a = {"u": user, "s": m.group(1), "t": m.group(2)}
    _SUBSONIC[user] = (a, time.time() + 3600)
    return a


def gen_pass():
    a = string.ascii_letters + string.digits
    return "".join(secrets.choice(a) for _ in range(16))


# ── people (admin page) ──
def nd_users(admin):
    st, d, _ = http_json(ND, "GET", "/api/user?_end=1000&_sort=userName", headers=nd_as(admin))
    return d if st == 200 and isinstance(d, list) else []


def add_user(admin, user, email):
    if not USER_RE.match(user):
        return "Username: letters, digits, . _ - only (2 to 32 characters)."
    if email and not EMAIL_RE.match(email):
        return "That doesn't look like an email address."
    pw = gen_pass()
    st, d, _ = http_json(ND, "POST", "/api/user", {"userName": user, "name": user, "email": email, "password": pw,
                                                    "isAdmin": False}, nd_as(admin))
    if st not in (200, 201):
        return f"Navidrome refused '{user}' (the name is probably taken). Nothing was created."
    dt_sign_in(user, pw)          # their Downtify account, ready for the Playlists page
    return {"user": user, "pass": pw, "email": email, "kind": "invite"}


def reset_user(admin, user):
    nu = next((x for x in nd_users(admin) if x.get("userName") == user), None)
    if not nu:
        return f"No user called '{user}'."
    if nu.get("isAdmin"):
        return "Admin accounts are changed in Navidrome (Listen → your profile), not here."
    pw = gen_pass()
    body = {k: nu[k] for k in ("id", "userName", "name", "email", "isAdmin") if k in nu}
    body["password"] = pw
    st, _, _ = http_json(ND, "PUT", f"/api/user/{nu['id']}", body, nd_as(admin))
    if st != 200:
        return f"Navidrome refused the change (HTTP {st}). Nothing changed."
    SESSIONS.drop(user=user)
    dt_sign_in(user, pw)
    email = nu.get("email") or ""
    return {"user": user, "pass": pw, "email": email if EMAIL_RE.match(email) else "", "kind": "reset"}


def delete_user(admin, user):
    nu = next((x for x in nd_users(admin) if x.get("userName") == user), None)
    if not nu:
        return f"No user called '{user}'."
    if nu.get("isAdmin"):
        return "Refusing to remove an admin account."
    st, _, _ = http_json(ND, "DELETE", f"/api/user/{nu['id']}", headers=nd_as(admin))
    if st != 200:
        return f"Navidrome refused (HTTP {st}). Nothing changed."
    SESSIONS.drop(user=user)
    adm = dt_admin()
    du = next((x for x in dt_users(adm) if x.get("username") == user), None) if adm else None
    if du and du.get("role") != "admin":
        dt_call("DELETE", f"/api/users/{int(du['id'])}", cookie=adm)
    return f"'{user}' was removed (with their playlists, likes and history)."


# ── first setup ──
def first_admin(pw):
    """Create the Navidrome admin (or accept the existing one with this password) and set up Downtify."""
    try:
        st, d, _ = http_json(ND, "POST", "/auth/createAdmin", {"username": "admin", "password": pw})
        if st != 200 and not nd_login("admin", pw):
            return "Navidrome already has an admin with another password. Type that password instead."
    except OSError:
        return "Navidrome isn't answering yet. Wait a few seconds and try again."
    save_secret(admin_pass=pw)
    if up(DT, "/api/server/info"):
        env = {"PATH": os.environ.get("PATH", ""), "ND_PASS": pw, "ND_LINK_URL": "http://127.0.0.1:4533"}
        r = subprocess.run([sys.executable, "-I", "-B", str(APP / "scripts/music-accounts.py"), "init"], env=env,
                           stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=60)
        if r.returncode:
            return "Navidrome is ready, but Downtify refused: " + (r.stderr.strip().splitlines() or ["?"])[-1]
    return ""


def set_arl(arl):
    p = SHARED / "deezer.arl"
    if not arl:
        try: p.unlink()
        except OSError: pass
        return
    old = os.umask(0o077)
    try:
        tmp = p.with_suffix(".tmp"); tmp.write_text(arl + "\n"); os.replace(tmp, p)
    finally:
        os.umask(old)


def has_arl():
    try:
        return (SHARED / "deezer.arl").stat().st_size > 0 or bool(os.environ.get("Deezer__Arl"))
    except OSError:
        return bool(os.environ.get("Deezer__Arl"))


def set_ts_name(name):
    (SHARED / "ts-hostname").write_text(name + "\n")


# ───────────────────────── pages ─────────────────────────
CSS = """
@font-face{font-family:Cinzel;font-weight:400 900;src:url(/welcome/assets/fonts/cinzel.woff2) format("woff2")}
@font-face{font-family:Inter;font-weight:100 900;src:url(/welcome/assets/fonts/inter.woff2) format("woff2")}
:root{--bg:#e9f3fa;--sky1:#3f7299;--sky2:#7fb0d2;--card:#fffaf0;--ink:#2e2618;--muted:#6b5f4a;--gold:#c39a45;
--deep:#8c6420;--line:#e6cf95;--ok:#2f7d4f;--bad:#a8402f;--field:#fff}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#0f1720;--sky1:#0d1b2a;--sky2:#1b3247;
--card:#1d1a14;--ink:#f2e9d8;--muted:#b9ab90;--gold:#d8b264;--deep:#e3c27e;--line:#4a3f27;--ok:#6fc28f;--bad:#e58b78;--field:#26221a}}
*{box-sizing:border-box}html{color-scheme:light dark}
body{margin:0;min-height:100vh;font:16px/1.5 Inter,system-ui,sans-serif;color:var(--ink);background:var(--bg);
background-image:linear-gradient(180deg,var(--sky1) 0,var(--sky2) 260px,var(--bg) 520px);background-repeat:no-repeat}
main{max-width:720px;margin:0 auto;padding:28px 16px 64px}
header{display:flex;align-items:center;justify-content:space-between;gap:12px;color:#fff;margin-bottom:22px}
header a{color:#fff}.brand{font:700 24px/1 Cinzel,Georgia,serif;letter-spacing:2px;text-decoration:none;white-space:nowrap}
@media (max-width:440px){.brand{font-size:19px;letter-spacing:1px}header .row>span{display:none}}
.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:22px;margin:0 0 18px;
box-shadow:0 10px 30px rgba(20,35,60,.18)}
h1,h2{font-family:Cinzel,Georgia,serif;color:var(--deep);letter-spacing:1px;margin:0 0 12px}h1{font-size:26px}h2{font-size:19px}
p{margin:0 0 12px}.muted{color:var(--muted);font-size:14px}
label{display:block;font-weight:600;margin:12px 0 4px}
input[type=text],input[type=password],input[type=email]{width:100%;padding:11px 12px;border:1px solid var(--line);
border-radius:10px;background:var(--field);color:var(--ink);font:inherit}
button,.btn{display:inline-block;margin-top:14px;padding:11px 18px;border:0;border-radius:999px;background:var(--gold);
color:#fff;font:600 15px Inter,sans-serif;cursor:pointer;text-decoration:none}
button.ghost,.btn.ghost{background:transparent;color:var(--deep);border:1px solid var(--line)}
button.danger{background:var(--bad)}header form button{margin:0;padding:7px 14px;background:rgba(255,255,255,.2)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:14px}
.tile{display:block;text-decoration:none;color:var(--ink);background:var(--card);border:1px solid var(--line);
border-radius:18px;padding:20px;box-shadow:0 10px 30px rgba(20,35,60,.18)}
.tile b{display:block;font:700 19px Cinzel,Georgia,serif;color:var(--deep);margin-bottom:4px}
.msg{padding:12px 14px;border-radius:12px;margin:0 0 16px;border:1px solid var(--line);background:var(--card)}
.msg.bad{border-color:var(--bad);color:var(--bad)}.msg.ok{border-color:var(--ok)}
.ok{color:var(--ok)}.bad{color:var(--bad)}
table{width:100%;border-collapse:collapse}td{padding:8px 4px;border-top:1px solid var(--line);vertical-align:middle}
td form{display:inline}td button{margin:0 0 0 6px;padding:6px 12px;font-size:13px}
pre{white-space:pre-wrap;word-break:break-all;background:var(--field);border:1px solid var(--line);border-radius:10px;padding:12px;font-size:14px}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.row label{margin:0;font-weight:400;flex:1;min-width:0}
.steps{display:flex;gap:6px;margin-bottom:16px}.steps span{flex:1;height:5px;border-radius:9px;background:var(--line)}
.steps span.on{background:var(--gold)}code{font-size:14px}
"""


def page(title, body, sess=None, home=True):
    bar = ""
    if sess:
        bar = (f'<span>{html.escape(sess["user"])}</span><form method="post" action="/_cn/logout">'
               f'<input type="hidden" name="csrf" value="{sess["csrf"]}"><button>Sign out</button></form>')
    brand = '<a class="brand" href="/">☁ Cloud Nine</a>' if home else '<span class="brand">☁ Cloud Nine</span>'
    return (f'<!doctype html><html lang="en"><head><meta charset="utf-8">'
            f'<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">'
            f'<meta name="referrer" content="no-referrer"><title>{html.escape(title)} · Cloud Nine</title>'
            f'<link rel="manifest" href="/_cn/manifest.json"><meta name="theme-color" content="#3f7299">'
            f'<style>{CSS}</style></head><body><main><header>{brand}<div class="row">{bar}</div></header>'
            f'{body}</main></body></html>')


def esc(s):
    return html.escape(str(s), quote=True)


def msg(text, kind=""):
    return f'<div class="msg {kind}">{esc(text)}</div>' if text else ""


LISTEN_JS = Path(__file__).resolve().parent / "listen.js"
LISTEN_CSS = """
header{flex-wrap:wrap}.search{flex:1;min-width:0;max-width:420px}.search input{border-radius:999px;padding:9px 16px;min-width:0}
@media (max-width:640px){.search{order:3;flex-basis:100%;max-width:none}}
#view{padding-bottom:120px}#view h2{color:var(--deep);margin:22px 0 10px}
#view>h1,#view>h2:first-child{color:#fff}#view a{color:var(--deep)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:14px}
.card-album{display:block;text-decoration:none;color:var(--ink);background:var(--card);border:1px solid var(--line);
border-radius:14px;padding:8px;box-shadow:0 6px 18px rgba(20,35,60,.14)}
.card-album b{display:block;font-size:14px;margin-top:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card-album span{display:block;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.art{width:100%;aspect-ratio:1;object-fit:cover;border-radius:10px;display:block;background:var(--line)}
.big{width:180px;height:180px;object-fit:cover;border-radius:14px;background:var(--line);flex:none}
.thumb{width:40px;height:40px;object-fit:cover;border-radius:6px;background:var(--line);flex:none}
.head{display:flex;gap:18px;align-items:flex-end;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);
border-radius:18px;padding:16px;margin-bottom:14px}.head h1{margin:0 0 4px}.head button{margin-right:8px}
.songs{list-style:none;margin:0;padding:0;background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden}
.songs li{display:flex;align-items:center;border-top:1px solid var(--line)}.songs li:first-child{border-top:0}
.songs li.now{background:rgba(195,154,69,.14)}
.songs .row{flex:1;display:flex;align-items:center;gap:12px;background:none;color:var(--ink);border-radius:0;margin:0;
padding:9px 12px;text-align:left;font:inherit;min-width:0}
.songs .n{width:22px;text-align:right;color:var(--muted);font-size:13px}
.songs .t{flex:1;min-width:0;display:flex;flex-direction:column}.songs .t b,.songs .t span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.songs .t b{font-weight:600}.songs .t span{font-size:13px}.songs .d{font-size:13px}
.star{background:none;color:var(--line);margin:0;padding:8px 12px;font-size:18px}.star.on{color:var(--gold)}
.chips{display:flex;flex-wrap:wrap;gap:8px}.chip{padding:8px 14px;border-radius:999px;background:var(--card);
border:1px solid var(--line);text-decoration:none}
#player{position:fixed;z-index:20;left:0;right:0;bottom:0;background:var(--card);border-top:1px solid var(--line);
box-shadow:0 -8px 24px rgba(20,35,60,.18);padding:10px 16px calc(10px + env(safe-area-inset-bottom))}
#player .in{max-width:720px;margin:0 auto;display:flex;align-items:center;gap:12px;flex-wrap:wrap}
#np-art{width:44px;height:44px;border-radius:8px;object-fit:cover}
.np{flex:1;min-width:120px}.np b,.np span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.np span{font-size:13px}
.ctl button{margin:0;padding:8px 12px;min-width:42px}.ctl #pp{min-width:52px}
.bar{display:flex;align-items:center;gap:8px;width:100%;font-size:12px;color:var(--muted)}
.bar input[type=range]{flex:1;accent-color:var(--gold)}#vol{max-width:90px}
@media (max-width:520px){.big{width:120px;height:120px}#vol,.vol-l{display:none}}
"""


def listen_page(sess):
    shell = ('<div id="view"></div><audio id="audio" preload="auto"></audio>'
             '<div id="player" hidden><div class="in"><img id="np-art" alt="" hidden>'
             '<div class="np"><b id="np-title"></b><span id="np-artist" class="muted"></span></div>'
             '<div class="ctl"><button id="prev" class="ghost" title="Previous">⏮</button> '
             '<button id="pp" title="Play">▶</button> <button id="next" class="ghost" title="Next">⏭</button></div>'
             '<div class="bar"><span id="cur">0:00</span><input id="seek" type="range" min="0" max="1000" value="0" '
             'aria-label="Position"><span id="dur">0:00</span><span class="vol-l">🔈</span><input id="vol" type="range" '
             'min="0" max="100" value="100" aria-label="Volume"></div></div></div>'
             '<script src="/_cn/static/listen.js"></script>')
    out = page("Listen", shell, sess)
    out = out.replace("</style>", LISTEN_CSS + "</style>", 1)
    return out.replace('<div class="row">', '<form class="search" role="search"><input id="q" type="search" '
                       'placeholder="Search songs, albums, artists" aria-label="Search" autocomplete="off"></form>'
                       '<div class="row">', 1)


MANIFEST = json.dumps({"name": "Cloud Nine", "short_name": "Cloud Nine", "start_url": "/", "display": "standalone",
                       "background_color": "#3f7299", "theme_color": "#3f7299", "icons": []})


# ───────────────────────── HTTP ─────────────────────────
class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "CloudNine"
    sys_version = ""
    mode = "main"                       # "main" (:4530) or "dt" (:4531, Downtify)

    def log_message(self, fmt, *a):     # quiet: errors only
        pass

    # ── helpers ──
    def cookies(self):
        c = http.cookies.SimpleCookie()
        try:
            c.load(self.headers.get("Cookie", ""))
        except http.cookies.CookieError:
            pass
        return c

    def session(self):
        c = self.cookies().get("cn_session")
        return (c.value, SESSIONS.get(c.value)) if c else (None, None)

    def https(self):
        return self.headers.get("Host", "").split(":")[0].endswith(".ts.net")

    def send(self, code, body=b"", ctype="text/html; charset=utf-8", headers=(), scripts=False):
        if isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if ctype.startswith("text/html"):
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'unsafe-inline' 'self'; "
                             "img-src 'self' data:; media-src 'self'; script-src " + ("'self'" if scripts else "'none'")
                             + "; frame-ancestors 'none'; form-action 'self'")
        for k, v in headers:
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def redirect(self, to, headers=()):
        self.send(303, "", headers=[("Location", to), *headers])

    def form(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 65536:
            return {}
        return {k: v[0] for k, v in urllib.parse.parse_qs(self.rfile.read(n).decode("utf-8", "replace")).items()}

    def set_cookie(self, sid, max_age):
        c = f"cn_session={sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}"
        return ("Set-Cookie", c + ("; Secure" if self.https() else ""))

    def login_url(self, nxt=""):
        if self.mode == "dt":           # same host, the main address (cookies are shared across ports)
            host = self.headers.get("Host", "").split(":")[0]
            base = f"https://{host}" if self.https() else f"http://{host}:{LAN_PORTS['main']}"
            return f"{base}/_cn/login?next=dt"
        return "/_cn/login" + (f"?next={urllib.parse.quote(nxt)}" if nxt else "")

    def playlists_url(self):
        host = self.headers.get("Host", "").split(":")[0]
        return f"https://{host}:8443/" if self.https() else f"http://{host}:{LAN_PORTS['dt']}/"

    # ── dispatch ──
    def handle_any(self):
        for k in list(self.headers.keys()):           # nobody outside may claim a user to Navidrome
            lk = k.lower()
            if lk.startswith("remote-") or lk.startswith("x-cn-") or (HDR and lk == HDR.lower()):
                del self.headers[k]
        path = urllib.parse.urlsplit(self.path).path
        try:
            if self.mode == "dt":
                return self.downtify(path)
            if path.startswith("/_cn/") or path == "/":
                return self.own(path)
            if path.startswith("/welcome"):
                return self.static(path)
            if path.startswith("/rest/getTranscode"):
                # Navidrome's own player (0.64+) streams here. Octo-Fiesta answers a seek (Range) with a plain
                # 200, so the song restarts: this Navidrome-only endpoint goes straight to Navidrome.
                return self.proxy(ND)
            if path.startswith("/rest/") or path == "/rest":
                return self.proxy(OCTO)
            sid, sess = self.session()
            if path.startswith("/app") and not sess:
                if not settings()["setup_done"]:
                    return self.redirect("/_cn/setup")
                return self.redirect(self.login_url("/app/"))
            # Navidrome: signed in as the Cloud Nine user; its own API keeps its own checks otherwise
            return self.proxy(ND, nd_as(sess["user"]) if sess else {})
        except (BrokenPipeError, ConnectionResetError):
            pass

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = handle_any

    def downtify(self, path):
        sid, sess = self.session()
        if not sess:
            return self.redirect(self.login_url())
        if path == "/api/auth/logout":                 # Downtify's own sign-out = sign out of Cloud Nine
            SESSIONS.drop(sid)
            return self.send(200, b"{}", "application/json", [self.set_cookie("", 0)])
        if not sess.get("dt"):
            return self.send(200, page("Playlists", '<div class="card"><h1>Playlists</h1><p>Your playlist access '
                                       'isn\'t ready yet. Sign out and in again; if it keeps happening, ask the admin.'
                                       '</p></div>', sess))
        c = self.cookies(); c.pop("cn_session", None)
        parts = [f"{k}={m.value}" for k, m in c.items() if k != "downtify_session"]
        self.headers.replace_header("Cookie", "; ".join(parts + [f"downtify_session={sess['dt']}"])) \
            if "Cookie" in self.headers else self.headers.add_header("Cookie", f"downtify_session={sess['dt']}")
        return self.proxy(DT, drop_set_cookie="downtify_session")

    def static(self, path):
        rel = urllib.parse.unquote(path[len("/welcome"):]).lstrip("/") or "index.html"
        root = (APP / "invite/site").resolve()
        f = (root / rel).resolve()
        if path == "/welcome":
            return self.redirect("/welcome/")
        if root not in f.parents or not f.is_file():
            return self.send(404, "Not found", "text/plain")
        types = {".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg",
                 ".webp": "image/webp", ".png": "image/png", ".mp3": "audio/mpeg", ".woff2": "font/woff2",
                 ".txt": "text/plain; charset=utf-8"}
        body = f.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", types.get(f.suffix, "application/octet-stream"))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    # ── reverse proxy (streams; WebSocket upgrades are piped) ──
    def proxy(self, addr, extra=None, drop_set_cookie=""):
        hdrs = {k: v for k, v in self.headers.items() if k.lower() not in HOP}
        hdrs.update(extra or {})
        hdrs["X-Forwarded-Proto"] = "https" if self.https() else "http"
        if self.headers.get("Upgrade", "").lower() == "websocket":
            return self.tunnel(addr, hdrs)
        body = None
        if self.headers.get("Transfer-Encoding", "").lower() == "chunked":
            body = self.read_chunked()
        elif self.headers.get("Content-Length"):
            body = self.rfile.read(int(self.headers["Content-Length"]))
        c = http.client.HTTPConnection(*addr, timeout=300)
        try:
            c.request(self.command, self.path, body, hdrs)
            r = c.getresponse()
        except OSError:
            c.close()
            return self.send(502, page("Starting", '<div class="card"><h1>One moment</h1><p>This part of Cloud Nine '
                                       'is starting or stopped. Try again in a few seconds.</p></div>'))
        try:
            self.send_response_only(r.status, r.reason)
            length = r.getheader("Content-Length")
            for k, v in r.getheaders():
                lk = k.lower()
                if lk in HOP or lk == "content-length":
                    continue
                if drop_set_cookie and lk == "set-cookie" and v.startswith(drop_set_cookie + "="):
                    continue
                self.send_header(k, v)
            chunked = length is None and self.command != "HEAD" and r.status not in (204, 304)
            if length is not None:
                self.send_header("Content-Length", length)
            elif chunked:
                self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            while chunked or length:
                data = r.read1(65536)
                if not data:
                    break
                self.wfile.write(b"%x\r\n%s\r\n" % (len(data), data) if chunked else data)
                self.wfile.flush()
            if chunked:
                self.wfile.write(b"0\r\n\r\n")
        finally:
            c.close()

    def read_chunked(self):
        out = b""
        while True:
            n = int(self.rfile.readline().split(b";")[0].strip() or b"0", 16)
            if n == 0:
                self.rfile.readline(); return out
            out += self.rfile.read(n); self.rfile.readline()

    def tunnel(self, addr, hdrs):
        up_sock = socket.create_connection(addr, timeout=10)
        req = f"{self.command} {self.path} HTTP/1.1\r\n" + "".join(f"{k}: {v}\r\n" for k, v in hdrs.items())
        req += "Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n"
        up_sock.sendall(req.encode("latin-1"))
        up_sock.settimeout(None)
        down = self.connection
        socks = [down, up_sock]
        try:
            while True:
                r, _, _ = select.select(socks, [], [], 600)
                if not r:
                    break
                for s in r:
                    data = s.recv(65536)
                    if not data:
                        raise ConnectionResetError
                    (up_sock if s is down else down).sendall(data)
        except OSError:
            pass
        finally:
            up_sock.close()
            self.close_connection = True

    # ── Cloud Nine's own pages ──
    def own(self, path):
        st = settings()
        if path == "/_cn/manifest.json":
            return self.send(200, MANIFEST, "application/manifest+json")
        if path == "/_cn/health":
            return self.send(200, "ok", "text/plain")
        if path == "/_cn/static/listen.js":
            return self.send(200, LISTEN_JS.read_bytes(), "text/javascript; charset=utf-8")
        if path.startswith("/_cn/setup"):
            return self.wizard(st)
        if not st["setup_done"]:
            return self.redirect("/_cn/setup")
        if path == "/_cn/login":
            return self.login()
        sid, sess = self.session()
        if path == "/_cn/logout":
            if self.command == "POST" and sess and self.form().get("csrf") == sess["csrf"]:
                SESSIONS.drop(sid)
            return self.redirect("/_cn/login", [self.set_cookie("", 0)])
        if not sess:
            return self.redirect(self.login_url(path if path != "/" else ""))
        if path == "/":
            return self.home(sess)
        if path == "/_cn/listen":
            return self.send(200, listen_page(sess), scripts=True)
        if path == "/_cn/api/auth":            # this user's Subsonic login, for the player (same origin only)
            a = subsonic_auth(sess["user"])
            return self.send(200 if a else 503, json.dumps(a or {}), "application/json")
        if path == "/_cn/apps":
            return self.apps(sess)
        if path.startswith("/_cn/admin"):
            if not sess["admin"]:
                return self.send(403, page("Admin", '<div class="card"><h1>Admins only</h1></div>', sess))
            return self.admin(sid, sess)
        return self.send(404, page("Not found", '<div class="card"><h1>Not found</h1></div>', sess))

    def login(self):
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        nxt = (q.get("next") or [""])[0]
        err = ""
        if self.command == "POST":
            f = self.form()
            user, pw = f.get("user", "").strip(), f.get("pass", "")
            nxt = f.get("next", nxt)
            if not THROTTLE.ok(user):
                err = "Too many tries. Wait a minute, then try again."
            else:
                me = nd_login(user, pw) if USER_RE.match(user) else None
                if me:
                    THROTTLE.reset(user)
                    sid = SESSIONS.new(me.get("username") or user, bool(me.get("isAdmin")), dt_sign_in(user, pw))
                    to = self.playlists_url() if nxt == "dt" else (nxt if nxt.startswith("/") and not nxt.startswith("//") else "/")
                    return self.redirect(to, [self.set_cookie(sid, SESSION_DAYS * 86400)])
                THROTTLE.fail(user)
                err = "Wrong username or password."
        body = (f'<div class="card"><h1>Sign in</h1>{msg(err, "bad")}<form method="post">'
                f'<input type="hidden" name="next" value="{esc(nxt)}">'
                f'<label for="u">Username</label><input id="u" type="text" name="user" autocomplete="username" '
                f'autocapitalize="none" required><label for="p">Password</label><input id="p" type="password" name="pass" '
                f'autocomplete="current-password" required><button>Sign in</button></form>'
                f'<p class="muted" style="margin-top:14px">The same login as in your music app.</p></div>')
        return self.send(200 if not err else 401, page("Sign in", body))

    def home(self, sess):
        tiles = (f'<a class="tile" href="/_cn/listen"><b>Listen</b><span class="muted">Your library in the browser, '
                 f'with Deezer songs in search.</span></a>'
                 f'<a class="tile" href="{esc(self.playlists_url())}"><b>Playlists</b><span class="muted">Paste a Spotify, '
                 f'Deezer or YouTube Music playlist: it stays synced into the library.</span></a>'
                 f'<a class="tile" href="/_cn/apps"><b>Apps</b><span class="muted">Listen on your phone or computer, '
                 f'offline too: which app, and how to sign in.</span></a>')
        if sess["admin"]:
            tiles += ('<a class="tile" href="/_cn/admin"><b>Admin</b><span class="muted">Invite people, passwords, '
                      'Deezer, email, public address, status.</span></a>')
        body = f'<h1 style="color:#fff">Welcome, {esc(sess["user"])}</h1><div class="tiles">{tiles}</div>'
        return self.send(200, page("Home", body, sess))

    def apps(self, sess):
        url = public_url() or "(public address not ready yet)"
        guide = (APP / "invite/site/setup.html").exists()
        rows = "".join(f'<tr><td><b>{n}</b></td><td class="muted">{p}</td><td>{d}</td></tr>' for n, p, d in (
            ("Shelv Player", "iPhone, iPad", "Recommended. Searches the server, so Deezer songs show up; offline downloads."),
            ("NaviBeat, Narjo", "iPhone", "Search the server too (Deezer songs show up)."),
            ("Ultrasonic", "Android", "Free. Searches the server (Deezer songs show up)."),
            ("Substreamer", "iPhone, Android", "Your library and offline downloads; its search stays on its own copy."),
            ("Feishin", "Windows, macOS, Linux", "Desktop player: gapless, crossfade, lyrics. Use the address below.")))
        body = (f'<div class="card"><h1>Apps</h1><p>Any <b>Subsonic</b> music app works. Sign in with:</p>'
                f'<p>Server: <code>{esc(url)}</code><br>Username: <code>{esc(sess["user"])}</code><br>'
                f'Password: the one from your invitation (same as here).</p>'
                f'<table>{rows}</table>'
                + ('<p style="margin-top:14px"><a class="btn ghost" href="/welcome/setup.html">Step-by-step guide</a></p>' if guide else "")
                + '<p class="muted" style="margin-top:14px">Or just listen here: <a href="/_cn/listen">Listen</a>.</p></div>')
        return self.send(200, page("Apps", body, sess))

    # ── setup wizard ──
    def wizard(self, st):
        if st["setup_done"]:
            return self.redirect("/")
        code_ok = self.cookies().get("cn_setup")
        code_ok = code_ok and hmac.compare_digest(code_ok.value, hashlib.sha256(setup_code().encode()).hexdigest())
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        f = self.form() if self.command == "POST" else {}
        given = (f.get("code") or (q.get("code") or [""])[0]).strip().upper()
        if not code_ok and given:
            if THROTTLE.ok("#setup") and hmac.compare_digest(given, setup_code()):
                ck = ("Set-Cookie", f"cn_setup={hashlib.sha256(setup_code().encode()).hexdigest()}; Path=/_cn/setup; "
                      f"HttpOnly; SameSite=Strict; Max-Age=86400" + ("; Secure" if self.https() else ""))
                return self.redirect("/_cn/setup", [ck])
            THROTTLE.fail("#setup")
        if not code_ok:
            body = (f'<div class="card"><h1>Set up Cloud Nine</h1>{msg("Wrong code." if given else "", "bad")}'
                    f'<p>Type the setup code the installer showed you. You can also find it in '
                    f'<code>server/data/portal/setup-code</code> on the server.</p><form method="post">'
                    f'<label for="c">Setup code</label><input id="c" type="text" name="code" autocapitalize="characters" '
                    f'autocomplete="off" required><button>Continue</button></form></div>')
            return self.send(200, page("Setup", body, home=False))
        step = (q.get("step") or ["admin"])[0]
        err = ""
        if self.command == "POST":
            act = f.get("act", "")
            if act == "admin":
                p1, p2 = f.get("pass", ""), f.get("pass2", "")
                err = ("At least 10 characters." if len(p1) < 10 else "The two passwords differ." if p1 != p2
                       else first_admin(p1))
                if not err:
                    return self.redirect("/_cn/setup?step=address")
            elif act == "name":
                name = f.get("name", "").strip().lower()
                if HOST_RE.match(name):
                    set_ts_name(name); return self.redirect("/_cn/setup?step=address")
                err = "Letters, digits and - only."
            elif act == "deezer":
                arl = re.sub(r"\s", "", f.get("arl", ""))
                if arl and not ARL_RE.match(arl):
                    err = "That doesn't look like an ARL (a long string of letters and digits)."
                else:
                    if arl: set_arl(arl)
                    return self.redirect("/_cn/setup?step=email")
            elif act == "email":
                gu, gp = f.get("gmail", "").strip(), re.sub(r"\s", "", f.get("apppass", ""))
                if gu and not EMAIL_RE.match(gu):
                    err = "That doesn't look like an email address."
                else:
                    if gu and gp:
                        save_settings(gmail_user=gu); save_secret(gmail_app_password=gp)
                    save_settings(setup_done=True)
                    try: (DATA / "setup-code").unlink()
                    except OSError: pass
                    return self.redirect("/_cn/login?next=/_cn/admin",
                                         [("Set-Cookie", "cn_setup=; Path=/_cn/setup; Max-Age=0")])
        order = ["admin", "address", "deezer", "email"]
        bar = '<div class="steps">' + "".join(f'<span class="{"on" if order.index(s) <= order.index(step) else ""}">'
                                              f'</span>' for s in order) + "</div>" if step in order else ""
        if step == "admin":
            have = bool(admin_pass()) and bool(nd_login("admin", admin_pass()))
            body = (f'<h2>1 · Admin password</h2><p>One password for everything. You sign in as <b>admin</b>.</p>'
                    + ('<p class="ok">✓ Already set. Type it again to continue, or skip.</p>' if have else "")
                    + f'<form method="post"><input type="hidden" name="act" value="admin"><label for="a">Password</label>'
                    f'<input id="a" type="password" name="pass" autocomplete="new-password" required minlength="10">'
                    f'<label for="b">Same again</label><input id="b" type="password" name="pass2" autocomplete="new-password" required>'
                    f'<button>Next</button></form>' + ('<a class="btn ghost" href="?step=address">Skip</a>' if have else ""))
        elif step == "address":
            ts = ts_report()
            body = '<h2>2 · Public address</h2><p>Free, through Tailscale: no router changes, no domain to buy.</p>'
            body += self.ts_block(ts, setup=True)
            body += '<a class="btn" href="?step=deezer">Next</a> <a class="btn ghost" href="?step=address">Check again</a>'
        elif step == "deezer":
            body = ('<h2>3 · Deezer results in search (optional)</h2><p>With a Deezer <b>ARL</b>, music apps also find '
                    'songs you don\'t have yet; playing one downloads it.</p><p class="muted">Use a throwaway <b>free</b> '
                    'Deezer account, never your own. Get the ARL: sign in on deezer.com in a computer browser → F12 → '
                    'Application (Storage in Firefox) → Cookies → <code>arl</code>.</p><form method="post">'
                    '<input type="hidden" name="act" value="deezer"><label for="r">ARL</label><input id="r" type="password" '
                    f'name="arl" autocomplete="off"><button>{"Replace" if has_arl() else "Save"} and continue</button></form>'
                    '<a class="btn ghost" href="?step=email">Skip</a>')
        else:
            body = ('<h2>4 · Email invitations (optional)</h2><p>To email invitations and new passwords from a Gmail '
                    'address. Without it, Cloud Nine shows you the message to send yourself.</p><p class="muted">Needs an '
                    '<b>App Password</b>: myaccount.google.com/apppasswords (2-step verification must be on).</p>'
                    '<form method="post"><input type="hidden" name="act" value="email"><label for="g">Gmail address</label>'
                    '<input id="g" type="email" name="gmail"><label for="h">App Password</label><input id="h" type="password" '
                    'name="apppass" autocomplete="off"><button>Finish</button></form>')
        out = f'<div class="card"><h1>Set up Cloud Nine</h1>{bar}{msg(err, "bad")}{body}</div>'
        return self.send(200, page("Setup", out, home=False))

    def ts_block(self, ts, setup=False, csrf=""):
        if not ts["reachable"]:
            return '<p class="bad">Tailscale isn\'t answering yet (starting?). Check again in a few seconds.</p>'
        out = ""
        if ts["state"] == "Running" and ts["url"]:
            out += f'<p class="ok">✓ Public address: <b>{esc(ts["url"])}</b></p>'
            out += ('<p class="ok">✓ HTTPS certificates allowed</p>' if ts["https"] else
                    '<p class="bad">✗ HTTPS is off for your tailnet: login.tailscale.com → DNS → enable MagicDNS and '
                    '<b>HTTPS Certificates</b>.</p>')
            out += ('<p class="ok">✓ Public access (Funnel) allowed</p>' if ts["funnel"] else
                    '<p class="bad">✗ Public access (Funnel) isn\'t allowed yet: login.tailscale.com → Access controls → '
                    'add <code>"nodeAttrs": [{"target": ["autogroup:member"], "attr": ["funnel"]}]</code> → Save.</p>')
        else:
            if ts["auth_url"]:
                out += (f'<p>Sign in to Tailscale (free account) to switch the public address on:</p>'
                        f'<p><a class="btn" href="{esc(ts["auth_url"])}" target="_blank" rel="noopener">Sign in to Tailscale</a></p>'
                        f'<p class="muted">Then come back here and press “Check again”.</p>')
            else:
                out += '<p class="muted">Waiting for Tailscale\'s sign-in link… press “Check again” in a few seconds.</p>'
        if DESKTOP:                 # the PC's own Tailscale: renamed in Tailscale itself
            return out + '<p class="muted">The name is set in Tailscale on this PC (tailscale set --hostname=…).</p>'
        f = SHARED / "ts-hostname"
        cur = ts["name"] or (f.read_text().strip() if f.exists() else "")
        out += (f'<form method="post" action="{"/_cn/setup?step=address" if setup else "/_cn/admin"}">{csrf}'
                f'<input type="hidden" name="act" value="name">'
                f'<label for="n">Name of the address</label><input id="n" type="text" name="name" value="{esc(cur)}" '
                f'pattern="[a-z0-9-]+" required><p class="muted">Becomes https://<i>name</i>.<i>your-tailnet</i>.ts.net. '
                f'Must not be used by another of your devices.</p><button class="ghost">Change name</button></form>')
        return out

    # ── admin page ──
    def admin(self, sid, sess):
        note, kind, invite = "", "", None
        if self.command == "POST":
            f = self.form()
            if f.get("csrf") != sess["csrf"]:
                return self.redirect("/_cn/admin")
            act, who = f.get("act", ""), f.get("user", "").strip()
            res = None
            if act == "add":
                res = add_user(sess["user"], who, f.get("email", "").strip())
            elif act == "reset":
                res = reset_user(sess["user"], who)
            elif act == "delete":
                res = delete_user(sess["user"], who) if f.get("confirm", "").strip() == who else \
                    "Type the name again to confirm. Nothing was removed."
            elif act == "arl":
                arl = re.sub(r"\s", "", f.get("arl", ""))
                if arl and ARL_RE.match(arl):
                    set_arl(arl); res = "Deezer ARL saved: Octo-Fiesta restarts with it within a few seconds."
                elif f.get("clear"):
                    set_arl(""); res = "Deezer ARL removed (only takes effect if it wasn't set in secrets.env)."
                else:
                    res = "That doesn't look like an ARL. Nothing changed."
            elif act == "email":
                gu, gp = f.get("gmail", "").strip(), re.sub(r"\s", "", f.get("apppass", ""))
                if gu and not EMAIL_RE.match(gu):
                    res = "That doesn't look like an email address."
                else:
                    save_settings(gmail_user=gu)
                    if gp or not gu: save_secret(gmail_app_password=gp)
                    res = "Email settings saved." if gu else "Email invitations switched off."
            elif act == "name":
                name = f.get("name", "").strip().lower()
                if HOST_RE.match(name):
                    set_ts_name(name); res = f"Renaming to '{name}': the address changes within a few seconds."
                else:
                    res = "Letters, digits and - only."
            elif act == "desktop":
                save_settings(feishin_autostart=bool(f.get("feishin")), idle_sync=bool(f.get("idle")))
                res = "Saved."
            elif act == "dtpass":
                pw = f.get("pass", "")
                if pw and dt_call("POST", "/api/auth/login", {"username": "admin", "password": pw})[0] == 200:
                    save_secret(admin_pass=pw); res = "Downtify admin password saved."
                else:
                    res = "Downtify refused that password. Nothing changed."
            if isinstance(res, dict):
                invite = res
            elif res:
                note, kind = res, ("bad" if any(w in res for w in ("refus", "No user", "doesn't", "Type the", "only", "Refusing", "Letters")) else "ok")
        body = msg(note, kind)
        if invite:
            text, _ = invite_text(invite["user"], invite["pass"], invite["kind"])
            sent = invite_send(invite["user"], invite["pass"], invite["kind"], invite["email"]) if invite["email"] else False
            what = "Invitation" if invite["kind"] == "invite" else "New password"
            body += (f'<div class="card"><h2>{what} for {esc(invite["user"])}</h2>'
                     + (f'<p class="ok">✉ Emailed to {esc(invite["email"])}.</p>' if sent else
                        ('<p class="bad">Emailing failed (check the Gmail settings below). Send this yourself:</p>' if invite["email"] and gmail()[1]
                         else '<p>Send this to them yourself (it holds their login: only to them):</p>'))
                     + (f'<pre>{esc(text)}</pre>' if not sent else "") +
                     '<p class="muted">This is the only time the password is shown.</p></div>')
        csrf = f'<input type="hidden" name="csrf" value="{sess["csrf"]}">'
        rows = ""
        for u in nd_users(sess["user"]):
            n = esc(u.get("userName", ""))
            if u.get("isAdmin"):
                rows += f'<tr><td><b>{n}</b> <span class="muted">admin</span></td><td></td></tr>'
                continue
            rows += (f'<tr><td>{n}<br><span class="muted">{esc(u.get("email") or "")}</span></td><td style="text-align:right">'
                     f'<form method="post">{csrf}<input type="hidden" name="act" value="reset"><input type="hidden" name="user" '
                     f'value="{n}"><button class="ghost">New password</button></form>'
                     f'<form method="post">{csrf}<input type="hidden" name="act" value="delete"><input type="hidden" name="user" '
                     f'value="{n}"><input type="text" name="confirm" placeholder="type {n} to remove" style="width:150px;padding:6px 8px;margin-left:6px" '
                     f'autocomplete="off"><button class="danger">Remove</button></form></td></tr>')
        body += (f'<div class="card"><h1>People</h1><table>{rows or "<tr><td>No one yet.</td></tr>"}</table>'
                 f'<h2 style="margin-top:18px">Invite someone</h2><form method="post">{csrf}<input type="hidden" name="act" value="add">'
                 f'<label for="nu">Username</label><input id="nu" type="text" name="user" required pattern="[A-Za-z0-9._\\-]{{2,32}}" '
                 f'autocapitalize="none"><label for="ne">Email (optional: for the invitation and password resets)</label>'
                 f'<input id="ne" type="email" name="email"><button>Create and invite</button></form></div>')
        ts = ts_report()
        body += f'<div class="card"><h2>Public address</h2>{self.ts_block(ts, csrf=csrf)}</div>'
        body += (f'<div class="card"><h2>Deezer (Octo-Fiesta)</h2><p>{"✓ An ARL is set." if has_arl() else "No ARL: music apps only search your library."}</p>'
                 f'<form method="post">{csrf}<input type="hidden" name="act" value="arl"><label for="ar">New ARL</label>'
                 f'<input id="ar" type="password" name="arl" autocomplete="off"><button>Save</button>'
                 + (f' <button class="ghost" name="clear" value="1">Remove</button>' if has_arl() else "") + '</form>'
                 '<p class="muted">A throwaway free account only. Never share it.</p></div>')
        gu, gp = gmail()
        body += (f'<div class="card"><h2>Email invitations</h2><p>{"✓ Sending from " + esc(gu) if gu and gp else "Off: invitations are shown for you to send."}</p>'
                 f'<form method="post">{csrf}<input type="hidden" name="act" value="email"><label for="gm">Gmail address</label>'
                 f'<input id="gm" type="email" name="gmail" value="{esc(gu)}"><label for="ga">App Password '
                 f'{"(leave empty to keep it)" if gp else ""}</label><input id="ga" type="password" name="apppass" autocomplete="off">'
                 f'<button>Save</button></form></div>')
        s = settings()
        chk = lambda k: " checked" if s[k] else ""
        if DESKTOP:
            body += (f'<div class="card"><h2>On a desktop PC</h2><p class="muted">Only for the Arch/Hyprland install, where '
                     f'Cloud Nine runs on demand.</p><form method="post">{csrf}<input type="hidden" name="act" value="desktop">'
                     f'<div class="row"><input id="fs" type="checkbox" name="feishin" value="1"{chk("feishin_autostart")}>'
                     f'<label for="fs">Start Cloud Nine when Feishin opens, stop it when Feishin closes</label></div>'
                     f'<div class="row" style="margin-top:8px"><input id="id" type="checkbox" name="idle" value="1"{chk("idle_sync")}>'
                     f'<label for="id">Sync playlists while the PC is idle (15 min)</label></div><button>Save</button></form></div>')
        stat = [("Navidrome (library)", up(ND, "/ping")), ("Octo-Fiesta (Deezer search)", up(OCTO, "/rest/ping?v=1.16&c=cn&f=json")),
                ("Downtify (playlists)", up(DT, "/api/server/info")), ("Tailscale (public address)", ts["state"] == "Running")]
        body += ('<div class="card"><h2>Status</h2>' + "".join(
            f'<p>{"<span class=ok>●</span>" if ok else "<span class=bad>●</span>"} {esc(n)}</p>' for n, ok in stat)
            + ('' if admin_pass() else
               f'<p class="bad">Downtify\'s admin password isn\'t known, so playlist accounts can\'t be prepared:</p>'
               f'<form method="post">{csrf}<input type="hidden" name="act" value="dtpass"><input type="password" name="pass" '
               f'placeholder="Downtify admin password"><button>Save</button></form>')
            + '<p><a class="btn ghost" href="/app/">Navidrome settings</a> <span class="muted">players and their quality, '
              'library scan, your own profile</span></p>'
            + ('<p class="muted">Logs: <code>docker logs cloudnine</code>. Back up the <code>/data</code> folder '
               '(with <code>secrets.env</code>) with your music.</p></div>' if IMAGE else
               '<p class="muted">Logs: <code>./cn logs navidrome</code> (or octo-fiesta, downtify, tailscale, portal) in the '
               'server folder. Back up <code>server/data</code> and <code>server/secrets.env</code> with your music.</p></div>'))
        return self.send(200, page("Admin", body, sess))


class Throttle:
    """5 wrong tries per name → wait a minute (Navidrome has its own limit too)."""
    def __init__(self):
        self.d = {}

    def ok(self, k):
        n, t = self.d.get(k.lower(), (0, 0))
        return n < 5 or time.time() - t > 60

    def fail(self, k):
        n, t = self.d.get(k.lower(), (0, 0))
        self.d[k.lower()] = (1 if time.time() - t > 60 else n + 1, time.time())

    def reset(self, k):
        self.d.pop(k.lower(), None)


THROTTLE = Throttle()


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def serve(port, mode):
    h = type(f"H_{mode}", (Handler,), {"mode": mode})
    Server(("0.0.0.0", port), h).serve_forever()


def main():
    global SESSIONS
    DATA.mkdir(parents=True, exist_ok=True)
    SESSIONS = Sessions()
    if not HDR:
        print("⚠ ND_REVERSEPROXYUSERHEADER is not set: Listen will ask for the Navidrome login again "
              "(re-run the installer to fix).", flush=True)
    if not settings()["setup_done"]:
        # an existing install (admin password in secrets.env and working): nothing to set up again
        pw = admin_pass()
        if pw and nd_login("admin", pw):
            save_settings(setup_done=True)
        else:
            print(f"✦ Setup code: {setup_code()}  (open http://<this machine>:{LAN_PORTS['main']}/_cn/setup)", flush=True)
    threading.Thread(target=serve, args=(4531, "dt"), daemon=True).start()
    print("Cloud Nine page on :4530 (Downtify front on :4531)", flush=True)
    serve(4530, "main")


if __name__ == "__main__":
    main()
