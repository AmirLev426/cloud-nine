#!/usr/bin/env python3
"""Cloud Nine page: one address, one login, setup and admin in the browser.

Sits in front of everything (Python standard library only, runs in python:3.13-alpine):
  :4530  the public address and http://<machine>:4533
         /            Cloud Nine home (Listen · Playlists · Admin)
         /_cn/...     sign in, setup wizard, admin page
         /welcome/    the invitation page
         /rest/...    music apps -> the Sources add-on when one is on -> Navidrome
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
import hashlib, hmac, html, http.client, http.cookies, http.server, json, os, re, secrets
import select, socket, socketserver, string, subprocess, sys, threading, time, urllib.error, urllib.parse
import io, platform, shutil, tarfile, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ND = ("127.0.0.1", 4533)
SRC_ADDR = ("127.0.0.1", 4534)                                # the Sources add-on, when one is on
DT = ("127.0.0.1", 8000)
APP = Path(os.environ.get("CN_APP", "/app"))                 # the repository (read-only)
DATA = Path(os.environ.get("CN_DATA", "/data"))              # portal state (settings, sessions)
SHARED = Path(os.environ.get("CN_SHARED", "/shared"))        # read by Tailscale and the sources slot
TS_SOCK = os.environ.get("CN_TS_SOCKET", "/var/run/tailscale/tailscaled.sock")
HDR = os.environ.get("ND_REVERSEPROXYUSERHEADER", "")
DESKTOP = os.environ.get("CN_EDITION") == "desktop"     # on-demand PC install: Feishin / idle-sync switches
IMAGE = os.environ.get("CN_EDITION") == "image"         # the one-container image (server/image)
LAN_PORTS = {"main": os.environ.get("ND_PORT", "4533"), "dt": os.environ.get("DT_PORT", "8000")}
USER_RE = re.compile(r"^[A-Za-z0-9._-]{2,32}$")
EMAIL_RE = re.compile(r"^[^\s@\"<>,;]+@[^\s@\"<>,;]+\.[A-Za-z]{2,}$")
HOST_RE = re.compile(r"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")
HOP = {"connection", "keep-alive", "proxy-connection", "transfer-encoding", "te", "trailer", "upgrade",
       "proxy-authenticate", "proxy-authorization"}
SESSION_DAYS = 30
STATIC = Path(__file__).resolve().parent / "static"            # the player, icons, cover placeholder
STATIC_RE = re.compile(r"^[a-z0-9-]+\.(js|css|svg|png|jpg|ico)$")
STATIC_TYPES = {".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
                ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon"}
MUSIC = Path(os.environ.get("CN_MUSIC", "/music"))           # the library (rw: cover.jpg, .lrc lyrics)
# Navidrome's "no cover" picture (a blue navidrome record): swapped for Cloud Nine's own placeholder
ND_PLACEHOLDERS = {"273a4dbd61dfbb0a12d5d8ffe780eb7a3d4d000bc9771c5411cc70ae4dfa8a1f"}
# Navidrome's own favicons, swapped for Cloud Nine's
ND_ICONS = {"/favicon.ico": "favicon.ico", "/app/favicon.ico": "favicon.ico", "/app/favicon-16x16.png": "icon-16.png",
            "/app/favicon-32x32.png": "icon-32.png", "/app/apple-touch-icon.png": "icon-180.png",
            "/app/android-chrome-192x192.png": "icon-192.png", "/app/android-chrome-512x512.png": "icon-512.png"}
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
    return {"setup_done": False, "feishin_autostart": True, "idle_sync": True, "gmail_user": "", "support_card": True,
            **_read(DATA / "settings.json", {})}


def terms_ok():
    """The host accepted the downloads notice (once, on the Cloud Nine page)."""
    return bool(settings().get("terms_ok"))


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
    """The email account that sends invitations: (address, password, server or "" to guess it from the address).
    Stored under the old Gmail names so older installs keep working; any provider works."""
    return (settings()["gmail_user"] or os.environ.get("GMAIL_USER", ""),
            secret("gmail_app_password") or os.environ.get("GMAIL_APP_PASSWORD", ""),
            settings().get("smtp_server", ""))


def smtp_env(gu, gp, server):
    return {"SMTP_USER": gu, "SMTP_PASSWORD": gp, "SMTP_SERVER": server}


def smtp_check(gu, gp, server):
    """'' when the sender can sign in with these, else the reason."""
    r = subprocess.run([sys.executable, "-I", "-B", str(APP / "scripts/music-invite.py"), "check"],
                       env={"PATH": os.environ.get("PATH", ""), **smtp_env(gu, gp, server)},
                       stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=60)
    return "" if r.returncode == 0 else (r.stderr.strip().splitlines() or ["Sign-in failed."])[-1]


SERVER_RE = re.compile(r"^[A-Za-z0-9.-]+(:\d{1,5})?$")


def _seal(key, data, nonce):
    """XOR bytes with a keystream from HMAC-SHA256(key, nonce|counter): seals and opens (only the cookie holder can)."""
    ks = b"".join(hmac.new(key.encode(), nonce + i.to_bytes(4, "big"), hashlib.sha256).digest()
                  for i in range(len(data) // 32 + 1))
    return bytes(a ^ b for a, b in zip(data, ks))


class Sessions:
    """Server-side sessions (data/portal/sessions.json, owner-only), so restarts don't sign people out.
    The file holds only sha256(cookie), and the password and Downtify cookie sealed with the cookie,
    so a copy of it neither signs anyone in nor shows a password."""
    SEALED = ("pw", "dt")

    def __init__(self):
        now, self.d, old = time.time(), {}, False
        for k, v in _read(DATA / "sessions.json", {}).items():
            if v.get("exp", 0) <= now:
                continue
            if "box" not in v:                              # older file: raw cookie as key, secrets in clear
                k, v, old = self._h(k), self._sealed(k, v), True
            self.d[k] = v
        if old:
            self._save()

    @staticmethod
    def _h(sid):
        return hashlib.sha256((sid or "").encode()).hexdigest()

    def _sealed(self, sid, rec):
        nonce = secrets.token_bytes(12)
        box = json.dumps({x: rec.get(x) or "" for x in self.SEALED}).encode()
        return {**{x: y for x, y in rec.items() if x not in self.SEALED}, "box": (nonce + _seal(sid, box, nonce)).hex()}

    def _save(self):
        _write(DATA / "sessions.json", self.d, private=True)

    def new(self, user, admin, dt_cookie="", pw=""):
        sid = secrets.token_urlsafe(32)
        with lock:
            self.d = {k: v for k, v in self.d.items() if v["exp"] > time.time()}     # forget expired ones
            self.d[self._h(sid)] = self._sealed(sid, {"user": user, "admin": admin, "exp": time.time() + SESSION_DAYS * 86400,
                                                      "csrf": secrets.token_urlsafe(16), "dt": dt_cookie, "pw": pw})   # pw: for the Apps view
            self._save()
        return sid

    def get(self, sid):
        s = self.d.get(self._h(sid))
        if not (s and s["exp"] > time.time()):
            return None
        raw = bytes.fromhex(s["box"])
        try:
            box = json.loads(_seal(sid, raw[12:], raw[:12]))
        except ValueError:
            return None
        return {**{x: y for x, y in s.items() if x != "box"}, **box}

    def drop(self, sid=None, user=None):
        with lock:
            h = self._h(sid) if sid else None
            for k in [k for k, v in self.d.items() if k == h or (user and v["user"] == user)]:
                del self.d[k]
            self._save()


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
    gu, gp, server = gmail()
    if not (gu and gp and email):
        return False
    env = {"PATH": os.environ.get("PATH", ""), "INVITE_PASS": pw, **smtp_env(gu, gp, server),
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
    _SUBSONIC.pop(user, None)        # the cached player login was made from the old password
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
    _SUBSONIC.pop(user, None)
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


# ── the Sources add-on (optional, Settings → Sources): fetched from the line the admin pastes, pinned by SHA-256 ──
# The line is "https://…/sources.json#sha256=<hash of that file>"; the manifest lists one archive per CPU with its own
# hash. Unpacked into SHARED/sources/<hash>/, then SHARED/sources/current names it; run/sources.sh runs it.
SOURCES = SHARED / "sources"
SRC_LINE_RE = re.compile(r"^(https://[^\s#]{8,400})#sha256=([0-9a-f]{64})$")
SRC = {"busy": False, "error": "", "up": False, "checked": 0.0}
ARCHES = {"x86_64": "x86_64", "amd64": "x86_64", "aarch64": "aarch64", "arm64": "aarch64"}


def _private_write(p, text):
    old = os.umask(0o077)
    try:
        tmp = p.with_suffix(".tmp"); tmp.write_text(text); os.replace(tmp, p)
    finally:
        os.umask(old)


def set_source_key(key):
    p = SHARED / "sources.key"
    if not key:
        try: p.unlink()
        except OSError: pass
        return
    _private_write(p, key + "\n")


def has_source_key():
    try:
        return (SHARED / "sources.key").stat().st_size > 0
    except OSError:
        return False


def source_current():
    try:
        v = (SOURCES / "current").read_text().strip()
    except OSError:
        return ""
    return v if re.fullmatch(r"[0-9a-f]{16}", v) and (SOURCES / v / "run").is_file() else ""


def sources_up():
    """Is an add-on on and answering? (checked at most every 10 s: /rest goes through it only then)"""
    now = time.time()
    if now - SRC["checked"] > 10:
        SRC["up"] = bool(source_current()) and up(SRC_ADDR, "/rest/ping?v=1.16&c=cn&f=json")
        SRC["checked"] = now
    return SRC["up"]


def install_source(line):
    """Download, check and unpack the add-on the line names. "" when done, else why not."""
    m = SRC_LINE_RE.match(line.strip())
    if not m:
        return "Paste the whole line from the add-on's release: https://…/sources.json#sha256=…"
    url, want = m.groups()
    st, raw = fetch(url, timeout=20, limit=65536)
    if st != 200:
        return f"Couldn't download the add-on's description (HTTP {st or 'no answer'})."
    if hashlib.sha256(raw).hexdigest() != want:
        return "The add-on's description doesn't match the line's sha256: refused. Check that you pasted the right line."
    try:
        man = json.loads(raw)
        f = man["files"][ARCHES.get(platform.machine().lower(), "?")]
        url2, want2 = str(f["url"]), str(f["sha256"]).lower()
    except (ValueError, KeyError, TypeError):
        return f"This add-on has no version for this machine ({platform.machine()})."
    if not re.match(r"^https://[^\s]{8,500}$", url2) or not re.fullmatch(r"[0-9a-f]{64}", want2):
        return "The add-on's description is malformed: refused."
    name = want2[:16]
    dest = SOURCES / name
    if not (dest / "run").is_file():
        st, blob = fetch(url2, timeout=600, limit=400 << 20)
        if st != 200:
            return f"Couldn't download the add-on (HTTP {st or 'no answer'})."
        if hashlib.sha256(blob).hexdigest() != want2:
            return "The add-on's files don't match their sha256: refused."
        tmp = SOURCES / (name + ".new")
        shutil.rmtree(tmp, ignore_errors=True)
        tmp.mkdir(parents=True)
        try:
            with tarfile.open(fileobj=io.BytesIO(blob), mode="r:gz") as t:
                t.extractall(tmp, filter="data")
        except (tarfile.TarError, OSError) as e:
            shutil.rmtree(tmp, ignore_errors=True)
            return f"The add-on couldn't be unpacked ({e})."
        if not (tmp / "run").is_file():
            shutil.rmtree(tmp, ignore_errors=True)
            return "That archive isn't a Cloud Nine add-on (no run file): refused."
        shutil.rmtree(dest, ignore_errors=True)
        os.replace(tmp, dest)
    _private_write(SOURCES / "current", name + "\n")
    for old in SOURCES.iterdir():
        if old.is_dir() and old.name != name:
            shutil.rmtree(old, ignore_errors=True)
    save_settings(sources={"line": line.strip(), "name": str(man.get("name", "Add-on"))[:80],
                           "version": str(man.get("version", ""))[:40]})
    SRC["checked"] = 0
    return ""


def remove_source():
    try:
        (SOURCES / "current").unlink()
    except OSError:
        pass
    if SOURCES.is_dir():
        for old in SOURCES.iterdir():
            if old.is_dir():
                shutil.rmtree(old, ignore_errors=True)
    save_settings(sources={})
    SRC["checked"] = 0


def source_job(line):
    SRC.update(busy=True, error="")
    try:
        SRC["error"] = install_source(line)
    except Exception as e:                      # never leave "busy" stuck
        SRC["error"] = f"Something went wrong: {e}"
    finally:
        SRC["busy"] = False


def migrate_source_key():
    """Older installs kept the Deezer ARL for the built-in Octo-Fiesta: keep it as the add-on's key."""
    if has_source_key():
        return
    old = SHARED / "deezer.arl"
    try:
        if old.stat().st_size > 0:
            set_source_key(old.read_text().strip()); old.unlink(); return
    except OSError:
        pass
    if os.environ.get("Deezer__Arl"):
        set_source_key(os.environ["Deezer__Arl"].strip())


TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def schedule_host():
    """What the machine's on-hours timer last reported (scripts/cn-schedule), if it ran in the last 3 minutes."""
    d = _read(DATA / "schedule-status.json", {})
    try:
        age = time.time() - time.mktime(time.strptime(d.get("at", ""), "%Y-%m-%dT%H:%M:%S"))
    except (ValueError, TypeError, OverflowError):
        return None
    return d if age < 180 else None


def set_ts_name(name):
    (SHARED / "ts-hostname").write_text(name + "\n")


# ── the player's helpers: Subsonic calls made by this program, synced playlists, lyrics, covers ──
def nd_sub(user, method, addr=ND, **params):
    """A Subsonic call to Navidrome as this user (server side). The 'subsonic-response' dict, or None."""
    a = subsonic_auth(user)
    if not a:
        return None
    q = urllib.parse.urlencode({**a, "v": "1.16.1", "c": "CloudNine", "f": "json", **params}, doseq=True)
    try:
        st, d, _ = http_json(addr, "GET", f"/rest/{method}?{q}", timeout=20)
    except OSError:
        return None
    d = (d or {}).get("subsonic-response") or {}
    return d if st == 200 and d.get("status") == "ok" else None


def fetch(url, timeout=15, limit=8 << 20):
    """GET a public URL (LRCLIB, Deezer): (status, bytes)."""
    req = urllib.request.Request(url, headers={"User-Agent": "CloudNine/1 (+https://github.com/AmirLev426/cloud-nine)"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read(limit)
    except urllib.error.HTTPError as e:
        return e.code, b""
    except (OSError, ValueError):
        return 0, b""


def nd_playlist_ids():
    """{playlist name: Navidrome id} for every playlist (synced ones are imported from Downtify's M3U files)."""
    try:
        st, d, _ = http_json(ND, "GET", "/api/playlist?_end=2000", headers=nd_as("admin"))
    except OSError:
        return {}
    return {x["name"]: x["id"] for x in d} if st == 200 and isinstance(d, list) else {}


def sync_list(sess):
    ck = sess.get("dt")
    if not ck:
        return {"ready": False}
    try:
        st, w, _ = dt_call("GET", "/api/monitor/playlists", cookie=ck)
        if st != 200 or not isinstance(w, list):
            return {"ready": False}
        _, jobs, _ = dt_call("GET", "/api/queue", cookie=ck)
        _, stats, _ = dt_call("GET", "/api/monitor/stats", cookie=ck)
        names = {int(u["id"]): u.get("username", "") for u in dt_users(ck)} if sess["admin"] else {}
    except (OSError, ValueError, KeyError):
        return {"ready": False}
    per = {x.get("id"): x for x in (stats or {}).get("watches", [])} if isinstance(stats, dict) else {}
    nd = nd_playlist_ids()
    jobs = jobs if isinstance(jobs, list) else []
    song = lambda j: j.get("song") or {}
    out = []
    for x in w:
        if x.get("kind") != "playlist":
            continue
        ws = per.get(x["id"]) or {}
        out.append({"id": x["id"], "name": x.get("name", ""), "url": x.get("url", ""), "source": x.get("source", ""),
                    "checked": x.get("last_checked"), "tracks": x.get("last_track_count") or 0,
                    "files": (ws.get("storage") or {}).get("files", 0), "failing": (ws.get("status") or {}).get("failing", 0),
                    "enabled": x.get("enabled", True), "owner": names.get(x.get("user_id"), ""),
                    "cover": f"pl-{nd[x['name']]}" if x.get("name") in nd else ""})
    q = {"waiting": sum(1 for j in jobs if j.get("status") == "queued"),
         "failed": sum(1 for j in jobs if j.get("status") in ("failed", "error")),
         "now": [{"title": song(j).get("name") or song(j).get("title") or "", "progress": round(float(j.get("progress") or 0)),
                  "artist": ", ".join(song(j).get("artists") or []) or song(j).get("artist") or ""}
                 for j in jobs if j.get("status") == "downloading"][:5]}
    return {"ready": True, "watches": out, "queue": q}


def sync_songs(sess, wid):
    """A synced playlist's songs, if this user can see that playlist in Downtify (admin-owned in Navidrome)."""
    ck = sess.get("dt")
    try:
        st, w, _ = dt_call("GET", "/api/monitor/playlists", cookie=ck) if ck else (401, None, None)
    except OSError:
        return None
    x = next((x for x in (w or []) if x.get("id") == wid), None) if st == 200 else None
    pid = nd_playlist_ids().get(x["name"]) if x else None
    d = nd_sub("admin", "getPlaylist", id=pid) if pid else None
    return d["playlist"] if d else None


LRC_MISS = {}          # song id -> when LRCLIB had nothing (asked again after a day)
_scan_at = [0.0]


def nd_scan_soon():
    """One quick Navidrome scan a few minutes after new files (lyrics, covers), however many there are."""
    with lock:
        if _scan_at[0] > time.time():
            return
        _scan_at[0] = time.time() + 300
    def later():
        time.sleep(300)
        nd_sub("admin", "startScan")
    threading.Thread(target=later, daemon=True).start()


def lrc_lines(text):
    out = []
    for line in text.splitlines():
        stamps = re.findall(r"\[(\d+):(\d+(?:\.\d+)?)\]", line)
        words = re.sub(r"\[[^\]]*\]", "", line).strip()
        out += [{"t": int((int(m) * 60 + float(sec)) * 1000), "l": words} for m, sec in stamps]
    return sorted(out, key=lambda x: x["t"])


def lyrics_for(user, sid):
    """{"synced": bool, "lines": [{"t": ms, "l": text}]} or {"lines": []}: Navidrome's (embedded or .lrc),
    else LRCLIB's, saved as an .lrc next to the song so every app gets them after the next scan."""
    ext = sid.startswith("ext-")
    if not ext:
        d = nd_sub(user, "getLyricsBySongId", id=sid)
        for ly in ((d or {}).get("lyricsList") or {}).get("structuredLyrics") or []:
            lines = [{"t": int(x.get("start") or 0), "l": x.get("value", "")} for x in ly.get("line") or []]
            if lines:
                return {"synced": bool(ly.get("synced")), "lines": lines, "source": "library"}
    if LRC_MISS.get(sid, 0) > time.time() - 86400:
        return {"lines": []}
    d = nd_sub(user, "getSong", addr=SRC_ADDR if ext and sources_up() else ND, id=sid)
    song = (d or {}).get("song") or {}
    if not song.get("title"):
        return {"lines": []}
    q = {"track_name": song["title"], "artist_name": song.get("artist", "")}
    st, raw = fetch("https://lrclib.net/api/get?" + urllib.parse.urlencode(
        {**q, "album_name": song.get("album", ""), "duration": int(song.get("duration") or 0)}))
    hit = None
    try:
        hit = json.loads(raw) if st == 200 else None
        if not hit:
            st, raw = fetch("https://lrclib.net/api/search?" + urllib.parse.urlencode(q))
            dur = song.get("duration") or 0
            rows = [r for r in (json.loads(raw) if st == 200 else []) if r.get("syncedLyrics") or r.get("plainLyrics")]
            rows = [r for r in rows if not dur or abs((r.get("duration") or dur) - dur) <= 3]
            hit = sorted(rows, key=lambda r: not r.get("syncedLyrics"))[0] if rows else None
    except (ValueError, TypeError, AttributeError):
        hit = None
    text = hit and (hit.get("syncedLyrics") or hit.get("plainLyrics") or "")
    if not text or hit.get("instrumental"):
        LRC_MISS[sid] = time.time()
        return {"lines": []}
    synced = bool(hit.get("syncedLyrics"))
    lines = lrc_lines(text) if synced else [{"t": 0, "l": x} for x in text.splitlines()]
    if not ext and song.get("path"):
        save_lrc(song["path"], text)
    return {"synced": synced, "lines": lines, "source": "LRCLIB"}


def save_lrc(rel, text):
    try:
        root = MUSIC.resolve()
        f = (root / rel).resolve().with_suffix(".lrc")
        if root in f.parents and f.parent.is_dir() and not f.exists() and os.access(f.parent, os.W_OK):
            f.write_text(text.strip() + "\n", encoding="utf-8")
            nd_scan_soon()
    except OSError:
        pass


_DZ = {}


def dz(path, ttl=21600):
    """Deezer's public API (no account), cached for 6 hours. A dict, or {}."""
    hit = _DZ.get(path)
    if hit and hit[1] > time.time():
        return hit[0]
    st, raw = fetch("https://api.deezer.com" + path, timeout=10)
    try:
        d = json.loads(raw) if st == 200 else {}
    except ValueError:
        d = {}
    if not isinstance(d, dict) or d.get("error"):
        d = {}
    with lock:
        if len(_DZ) > 2000:
            _DZ.clear()
        _DZ[path] = (d, time.time() + ttl)
    return d


def _norm(t):
    return re.sub(r"\s*[\(\[].*?[\)\]]", "", (t or "").casefold()).strip()


def dz_songs(user, tracks):
    """Deezer tracks as player songs: the library's own copy when there is one, else the Deezer song (playing it
    downloads it, through the Sources add-on)."""
    def one(t):
        al, ar = t.get("album") or {}, t.get("artist") or {}
        song = {"id": f"ext-deezer-song-{t['id']}", "title": t.get("title", ""), "artist": ar.get("name", ""),
                "artistId": f"ext-deezer-artist-{ar.get('id')}", "album": al.get("title", ""),
                "albumId": f"ext-deezer-album-{al.get('id')}", "coverArt": f"ext-deezer-album-{al.get('id')}",
                "duration": t.get("duration") or 0, "rank": t.get("rank") or 0}
        d = nd_sub(user, "search3", query=f'{t.get("title_short") or t.get("title", "")} {ar.get("name", "")}',
                   songCount=5, albumCount=0, artistCount=0)
        for x in ((d or {}).get("searchResult3") or {}).get("song") or []:
            if _norm(x.get("title")) == _norm(t.get("title_short") or t.get("title")) and \
                    _norm(ar.get("name")) in _norm(x.get("artist")):
                song.update({k: x[k] for k in ("id", "artistId", "albumId", "coverArt", "album", "starred") if x.get(k)})
                song["local"] = True
                break
        return song
    with ThreadPoolExecutor(6) as pool:                   # one library search per song: side by side
        return list(pool.map(one, [t for t in tracks if t.get("id")]))


def artist_extra(user, name, ext=""):
    """What Spotify shows on an artist page, from Deezer: fans, worldwide top songs, similar artists."""
    did = ext.rsplit("-", 1)[-1] if ext.startswith("ext-deezer-artist-") else ""
    if not did:
        rows = dz("/search/artist?" + urllib.parse.urlencode({"q": name, "limit": 5})).get("data") or []
        best = next((r for r in rows if _norm(r.get("name")) == _norm(name)), None)
        if not best:
            return {}
        did = str(best["id"])
    if not did.isdigit():
        return {}
    a = dz(f"/artist/{did}")
    top = dz(f"/artist/{did}/top?limit=10").get("data") or []
    rel = dz(f"/artist/{did}/related?limit=14").get("data") or []
    local = {}
    d = nd_sub(user, "getArtists")
    for ix in ((d or {}).get("artists") or {}).get("index") or []:
        for x in ix.get("artist") or []:
            local[_norm(x.get("name"))] = x
    similar = []
    for r in rel:
        mine = local.get(_norm(r.get("name")))
        similar.append({"id": mine["id"] if mine else f"ext-deezer-artist-{r['id']}", "name": r.get("name", ""),
                        "coverArt": (mine or {}).get("coverArt") or f"ext-deezer-artist-{r['id']}",
                        "fans": r.get("nb_fan") or 0, "local": bool(mine)})
    return {"deezer": did, "fans": a.get("nb_fan") or 0, "albums": a.get("nb_album") or 0,
            "link": a.get("link", ""), "top": dz_songs(user, top), "similar": similar}


def artist_radio(user, did):
    tracks = dz(f"/artist/{did}/radio?limit=40", ttl=1800).get("data") or [] if did.isdigit() else []
    return dz_songs(user, tracks[:40])


# ── discovery: your taste, radios (song, artist, genre) and new music ──
# Taste = favourites + most and recently played albums, weighted. Radios mix the library with Deezer (its artist radio,
# genre charts and related artists). Songs not in the library only when the Sources add-on is up (playing one adds it).
_TASTE, _DISC, _LOCAL = {}, {}, {}
DZ_GENRE_ALIAS = {"electronic": "electro", "electronica": "electro", "edm": "dance", "house": "dance", "techno": "electro",
                  "hip-hop": "rap/hip hop", "hip hop": "rap/hip hop", "rap": "rap/hip hop", "trap": "rap/hip hop",
                  "rnb": "r&b", "r&b": "r&b", "soul": "soul & funk", "funk": "soul & funk", "indie": "alternative",
                  "alternative rock": "alternative", "indie rock": "alternative", "heavy metal": "metal",
                  "soundtrack": "films/games", "classique": "classical", "variété française": "pop", "chanson": "pop"}


def dz_artist_id(name):
    """The Deezer id of an artist, by exact name, or ''."""
    if not name:
        return ""
    rows = dz("/search/artist?" + urllib.parse.urlencode({"q": name, "limit": 5})).get("data") or []
    best = next((r for r in rows if _norm(r.get("name")) == _norm(name)), None)
    if best:
        return str(best["id"])
    first = re.split(r"\s*(?:,|;|&|/| feat\.? | ft\.? | x | with )\s*", name, maxsplit=1, flags=re.I)[0]
    return dz_artist_id(first) if first and first != name else ""       # "A, B" or "A feat. B": the first one


def dz_genre_id(name):
    n = _norm(name)
    n = DZ_GENRE_ALIAS.get(n, n)
    for g in dz("/genre", ttl=86400).get("data") or []:
        gn = _norm(g.get("name"))
        if g.get("id") and (gn == n or n in gn.split("/") or gn in n):
            return g["id"]
    return 0


def local_artists(user):
    """The library's artists by normalised name (cached 10 minutes)."""
    hit = _LOCAL.get(user)
    if hit and hit[1] > time.time():
        return hit[0]
    out = {}
    for ix in (((nd_sub(user, "getArtists") or {}).get("artists") or {}).get("index") or []):
        for x in ix.get("artist") or []:
            out[_norm(x.get("name"))] = x
    _LOCAL[user] = (out, time.time() + 600)
    return out


def taste(user):
    """{artists: [{name, id, w}], genres: [{name, w, cover}]}, biggest first (cached 30 minutes)."""
    hit = _TASTE.get(user)
    if hit and hit[1] > time.time():
        return hit[0]
    arts, gens = {}, {}

    def add(artist, aid, w, genre=None, cover=None):
        if artist:
            k = _norm(artist)
            a = arts.setdefault(k, {"name": artist, "id": aid or "", "w": 0})
            a["w"] += w
            a["id"] = a["id"] or aid or ""
        for g in [x.strip() for x in re.split(r"[;/]", genre or "") if x.strip()][:2]:
            k = DZ_GENRE_ALIAS.get(_norm(g), _norm(g))        # Electro + Electronic, Rap + Hip-Hop: one mix
            e = gens.setdefault(k, {"name": g, "w": 0, "cover": "", "cw": 0, "names": {}})
            e["names"][g] = e["names"].get(g, 0) + w
            e["name"] = max(e["names"], key=e["names"].get)
            e["w"] += w
            if cover and w > e["cw"]:
                e["cover"], e["cw"] = cover, w
    st = (nd_sub(user, "getStarred2") or {}).get("starred2") or {}
    for x in st.get("song") or []:
        add(x.get("artist"), x.get("artistId"), 2, x.get("genre"), x.get("coverArt"))
    for x in st.get("album") or []:
        add(x.get("artist"), x.get("artistId"), 3, x.get("genre"), x.get("coverArt") or x.get("id"))
    for x in st.get("artist") or []:
        add(x.get("name"), x.get("id"), 4)
    for kind, w in (("frequent", 3), ("recent", 2)):
        for x in ((nd_sub(user, "getAlbumList2", type=kind, size=40) or {}).get("albumList2") or {}).get("album") or []:
            add(x.get("artist"), x.get("artistId"), w, x.get("genre"), x.get("coverArt") or x.get("id"))
    genres = sorted(gens.values(), key=lambda g: -g["w"])[:8]
    if len(genres) < 4:                                     # new listener: the library's biggest genres
        have = {g["name"].casefold() for g in genres}
        lib = sorted(((nd_sub(user, "getGenres") or {}).get("genres") or {}).get("genre") or [], key=lambda g: -(g.get("albumCount") or 0))
        for g in lib:
            if len(genres) >= 6:
                break
            if g.get("value") and g.get("albumCount") and g["value"].casefold() not in have:
                al = ((nd_sub(user, "getAlbumList2", type="byGenre", genre=g["value"], size=1) or {}).get("albumList2") or {}).get("album") or []
                genres.append({"name": g["value"], "w": 0, "cover": (al[0].get("coverArt") or al[0].get("id")) if al else "", "names": {g["value"]: 1}})
    out = {"artists": sorted(arts.values(), key=lambda a: -a["w"])[:12],
           "genres": [{"name": g["name"], "w": g["w"], "cover": g["cover"], "all": "|".join(g["names"])} for g in genres]}
    _TASTE[user] = (out, time.time() + 1800)
    return out


def _uniq(songs, skip=()):
    seen, out = set(skip), []
    for x in songs:
        if x.get("id") and x["id"] not in seen:
            seen.add(x["id"])
            out.append(x)
    return out


def _random_songs(user, size=40, **params):
    return ((nd_sub(user, "getRandomSongs", size=size, **params) or {}).get("randomSongs") or {}).get("song") or []


def radio(user, song="", artist="", genre="", did=""):
    """A radio: a list of player songs. From a song or artist (Deezer artist radio, then the library's songs of the
    same genre) or from a genre (library songs, your artists first, plus that genre's chart on Deezer)."""
    ext = sources_up()
    seed, name, g = "", "", genre
    if song:
        s = (nd_sub(user, "getSong", id=song) or {}).get("song") or {}
        seed, name, g = song, s.get("artist", ""), s.get("genre", "")
    elif artist:
        a = (nd_sub(user, "getArtist", id=artist) or {}).get("artist") or {}
        name = a.get("name", "")
        g = next((x.get("genre") for x in a.get("album") or [] if x.get("genre")), "")
    if genre:
        fav = {_norm(a["name"]): a["w"] for a in taste(user)["artists"]}
        names = [x for x in genre.split("|") if x][:4]          # a merged mix: "Electro|Electronic"
        genre = names[0] if names else genre
        pool = _uniq([x for n in names for x in _random_songs(user, 150 // max(1, len(names)), genre=n)])
        pool.sort(key=lambda x: -(secrets.randbelow(1000) / 1000 * (1 + fav.get(_norm(x.get("artist")), 0) / 4)))
        mine = pool[:40]
        new = []
        gid = dz_genre_id(genre)
        if gid and ext:
            chart = dz(f"/chart/{gid}/tracks?limit=30", ttl=3600).get("data") or []
            new = [x for x in dz_songs(user, chart) if not x.get("local")][:14]
        out = []
        while mine or new:                                  # three of yours, then one new
            out += mine[:3]
            mine = mine[3:]
            if new:
                out.append(new.pop(0))
        return _uniq(out)[:50]
    did = did if did.isdigit() else dz_artist_id(name)
    tracks = dz(f"/artist/{did}/radio?limit=40", ttl=1800).get("data") or [] if did else []
    out = [x for x in dz_songs(user, tracks) if ext or x.get("local")]
    if len(out) < 25 and g:
        out += _random_songs(user, 30, genre=g)
    if len(out) < 25:
        out += _random_songs(user, 30)
    return _uniq(out, {seed})[:50]


def discover(user):
    """New for you: artists like yours that aren't in the library (with a few songs, when the Sources add-on is up),
    and library artists like yours that you don't play yet. Cached 1 hour."""
    hit = _DISC.get(user)
    if hit and hit[1] > time.time():
        return hit[0]
    t, local, ext = taste(user), local_artists(user), sources_up()
    mine = {_norm(a["name"]) for a in t["artists"]}
    new, again, seen = [], [], set(mine)
    for a in t["artists"][:6]:
        did = dz_artist_id(a["name"])
        for r in (dz(f"/artist/{did}/related?limit=10").get("data") or []) if did else []:
            n = _norm(r.get("name"))
            if not n or n in seen:
                continue
            seen.add(n)
            if n in local:
                x = local[n]
                again.append({"id": x["id"], "name": x.get("name", ""), "coverArt": x.get("coverArt") or x["id"],
                              "albumCount": x.get("albumCount"), "because": a["name"]})
            elif ext:
                new.append({"id": f"ext-deezer-artist-{r['id']}", "name": r.get("name", ""), "coverArt": f"ext-deezer-artist-{r['id']}",
                            "fans": r.get("nb_fan") or 0, "because": a["name"], "dz": r["id"]})
    songs = []
    if ext:
        tracks = []
        for a in new[:10]:
            tracks += (dz(f"/artist/{a['dz']}/top?limit=2").get("data") or [])[:2]
        songs = [x for x in dz_songs(user, tracks) if not x.get("local")]
    for a in again[:8]:                                     # and a few songs of the library artists you don't play yet
        songs += [x for x in (((nd_sub(user, "search3", query=a["name"], songCount=6, albumCount=0, artistCount=0) or {})
                               .get("searchResult3") or {}).get("song") or []) if x.get("artistId") == a["id"]][:3]
    for a in new:
        a.pop("dz", None)
    out = {"artists": new[:14], "again": again[:14], "songs": _uniq(songs)[:40], "sources": ext}
    _DISC[user] = (out, time.time() + 3600)
    return out


# ── import from other services: liked songs, artists, albums, playlists ──
# Deezer: a public profile, read here (no account, no key). Spotify: the user's "Download your data" file. Anything
# else: a CSV (TuneMyMusic, Soundiiz, Exportify, YouTube Music Takeout…). The browser reads files and sends the list.
# Songs missing from the library are downloaded once (Downtify); favourites are starred and playlists built as the
# songs arrive. A job's item: {k: song|album|artist, t: title, a: artist, u: link to download, f: find it on Deezer,
# id: library id once found, tries: downloads asked}.
IMPORTS = DATA / "imports.json"         # {user: job}
IMPORT_DAYS, IMPORT_CAP, IMPORT_LIST_CAP = 7, 5000, 20000
_imp_lock = threading.Lock()
_imp_running = set()                    # users whose pass is running (one at a time each)
SP_ID = re.compile(r"^[A-Za-z0-9]{22}$")


def dz_profile_id(text):
    """A Deezer profile link (or short share link, or bare number) -> its user id, or ''."""
    text = (text or "").strip()[:300]
    if text.isdigit():
        return text
    pat = r"deezer\.com/(?:[a-z]{2}(?:-[a-z]{2})?/)?profile/(\d+)"
    m = re.search(pat, text)
    if m:
        return m.group(1)
    if re.match(r"^https://(link\.deezer\.com|deezer\.page\.link)/[\w/-]+$", text):    # the app's share links
        try:
            req = urllib.request.Request(text, headers={"User-Agent": "CloudNine/1"})
            with urllib.request.urlopen(req, timeout=10) as r:
                m = re.search(pat, r.geturl())
                return m.group(1) if m else ""
        except (OSError, ValueError):
            return ""
    return ""


def dz_list(path, cap=IMPORT_CAP):
    """Every item of a paged Deezer list (up to cap), or None when Deezer refuses (private profile)."""
    out = []
    while len(out) < cap:
        st, raw = fetch(f"https://api.deezer.com{path}{'&' if '?' in path else '?'}index={len(out)}&limit=100", timeout=15)
        try:
            d = json.loads(raw) if st == 200 else None
        except ValueError:
            d = None
        if not isinstance(d, dict) or d.get("error"):
            return None if not out else out
        page = d.get("data") or []
        out += page
        if not page or len(out) >= int(d.get("total") or 0):
            break
    return out[:cap]


def dz_import_preview(pid):
    st, raw = fetch(f"https://api.deezer.com/user/{pid}", timeout=10)
    try:
        u = json.loads(raw) if st == 200 else {}
    except ValueError:
        u = {}
    if not isinstance(u, dict) or not u.get("id"):
        return {"error": "No Deezer profile with that link."}
    pls = dz_list(f"/user/{pid}/playlists")
    if pls is None:
        return {"error": "That Deezer profile is private. In Deezer: Settings → Privacy → turn off “Private profile”, then try again."}
    def total(kind):
        _, raw = fetch(f"https://api.deezer.com/user/{pid}/{kind}?limit=1", timeout=10)
        try:
            return int(json.loads(raw).get("total") or 0)
        except (ValueError, AttributeError, TypeError):
            return 0
    return {"id": pid, "name": u.get("name", ""),
            "liked": total("tracks"), "artists": total("artists"), "albums": total("albums"),
            "playlists": [{"id": p["id"], "title": p.get("title", ""), "tracks": p.get("nb_tracks") or 0,
                           "loved": bool(p.get("is_loved_track")), "mine": (p.get("creator") or {}).get("id") == u["id"]}
                          for p in pls if p.get("id")]}


def _same_artist(want, got):
    want, got = _norm(want), _norm(got)
    return bool(want and got) and (want == got or want in got or got in want)


def lib_match(user, it):
    """The library's id for an import item, or None."""
    k, t, a = it["k"], it.get("t", ""), it.get("a", "")
    n = {"song": "songCount", "album": "albumCount", "artist": "artistCount"}
    d = nd_sub(user, "search3", query=(t if k == "artist" else f"{_norm(t)} {a}")[:200],
               **{c: (8 if c == n[k] else 0) for c in n.values()})
    for x in ((d or {}).get("searchResult3") or {}).get(k) or []:
        if k == "artist" and _norm(x.get("name")) == _norm(t):
            return x["id"]
        if k == "album" and _norm(x.get("name")) == _norm(t) and _same_artist(a, x.get("artist")):
            return x["id"]
        if k == "song" and _norm(x.get("title")) == _norm(t) and _same_artist(a, x.get("artist")):
            return x["id"]
    return None


def dz_find_song(t, a):
    """A song's Deezer link from its title and artist (for lists that have no links), or ''."""
    a = re.split(r"\s*[,;&]\s*|\s+feat\.?\s+", a or "")[0]          # the main artist only
    q = urllib.parse.quote(f'artist:"{a}" track:"{_norm(t)}"' if a else t)
    for x in dz(f"/search?q={q}&limit=5").get("data") or []:
        if _norm(x.get("title_short") or x.get("title")) == _norm(t) and (not a or _same_artist(a, (x.get("artist") or {}).get("name"))):
            return x.get("link") or f"https://www.deezer.com/track/{x['id']}"
    return ""


def dt_get_song(url):
    """Have Downtify download one song (as its admin: works however long the import takes). Waits for it."""
    adm = dt_admin()
    if not adm:
        return False
    try:
        st, _, _ = http_json(DT, "POST", "/api/download/url?" + urllib.parse.urlencode({"url": url}),
                             {"skip_if_in_library": True}, {**DT_ORIGIN, "Cookie": f"downtify_session={adm}"}, timeout=900)
    except OSError:
        return False
    return st == 200


def _find(user, it):
    """Look for an item in the library; a song that isn't there is downloaded once, then looked for again."""
    if it.get("id"):
        return it["id"]
    i = lib_match(user, it)
    if not i and it["k"] == "song" and it.get("tries", 0) < 3:     # YouTube often fails once: try again next pass
        it["tries"] = it.get("tries", 0) + 1
        url = it.get("u") or (dz_find_song(it.get("t", ""), it.get("a", "")) if it.get("f") else "")
        if url and dt_get_song(url):
            nd_sub("admin", "startScan")                            # Navidrome sees the new file after a scan
            for _ in range(10):
                time.sleep(3)
                if (i := lib_match(user, it)):
                    break
    if i:
        it["id"] = i
    return i


def import_pass(user):
    """Star whatever of this user's import is in the library now and fill its playlists; the rest waits."""
    with _imp_lock:
        if user in _imp_running:
            return
        _imp_running.add(user)
        job = _read(IMPORTS, {}).get(user)
    try:
        while job and _imp_busy(job):
            _import_pass(user, job)
            nxt = _read(IMPORTS, {}).get(user)                 # a new import started meanwhile: do it now
            job = nxt if nxt and nxt.get("started") != job["started"] else None
    finally:
        with _imp_lock:
            _imp_running.discard(user)


def _save_job(user, job):
    """Write this job back, unless a newer import replaced it. False when it was replaced."""
    with _imp_lock:
        jobs = _read(IMPORTS, {})
        if (jobs.get(user) or {}).get("started") != job["started"]:
            return False
        job["checked"] = time.time()
        jobs[user] = job
        _write(IMPORTS, jobs, private=True)
        return True


def _fill_list(user, l):
    """Create or update the user's own playlist with the songs found so far, in order."""
    ids = [i["id"] for i in l["items"] if i.get("id")]
    if not l.get("id"):
        if not ids:
            return
        d = nd_sub(user, "createPlaylist", name=l["name"][:200], songId=ids)
        l["id"] = ((d or {}).get("playlist") or {}).get("id")
        l["n"] = len(ids) if l["id"] else 0
    elif len(ids) != l.get("n"):
        if nd_sub(user, "createPlaylist", playlistId=l["id"], songId=ids) is None:   # replaces its songs
            l["gone"] = True                       # deleted meanwhile: leave it alone
        l["n"] = len(ids)


def _import_pass(user, job):
    for n, it in enumerate(job.get("pending", [])):
        _find(user, it)
        if n % 25 == 24 and not _save_job(user, job):
            return
    for l in job.get("lists", []):
        if l.get("gone"):
            continue
        for n, it in enumerate(l["items"]):
            _find(user, it)
            if n % 25 == 24:
                _fill_list(user, l)
                if not _save_job(user, job):
                    return
        _fill_list(user, l)
    left = []
    for k, p in (("song", "id"), ("album", "albumId"), ("artist", "artistId")):
        items = [it for it in job.get("pending", []) if it["k"] == k and it.get("id")]
        ids = [it["id"] for it in items]
        if all(nd_sub(user, "star", **{p: ids[n:n + 100]}) is not None for n in range(0, len(ids), 100)):
            job["starred"][k] = job["starred"].get(k, 0) + len(ids)
        else:                               # Navidrome not answering: star them next pass
            left += items
    job["pending"] = left + [it for it in job.get("pending", []) if not it.get("id")]
    job["lists"] = [l for l in job.get("lists", []) if not l.get("gone")]
    _save_job(user, job)


def _import_thread(user):
    def run():
        try:
            import_pass(user)
        except Exception as e:              # never let one bad pass stop the others
            print(f"import pass for {user}: {e!r}", flush=True)
    threading.Thread(target=run, daemon=True).start()


def import_watch():
    """Every 15 minutes, until each import is complete or a week old: star what has downloaded since."""
    while True:
        for user, job in _read(IMPORTS, {}).items():
            if time.time() < job.get("until", 0):
                _import_thread(user)
        time.sleep(900)


def import_status(user):
    job = _read(IMPORTS, {}).get(user)
    if not job:
        return {}
    by = lambda k: sum(1 for it in job.get("pending", []) if it["k"] == k)
    lists = job.get("lists", [])
    return {"name": job.get("name", ""), "source": job.get("source", ""), "started": job["started"], "checked": job.get("checked"),
            "active": time.time() < job.get("until", 0) and _imp_busy(job), "starred": job["starred"],
            "waiting": {"song": by("song"), "album": by("album"), "artist": by("artist")}, "synced": job.get("synced", []),
            "lists": [{"name": l["name"], "found": sum(1 for i in l["items"] if i.get("id")), "total": len(l["items"]), "id": l.get("id")}
                      for l in lists]}


def _imp_busy(job):
    return bool(job.get("pending")) or any(not all(i.get("id") for i in l["items"]) for l in job.get("lists", []))


def _clean(v, n=200):
    return str(v or "").strip()[:n]


def _items(rows, k, cap):
    """Import items from the browser's list ({t, a, id?}); Spotify and YouTube ids become download links."""
    out = []
    for r in (rows if isinstance(rows, list) else [])[:cap]:
        if not isinstance(r, dict) or not _clean(r.get("t")):
            continue
        it = {"k": k, "t": _clean(r.get("t"))}
        if k != "artist":
            it["a"] = _clean(r.get("a"))
        if k == "song":
            sid = str(r.get("id") or "")
            if SP_ID.match(sid):
                it["u"] = f"https://open.spotify.com/track/{sid}"
            elif re.match(r"^[\w-]{11}$", sid):                         # a YouTube video id (YouTube Music Takeout)
                it["u"] = f"https://music.youtube.com/watch?v={sid}"
            else:
                it["f"] = True
        out.append(it)
    return out


def import_start(sess, body):
    """Start an import: Deezer (read here from the profile) or a list the browser read from a file."""
    user, src = sess["user"], body.get("source", "deezer")
    synced, pending, lists = [], [], []
    if src == "deezer":
        pid = dz_profile_id(str(body.get("profile", "")))
        if not pid:
            return {"error": "Paste your Deezer profile link (deezer.com/profile/…)."}, 400
        pv = dz_import_preview(pid)
        if pv.get("error"):
            return pv, 400
        name = pv["name"]
        want = {int(x) for x in body.get("playlists") or [] if str(x).isdigit()}
        # liked songs are downloaded one by one, not synced: everyone's is called "Coups de cœur" / "Loved Tracks"
        pls = [p for p in pv["playlists"] if p["id"] in want and not p["loved"]]
        if pls and not sess.get("dt"):
            return {"error": "Playlists aren't ready for your account yet: sign out and in again."}, 409
        taken = {n.casefold() for n in nd_playlist_ids()}
        try:
            _, w, _ = dt_call("GET", "/api/monitor/playlists", cookie=dt_admin())
            taken |= {str(x.get("name", "")).casefold() for x in w or []}
        except (OSError, AttributeError):
            pass
        for p in pls:
            if p["title"].strip().casefold() in taken:     # two synced playlists with one name would share one file
                synced.append({"title": p["title"], "ok": False, "note": "a playlist with this name already exists: rename it in Deezer"})
                continue
            taken.add(p["title"].strip().casefold())
            try:
                st, d, _ = dt_call("POST", "/api/monitor/playlists",
                                   {"url": f"https://www.deezer.com/playlist/{p['id']}", "interval_minutes": 60}, sess["dt"])
            except OSError:
                st, d = 0, None
            det = (d or {}).get("detail") if isinstance(d, dict) else ""
            synced.append({"title": p["title"], "ok": st in (200, 409),
                           "note": "already synced" if st == 409 else "" if st == 200 else (det if isinstance(det, str) else "") or "failed"})
        if body.get("liked"):
            pending += [{"k": "song", "t": t.get("title_short") or t.get("title", ""), "a": (t.get("artist") or {}).get("name", ""),
                         "u": f"https://www.deezer.com/track/{t['id']}"} for t in dz_list(f"/user/{pid}/tracks") or [] if t.get("id")]
        if body.get("albums"):
            pending += [{"k": "album", "t": a.get("title", ""), "a": (a.get("artist") or {}).get("name", "")}
                        for a in dz_list(f"/user/{pid}/albums") or []]
        if body.get("artists"):
            pending += [{"k": "artist", "t": a.get("name", "")} for a in dz_list(f"/user/{pid}/artists") or []]
        pending = [it for it in pending if it["t"]]
    elif src in ("spotify", "file"):
        sp = src == "spotify"
        name = "Spotify" if sp else _clean(body.get("name"), 80) or "a file"
        pending = (_items(body.get("liked"), "song", IMPORT_CAP) + _items(body.get("albums"), "album", IMPORT_CAP)
                   + _items(body.get("artists"), "artist", IMPORT_CAP))
        budget = IMPORT_LIST_CAP
        for p in (body.get("playlists") if isinstance(body.get("playlists"), list) else [])[:300]:
            if not isinstance(p, dict) or not _clean(p.get("name")) or budget <= 0:
                continue
            items = _items(p.get("items"), "song", budget)
            budget -= len(items)
            if items:
                lists.append({"name": _clean(p["name"]), "items": items})
        if not pending and not lists:
            return {"error": "Nothing to import in that file."}, 400
    else:
        return {"error": "Unknown source."}, 400
    job = {"source": src, "name": name, "started": time.time(), "until": time.time() + IMPORT_DAYS * 86400,
           "pending": pending, "lists": lists, "synced": synced, "starred": {"song": 0, "album": 0, "artist": 0}}
    with _imp_lock:
        jobs = _read(IMPORTS, {})
        prev = jobs.get(user)
        if prev and time.time() < prev.get("until", 0):        # the last import's unfinished part carries on
            job["pending"] += prev.get("pending", [])
            job["lists"] = [l for l in prev.get("lists", []) if not all(i.get("id") for i in l["items"])] + job["lists"]
        jobs[user] = job
        _write(IMPORTS, jobs, private=True)
    _import_thread(user)
    return {"ok": True, "synced": synced, "queued": len(pending), "lists": len(lists),
            "songs": len(pending) + sum(len(l["items"]) for l in lists)}, 200


# ── supporting artists: where to pay them (Bandcamp, own shop, Patreon…), from MusicBrainz, cached a month ──
SUPPORT_TTL = 30 * 86400
_MB = {"last": 0.0}
_mb_lock = threading.Lock()
SUPPORT_ORDER = {"bandcamp": 0, "purchase for download": 1, "patronage": 2, "purchase for mail-order": 3,
                 "official homepage": 4}
HOST_LABELS = (("bandcamp.com", "Bandcamp"), ("patreon.com", "Patreon"), ("ko-fi.com", "Ko-fi"),
               ("buymeacoffee.com", "Buy Me a Coffee"), ("liberapay.com", "Liberapay"), ("qobuz.com", "Qobuz"),
               ("apple.com", "iTunes"), ("7digital.com", "7digital"), ("amazon.", "Amazon"),
               ("discogs.com", "Discogs"), ("shop", "Shop"), ("store", "Shop"), ("merch", "Merch"))


def mb(path):
    """MusicBrainz (1 request per second, as they ask). A dict, or None when it couldn't be reached."""
    with _mb_lock:
        wait = _MB["last"] + 1.1 - time.time()
        if wait > 0:
            time.sleep(wait)
        _MB["last"] = time.time()
    st, raw = fetch("https://musicbrainz.org/ws/2/" + path, timeout=10)
    try:
        d = json.loads(raw) if st == 200 else None
    except ValueError:
        d = None
    return d if isinstance(d, dict) else None


def link_label(url, kind=""):
    host = (urllib.parse.urlsplit(url).hostname or "").lower()
    for k, n in HOST_LABELS:
        if k in host:
            return n
    return {"patronage": "Support directly", "purchase for download": "Buy music",
            "purchase for mail-order": "Records & merch", "official homepage": "Official site"}.get(kind, "Website")


def _mb_links(user, name, aid):
    """([links], reached MusicBrainz?). Uses the MusicBrainz ID from the files' tags when there is one; else a name
    search, kept only when exactly one artist has that exact name (a wrong artist's shop is worse than none)."""
    mbid = ""
    if aid and not aid.startswith("ext-"):
        d = nd_sub(user, "getArtistInfo2", id=aid, count=0)
        mbid = ((d or {}).get("artistInfo2") or {}).get("musicBrainzId") or ""
    if not re.fullmatch(r"[0-9a-f-]{36}", mbid):
        q = 'artist:"' + name.replace("\\", " ").replace('"', " ") + '"'
        d = mb("artist?" + urllib.parse.urlencode({"query": q, "fmt": "json", "limit": 10}))
        if d is None:
            return [], False
        exact = [a for a in d.get("artists") or [] if a.get("score", 0) >= 90 and _norm(a.get("name")) == _norm(name)]
        if len(exact) != 1:
            return [], True
        mbid = exact[0].get("id", "")
        if not re.fullmatch(r"[0-9a-f-]{36}", mbid):
            return [], True
    d = mb(f"artist/{mbid}?inc=url-rels&fmt=json")
    if d is None:
        return [], False
    rels = sorted((r for r in d.get("relations") or [] if r.get("type") in SUPPORT_ORDER and not r.get("ended")),
                  key=lambda r: SUPPORT_ORDER[r["type"]])
    out, seen = [], set()
    for r in rels:
        url = (r.get("url") or {}).get("resource") or ""
        label = link_label(url, r["type"])
        if not re.match(r"^https?://[^\s]+$", url) or label in seen:      # one link per shop (iTunes twice, …)
            continue
        seen.add(label)
        out.append({"kind": "bandcamp" if label == "Bandcamp" else r["type"].split()[0], "label": label, "url": url})
        if len(out) >= 5:
            break
    return out, True


def support_links(user, name, aid=""):
    """Where to support this artist: the admin's own links if set, else MusicBrainz's; always ends with a Bandcamp
    search when no Bandcamp page is known."""
    key = _norm(name)
    if not key:
        return {"links": []}
    own = _read(DATA / "support-links.json", {}).get(key)
    if own:
        return {"links": own, "own": True}
    hit = _read(DATA / "support-cache.json", {}).get(key)
    if hit and hit.get("until", 0) > time.time():
        links = hit.get("links") or []
    else:
        links, reached = _mb_links(user, name, aid)
        with lock:
            cache = _read(DATA / "support-cache.json", {})
            if len(cache) > 5000:
                cache = {}
            cache[key] = {"links": links, "until": time.time() + (SUPPORT_TTL if reached else 86400)}
            _write(DATA / "support-cache.json", cache)
    if not any(x.get("kind") == "bandcamp" for x in links):
        links = links + [{"kind": "search", "label": "Find on Bandcamp",
                          "url": "https://bandcamp.com/search?" + urllib.parse.urlencode({"q": name, "item_type": "b"})}]
    return {"links": links}


def set_support_links(name, text):
    """Admin: this artist's links, one per line (empty: back to MusicBrainz's)."""
    key = _norm(name)
    if not key:
        return "Type the artist's name."
    urls = [u.strip() for u in (text or "").split() if u.strip()]
    if any(not re.match(r"^https://[^\s<>\"']{4,400}$", u) for u in urls):
        return "Only https:// links, one per line. Nothing changed."
    with lock:
        d = _read(DATA / "support-links.json", {})
        if urls:
            d[key] = [{"kind": "bandcamp" if link_label(u) == "Bandcamp" else "own", "label": link_label(u), "url": u,
                       "artist": name.strip()[:200]} for u in urls[:6]]
        else:
            d.pop(key, None)
        _write(DATA / "support-links.json", d)
    return f"Links for {name.strip()} saved." if urls else f"{name.strip()} is back to the links found by itself."

COVERS = {"running": False, "checked": 0, "missing": [], "found": 0, "at": 0, "tried": set()}


def covers_missing():
    """Albums Navidrome has no picture for: [{id, name, artist}]."""
    try:
        st, d, _ = http_json(ND, "GET", "/api/album?_end=20000", headers=nd_as("admin"), timeout=60)
    except OSError:
        return []
    return [{"id": a["id"], "name": a.get("name", ""), "artist": a.get("albumArtist", "")}
            for a in (d if st == 200 and isinstance(d, list) else []) if not a.get("imageHash")]


def covers_fix(force=False):
    """Find a cover on Deezer for every album without one, saved as cover.jpg in the album's folder."""
    with lock:
        if COVERS["running"]:
            return
        COVERS["running"] = True
    try:
        miss = covers_missing()
        found = 0
        for a in miss:
            if a["id"] in COVERS["tried"] and not force:
                continue
            COVERS["tried"].add(a["id"])
            if a["name"].startswith("[Unknown") or not a["artist"] or a["artist"].startswith("[Unknown"):
                continue                       # untagged files: nothing to look up
            d = nd_sub("admin", "getAlbum", id=a["id"])
            songs = ((d or {}).get("album") or {}).get("song") or []
            folder = (MUSIC / songs[0]["path"]).parent if songs and songs[0].get("path") else None
            try:
                root = MUSIC.resolve()
                if not folder or root not in folder.resolve().parents or not folder.is_dir() or \
                        any((folder / n).exists() for n in ("cover.jpg", "cover.png", "folder.jpg")):
                    continue
            except OSError:
                continue
            st, raw = fetch("https://api.deezer.com/search/album?" + urllib.parse.urlencode(
                {"q": f'artist:"{a["artist"]}" album:"{a["name"]}"', "limit": 3}))
            try:
                rows = (json.loads(raw).get("data") or []) if st == 200 else []
            except ValueError:
                rows = []
            url = next((r.get("cover_xl") for r in rows if r.get("cover_xl")), "")
            st, img = fetch(url) if url.startswith("https://") else (0, b"")
            if st == 200 and img[:3] == b"\xff\xd8\xff":
                try:
                    (folder / "cover.jpg").write_bytes(img); found += 1
                except OSError:
                    pass
        if found:
            nd_scan_soon()
        COVERS.update(checked=len(miss), found=COVERS["found"] + found, at=time.time(),
                      missing=miss[:200])
    finally:
        COVERS["running"] = False


def covers_watch():
    """After each sync: new albums without a picture get one (checked every 30 minutes)."""
    time.sleep(120)
    while True:
        try:
            if settings()["setup_done"]:
                covers_fix()
        except Exception as e:          # never let the watcher die
            print("covers:", e, flush=True)
        time.sleep(1800)


# ───────────────────────── pages ─────────────────────────
CSS = """
@font-face{font-family:"CN Display";font-weight:800;font-stretch:75%;font-display:swap;src:url(/welcome/assets/fonts/bricolage-display.woff2) format("woff2")}
@font-face{font-family:"CN Body";font-weight:400;font-display:swap;src:url(/welcome/assets/fonts/atkinson-400.woff2) format("woff2")}
@font-face{font-family:"CN Body";font-weight:700;font-display:swap;src:url(/welcome/assets/fonts/atkinson-700.woff2) format("woff2")}
:root{--bg:#e6efe4;--sky1:#e6efe4;--sky2:#e6efe4;--card:#f5f9f3;--ink:#1f2b24;--muted:#3c4b42;--gold:#2b3fd6;
--deep:#1f2fb0;--line:#c9d8c6;--ok:#2f7d4f;--bad:#a8402f;--field:#fff;--sky:#7fc8e8;--edge:#1f2b24;--shadow:#1f2b24;
--hover:#1f2fb0;--tint:rgba(43,63,214,.10);--tint2:rgba(43,63,214,.18);--display:"CN Display",Impact,"Arial Narrow",sans-serif;
--body:"CN Body",system-ui,sans-serif;--hard:6px 6px 0 var(--shadow);--hard-s:4px 4px 0 var(--shadow)}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#141b17;--sky1:#141b17;--sky2:#141b17;
--card:#1f2b24;--ink:#e6efe4;--muted:#a9bba9;--gold:#3d52e8;--deep:#9fd6ee;--line:#34453a;--ok:#6fc28f;--bad:#e58b78;
--field:#18211c;--hover:#2f44d0;--edge:#4a5e51;--shadow:#050806;--tint:rgba(127,200,232,.10);--tint2:rgba(127,200,232,.18)}}
*{box-sizing:border-box}html{color-scheme:light dark}
body{margin:0;min-height:100vh;font:17px/1.55 var(--body);color:var(--ink);background:var(--bg)}
main{max-width:720px;margin:0 auto;padding:20px 16px 64px}
header{display:flex;align-items:center;justify-content:space-between;gap:12px;color:var(--ink);margin:0 0 22px;
padding-bottom:14px;border-bottom:2px solid var(--edge)}
header a{color:var(--ink)}.brand{font:800 30px/1 var(--display);letter-spacing:-.01em;text-decoration:none;white-space:nowrap;
display:inline-flex;align-items:center;gap:10px;color:var(--ink)}
.skip{position:absolute;left:12px;top:-60px;background:var(--ink);color:var(--bg);padding:10px 16px;border-radius:10px;font-weight:700}
.skip:focus{top:10px}:focus-visible{outline:3px solid var(--gold);outline-offset:2px}
.back{display:inline-block;margin:-6px 0 14px;color:var(--ink);text-decoration:none;font-weight:700;padding:6px 14px 6px 10px;
border-radius:10px;border:2px solid var(--edge);background:var(--card)}.back:hover{background:var(--field)}
@media (max-width:440px){.brand{font-size:25px}header .row>span{display:none}}
.card{background:var(--card);border:2px solid var(--edge);border-radius:16px;padding:22px;margin:0 0 22px;box-shadow:var(--hard)}
h1,h2,h3{font-family:var(--display);font-weight:800;font-stretch:75%;color:var(--ink);letter-spacing:-.01em;line-height:1.05;margin:0 0 12px}
h1{font-size:clamp(34px,5vw,48px)}h2{font-size:26px}
p{margin:0 0 12px}.muted{color:var(--muted);font-size:15px}
label{display:block;font-weight:700;margin:12px 0 4px}
input[type=text],input[type=password],input[type=email]{width:100%;padding:11px 12px;border:2px solid var(--line);
border-radius:10px;background:var(--field);color:var(--ink);font:inherit}
input[type=text]:focus,input[type=password]:focus,input[type=email]:focus{border-color:var(--edge);outline:0}
button,.btn{display:inline-block;margin-top:14px;padding:10px 18px;border:2px solid var(--edge);border-radius:12px;background:var(--gold);
color:#fff;font:700 16px var(--body);cursor:pointer;text-decoration:none;box-shadow:var(--hard-s)}
button:active,.btn:active{translate:2px 2px;box-shadow:2px 2px 0 var(--shadow)}
button.ghost,.btn.ghost{background:var(--card);color:var(--ink);border:2px solid var(--edge)}
button.danger{background:var(--bad)}header form button{margin:0;padding:7px 14px;background:var(--card);color:var(--ink);box-shadow:none}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:18px}
.tile{display:block;text-decoration:none;color:var(--ink);background:var(--card);border:2px solid var(--edge);
border-radius:16px;padding:20px;box-shadow:var(--hard)}
.tile b{display:block;font:800 26px/1.05 var(--display);font-stretch:75%;color:var(--ink);margin-bottom:6px}
.msg{padding:12px 14px;border-radius:12px;margin:0 0 16px;border:2px solid var(--edge);background:var(--card)}
.msg.bad{border-color:var(--bad);color:var(--bad)}.msg.ok{border-color:var(--ok)}
.ok{color:var(--ok)}.bad{color:var(--bad)}
table{width:100%;border-collapse:collapse}td{padding:8px 4px;border-top:1px solid var(--line);vertical-align:middle}
td form{display:inline}td button{margin:0 0 0 6px;padding:6px 12px;font-size:14px;box-shadow:none}
pre{white-space:pre-wrap;word-break:break-all;background:var(--field);border:2px solid var(--line);border-radius:10px;padding:12px;font-size:14px}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.row label{margin:0;font-weight:400;flex:1;min-width:0}
.steps{display:flex;gap:6px;margin-bottom:16px}.steps span{flex:1;height:6px;border-radius:9px;background:var(--line)}
.steps span.on{background:var(--gold)}code{font-size:14px}
"""


ICON_LINKS = ('<link rel="icon" href="/_cn/static/favicon.svg" type="image/svg+xml">'
              '<link rel="icon" href="/_cn/static/icon-32.png" sizes="32x32" type="image/png">'
              '<link rel="apple-touch-icon" href="/_cn/static/icon-180.png">')


def page(title, body, sess=None, home=True, back=""):
    bar = ""
    if sess:
        bar = (f'<span>{html.escape(sess["user"])}</span><form method="post" action="/_cn/logout">'
               f'<input type="hidden" name="csrf" value="{sess["csrf"]}"><button>Sign out</button></form>')
    logo = '<span translate="no">Cloud Nine</span>'
    brand = f'<a class="brand" href="/">{logo}</a>' if home else f'<span class="brand">{logo}</span>'
    back = f'<a class="back" href="{esc(back)}">← Back</a>' if back else ""
    return (f'<!doctype html><html lang="en"><head><meta charset="utf-8">'
            f'<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">'
            f'<meta name="referrer" content="no-referrer"><title>{html.escape(title)} · Cloud Nine</title>'
            f'<link rel="manifest" href="/_cn/manifest.json"><meta name="theme-color" content="#e6efe4">{ICON_LINKS}'
            f'<style>{CSS}</style></head><body><a class="skip" href="#main">Skip to content</a><main id="main"><header>{brand}<div class="row">{bar}</div></header>'
            f'{back}{body}</main></body></html>')


def esc(s):
    return html.escape(str(s), quote=True)


def msg(text, kind=""):
    return f'<div class="msg {kind}">{esc(text)}</div>' if text else ""


def app_page(sess):
    """The one page listeners use: app.js draws Home, Library, Playlists and Apps in it, so the player at the
    bottom keeps playing from one to the other."""
    shell = ('<a class="back" id="back" href="#" hidden>← Back</a><div id="view"></div>'
             '<div id="player" hidden></div><div id="menu" hidden></div><div id="toast" role="status" hidden></div>'
             '<script src="/_cn/static/app.js?v=13"></script>')
    out = page("Home", shell, sess)
    out = out.replace("</style>", '</style><link rel="stylesheet" href="/_cn/static/app.css?v=13">', 1)
    out = out.replace('<a class="brand" href="/">', '<a class="brand" href="#">', 1)
    return out.replace('<div class="row">', '<form class="search" role="search"><input id="q" type="search" '
                       'placeholder="Search songs, albums, artists…" aria-label="Search" name="q" autocomplete="off" '
                       'enterkeyhint="search"></form><div class="row">', 1)


MANIFEST = json.dumps({"name": "Cloud Nine", "short_name": "Cloud Nine", "id": "/", "start_url": "/", "scope": "/",
                       "display": "standalone", "background_color": "#e6efe4", "theme_color": "#e6efe4",
                       "description": "Your music, in the browser and on every device.",
                       "icons": [{"src": "/_cn/static/icon-192.png", "sizes": "192x192", "type": "image/png"},
                                 {"src": "/_cn/static/icon-512.png", "sizes": "512x512", "type": "image/png"},
                                 {"src": "/_cn/static/icon-maskable.png", "sizes": "512x512", "type": "image/png",
                                  "purpose": "maskable"},
                                 {"src": "/_cn/static/favicon.svg", "sizes": "any", "type": "image/svg+xml"}]})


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

    def client_ip(self):
        """Who is really connecting. Tailscale (HTTPS address, Funnel) and Docker's port forwarding on this machine
        connect from 127.0.0.1 or the container's gateway; Tailscale passes the real address in X-Forwarded-For
        (the last entry is the one it added). Anyone else is taken at their own address, whatever they send."""
        ip = self.client_address[0]
        if ip in TRUSTED_PROXIES:
            fwd = self.headers.get("X-Forwarded-For", "").split(",")[-1].strip()
            if fwd:
                return fwd[:64]
        return ip

    def auth_key(self, user):
        return f"{(user or '').strip().lower()[:64]}|{self.client_ip()}"

    def send(self, code, body=b"", ctype="text/html; charset=utf-8", headers=(), scripts=False):
        if isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        if self.https():
            self.send_header("Strict-Transport-Security", "max-age=31536000")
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

    def main_url(self, path="/"):
        host = self.headers.get("Host", "").split(":")[0]
        return (f"https://{host}" if self.https() else f"http://{host}:{LAN_PORTS['main']}") + path

    def downtify_url(self):
        host = self.headers.get("Host", "").split(":")[0]
        return f"https://{host}:8443/" if self.https() else f"http://{host}:{LAN_PORTS['dt']}/"

    def asset(self, name, status=200):
        f = STATIC / name
        if not STATIC_RE.match(name) or not f.is_file():
            return self.send(404, "Not found", "text/plain")
        body = f.read_bytes()
        self.send_response(status)
        self.send_header("Content-Type", STATIC_TYPES[f.suffix])
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache" if f.suffix in (".js", ".css") else "public, max-age=86400")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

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
            if path in ND_ICONS:
                return self.asset(ND_ICONS[path])
            if path.startswith("/rest/") or path == "/rest" or path == "/auth/login":
                key = self.login_guard(path)
                if key is False:
                    return
            if path.startswith("/rest/getCoverArt"):
                return self.proxy(SRC_ADDR if sources_up() else ND, swap_placeholder=True, auth=key)
            if path.startswith("/rest/getTranscode"):
                # Navidrome's own player (0.64+) streams here. The Sources add-on answers a seek (Range) with a plain
                # 200, so the song restarts: this Navidrome-only endpoint goes straight to Navidrome.
                return self.proxy(ND, auth=key)
            if path.startswith("/rest/") or path == "/rest":
                return self.proxy(SRC_ADDR if sources_up() else ND, auth=key)
            if path == "/auth/login":            # Navidrome's page signs in here (as the Cloud Nine user when signed in)
                sid, sess = self.session()
                return self.proxy(ND, nd_as(sess["user"]) if sess else {}, auth=key)
            if (path in ("/app", "/app/") and self.headers.get("Sec-Fetch-Dest") == "document"
                    and "nd" not in urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query, keep_blank_values=True)):
                # an old bookmark of Navidrome's page: open the Cloud Nine app instead ("#" drops the old
                # Navidrome route). Navidrome's own page stays at /app/?nd (the links in Settings use it).
                return self.redirect("/#")
            sid, sess = self.session()
            if path.startswith("/app") and not sess:
                if not settings()["setup_done"]:
                    return self.redirect("/_cn/setup")
                u = urllib.parse.urlsplit(self.path)
                return self.redirect(self.login_url(u.path + (f"?{u.query}" if u.query else "")))
            # Navidrome: signed in as the Cloud Nine user; its own API keeps its own checks otherwise
            return self.proxy(ND, nd_as(sess["user"]) if sess else {})
        except (BrokenPipeError, ConnectionResetError):
            pass

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = handle_any

    def read_body(self):
        """The request body, read once (proxy() sends it on)."""
        if not hasattr(self, "_body"):
            if self.headers.get("Transfer-Encoding", "").lower() == "chunked":
                self._body = self.read_chunked()
            elif self.headers.get("Content-Length"):
                self._body = self.rfile.read(int(self.headers["Content-Length"]))
            else:
                self._body = None
        return self._body

    def login_guard(self, path):
        """Throttle passwords tried through the music apps (/rest) and Navidrome's /auth/login like the sign-in page.
        Returns the throttle key (None: no password in this request), or False after answering "wait"."""
        u = urllib.parse.urlsplit(self.path)
        if path == "/auth/login":
            if self.command != "POST":
                return None
            try:
                user = str((json.loads(self.read_body() or b"{}") or {}).get("username") or "")
            except (ValueError, AttributeError):
                user = ""
            key = self.auth_key(user)
            if THROTTLE.take(key):
                return ("nd", key, user)
            self.send(429, json.dumps({"error": "Too many tries. Wait a minute, then try again."}), "application/json")
            return False
        q = urllib.parse.parse_qs(u.query)
        if self.command == "POST" and "form-urlencoded" in self.headers.get("Content-Type", ""):
            body = self.read_body() or b""
            if len(body) <= 65536:
                q = {**urllib.parse.parse_qs(body.decode("utf-8", "replace")), **q}
        user = (q.get("u") or [""])[0]
        if not user:
            return None                  # apiKey sign-in (long random keys) or no login at all
        key = self.auth_key(user)
        if THROTTLE.ok(key):
            return ("rest", key, user)
        fmt = (q.get("f") or ["xml"])[0]
        why = "Too many tries. Wait a minute, then try again."
        if fmt.startswith("json"):
            body, ctype = json.dumps({"subsonic-response": {"status": "failed", "version": "1.16.1",
                                                            "error": {"code": 40, "message": why}}}), "application/json"
        else:
            body, ctype = (f'<?xml version="1.0" encoding="UTF-8"?><subsonic-response xmlns="http://subsonic.org/restapi"'
                           f' status="failed" version="1.16.1"><error code="40" message="{why}"/></subsonic-response>',
                           "application/xml")
        self.send(429, body, ctype)
        return False

    @staticmethod
    def login_failed(auth, status, data=None):
        """After the answer: was the password wrong? (Subsonic says so with error 40, often in a 200.)"""
        if status == 401:
            return True
        return auth[0] == "rest" and data is not None and bool(re.search(rb'"code"\s*:\s*40\b|code="40"', data[:4096]))

    def login_result(self, auth, status, data=None):
        kind, key, user = auth
        if self.login_failed(auth, status, data):
            if kind == "rest":
                THROTTLE.fail(key)          # /auth/login counted it already (take)
            log_failed_login("music app" if kind == "rest" else "Navidrome page", user, self.client_ip())
        elif kind == "nd" and status == 200:
            THROTTLE.reset(key)

    def downtify(self, path):
        sid, sess = self.session()
        if not sess:
            return self.redirect(self.login_url())
        if path == "/api/auth/logout":                 # Downtify's own sign-out = sign out of Cloud Nine
            SESSIONS.drop(sid)
            return self.send(200, b"{}", "application/json", [self.set_cookie("", 0)])
        if not sess["admin"]:                          # everyone else uses the Playlists page of Cloud Nine
            return self.redirect(self.main_url("/#playlists"))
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
                 ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml", ".mp3": "audio/mpeg", ".woff2": "font/woff2",
                 ".txt": "text/plain; charset=utf-8"}
        body = f.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", types.get(f.suffix, "application/octet-stream"))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Frame-Options", "DENY")                  # no other site may show it inside its own page
        self.send_header("Content-Security-Policy", "frame-ancestors 'none'")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    # ── reverse proxy (streams; WebSocket upgrades are piped) ──
    def proxy(self, addr, extra=None, drop_set_cookie="", swap_placeholder=False, auth=None):
        hdrs = {k: v for k, v in self.headers.items() if k.lower() not in HOP}
        hdrs.update(extra or {})
        hdrs["X-Forwarded-Proto"] = "https" if self.https() else "http"
        if self.headers.get("Upgrade", "").lower() == "websocket":
            return self.tunnel(addr, hdrs)
        body = self.read_body()
        if self.headers.get("Transfer-Encoding", "").lower() == "chunked":
            hdrs = {k: v for k, v in hdrs.items() if k.lower() != "content-length"}    # http.client sets the real one
        c = http.client.HTTPConnection(*addr, timeout=300)
        try:
            c.request(self.command, self.path, body, hdrs)
            r = c.getresponse()
        except OSError:
            c.close()
            return self.send(502, page("Starting", '<div class="card"><h1>One moment</h1><p>This part of Cloud Nine '
                                       'is starting or stopped. Try again in a few seconds.</p></div>'))
        try:
            length = r.getheader("Content-Length")
            ctype = r.getheader("Content-Type") or ""
            peek = bool(auth) and auth[0] == "rest" and r.status == 200 and length and int(length) < 8192 \
                and any(t in ctype for t in ("json", "xml", "javascript"))      # a small Subsonic answer: maybe error 40
            if auth and not peek:
                self.login_result(auth, r.status)
            if peek or (swap_placeholder and r.status == 200 and ctype.startswith("image/webp")
                        and length and int(length) < 300000):
                data = r.read()
                if peek:
                    self.login_result(auth, r.status, data)
                elif hashlib.sha256(data).hexdigest() in ND_PLACEHOLDERS:
                    return self.asset("cover.jpg")
                self.send_response_only(r.status, r.reason)
                for k, v in r.getheaders():
                    if k.lower() not in HOP and k.lower() != "content-length":
                        self.send_header(k, v)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(data)
                return
            self.send_response_only(r.status, r.reason)
            for k, v in r.getheaders():
                lk = k.lower()
                if lk in HOP or lk == "content-length":
                    continue
                if drop_set_cookie and lk == "set-cookie" and v.startswith(drop_set_cookie + "="):
                    continue
                self.send_header(k, v)
            if addr == DT and not r.getheader("X-Frame-Options"):     # Downtify sets none: no framing by other sites
                self.send_header("X-Frame-Options", "DENY")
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
        if path.startswith("/_cn/static/"):
            return self.asset(path[len("/_cn/static/"):])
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
        if path == "/":                        # the Cloud Nine app: Home, Library, Playlists, Apps and the player
            return self.send(200, app_page(sess), scripts=True)
        old = {"/_cn/listen": "/#library", "/_cn/apps": "/#apps", "/_cn/playlists": "/#playlists"}
        if path in old:
            return self.redirect(old[path])
        if path.startswith("/_cn/api/"):
            return self.api(path[len("/_cn/api/"):], sess)
        if path.startswith("/_cn/admin"):
            if not sess["admin"]:
                return self.send(403, page("Admin", '<div class="card"><h1>Admins only</h1></div>', sess, back="/"))
            return self.admin(sid, sess)
        return self.send(404, page("Not found", '<div class="card"><h1>Not found</h1></div>', sess, back="/"))

    def login(self):
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        nxt = (q.get("next") or [""])[0]
        err = ""
        if self.command == "POST":
            f = self.form()
            user, pw = f.get("user", "").strip(), f.get("pass", "")
            nxt = f.get("next", nxt)
            key = self.auth_key(user)
            if not THROTTLE.take(key):
                err = "Too many tries. Wait a minute, then try again."
            else:
                me = nd_login(user, pw) if USER_RE.match(user) else None
                if me:
                    THROTTLE.reset(key)
                    sid = SESSIONS.new(me.get("username") or user, bool(me.get("isAdmin")), dt_sign_in(user, pw), pw)
                    if nxt == "dt":
                        to = self.downtify_url() if me.get("isAdmin") else "/#playlists"
                    else:
                        to = nxt if re.fullmatch(r"/(?![/\\])[^\\\s]*", nxt) else "/"     # own pages only: no //host or /\host
                    return self.redirect(to, [self.set_cookie(sid, SESSION_DAYS * 86400)])
                log_failed_login("sign-in page", user, self.client_ip())         # take() counted it already
                err = "Wrong username or password."
        body = (f'<div class="card"><h1>Sign in</h1>{msg(err, "bad")}<form method="post">'
                f'<input type="hidden" name="next" value="{esc(nxt)}">'
                f'<label for="u">Username</label><input id="u" type="text" name="user" autocomplete="username" '
                f'autocapitalize="none" required><label for="p">Password</label><input id="p" type="password" name="pass" '
                f'autocomplete="current-password" required><button>Sign in</button></form>'
                f'<p class="muted" style="margin-top:14px">The same login as in your music app.</p></div>')
        return self.send(200 if not err else 401, page("Sign in", body))

    # ── the app's JSON API (same origin; writes need the session's CSRF token in X-CSRF-Token) ──
    def json(self, obj, code=200):
        return self.send(code, json.dumps(obj), "application/json")

    def api(self, name, sess):
        user, admin = sess["user"], sess["admin"]
        write = self.command in ("POST", "PUT", "PATCH", "DELETE")
        if write and not hmac.compare_digest(self.headers.get("X-CSRF-Token", ""), sess["csrf"]):
            return self.json({"error": "This page is out of date: reload it and try again."}, 403)
        body = {}
        if write:
            n = int(self.headers.get("Content-Length") or 0)
            try:
                body = json.loads(self.rfile.read(n)) if 0 < n <= (8 << 20 if name == "import" else 65536) else {}
            except ValueError:
                body = {}
        q = {k: v[0] for k, v in urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query).items()}
        if name == "terms" and write:       # the host accepts the downloads notice, once
            if not admin:
                return self.json({"error": "Only the host can do this."}, 403)
            save_settings(terms_ok=time.strftime("%Y-%m-%d %H:%M"))
            return self.json({"ok": True})
        downloads = (name in ("sync", "import") and self.command == "POST") or bool(re.fullmatch(r"sync/\d+/check", name)) \
            or (name == "admin" and write and body.get("act") == "sources" and str(body.get("line", "")).strip())
        if downloads and not terms_ok():
            return self.json({"error": "Accept the notice first.", "terms": True}, 428) if admin else \
                self.json({"error": "Downloads aren't turned on yet: ask your host."}, 403)
        if name == "auth":                  # this user's Subsonic login, for the player (same origin only)
            a = subsonic_auth(user)
            return self.json(a or {}, 200 if a else 503)
        if name == "me":
            return self.json({"user": user, "admin": admin, "csrf": sess["csrf"], "url": public_url(),
                              "guide": (APP / "invite/site/setup.html").exists(), "support_card": settings()["support_card"], "sources": sources_up(), "terms": terms_ok(),
                              "downtify": self.downtify_url() if admin else ""})
        if name == "pass":                  # the Apps view's "Show" (sessions from before this have none)
            return self.json({"pass": sess.get("pw", "")})          # send() always says no-store
        if name == "artist":
            return self.json(artist_extra(user, q.get("name", "")[:200], q.get("id", "")[:80]))
        if name == "support":
            return self.json(support_links(user, q.get("name", "")[:200], q.get("id", "")[:80]))
        if name == "radio":
            return self.json({"songs": radio(user, q.get("song", "")[:200], q.get("artist", "")[:200],
                                             q.get("genre", "")[:100], q.get("d", "")[:20])})
        if name == "download" and q.get("id"):        # a song, album or playlist file, without the login in the link
            a = subsonic_auth(user)
            if not a:
                return self.json({"error": "Sign out and in again."}, 503)
            self.path = "/rest/download?" + urllib.parse.urlencode({**a, "v": "1.16.1", "c": "CloudNine", "id": q["id"][:200]})
            if "Cookie" in self.headers:
                del self.headers["Cookie"]
            return self.proxy(ND)
        if name == "taste":
            return self.json(taste(user))
        if name == "discover":
            return self.json(discover(user))
        if name == "lyrics" and q.get("id"):
            return self.json(lyrics_for(user, q["id"][:200]))
        if name == "sync" and self.command == "GET":
            return self.json(sync_list(sess))
        if name == "sync" and self.command == "POST":
            url = str(body.get("url", "")).strip()
            if not re.match(r"^https://[^\s]+$", url) or len(url) > 500:
                return self.json({"error": "Paste the playlist's link (it starts with https://)."}, 400)
            if not sess.get("dt"):
                return self.json({"error": "Playlists aren't ready for your account yet: sign out and in again."}, 409)
            try:
                st, d, _ = dt_call("POST", "/api/monitor/playlists", {"url": url, "interval_minutes": 60}, sess["dt"])
            except OSError:
                return self.json({"error": "Downtify isn't answering. Try again in a minute."}, 502)
            if st != 200:
                det = (d or {}).get("detail") if isinstance(d, dict) else ""
                return self.json({"error": det if isinstance(det, str) and det else
                                  "That link wasn't accepted: use a Spotify, Deezer or YouTube Music playlist link."}, 400)
            return self.json({"ok": True, "name": (d or {}).get("name", "")})
        m = re.fullmatch(r"sync/(\d+)(/check|/songs)?", name)
        if m and sess.get("dt"):
            wid, what = int(m.group(1)), m.group(2) or ""
            if what == "/songs" and self.command == "GET":
                pl = sync_songs(sess, wid)
                return self.json(pl) if pl else self.json({"error": "Not imported yet: it shows up after its first sync."}, 404)
            try:
                if what == "/check" and self.command == "POST":
                    st, d, _ = dt_call("POST", f"/api/monitor/playlists/{wid}/check", {}, sess["dt"])
                elif not what and self.command == "DELETE":
                    st, d, _ = dt_call("DELETE", f"/api/monitor/playlists/{wid}", cookie=sess["dt"])
                else:
                    return self.json({"error": "Not found"}, 404)
            except OSError:
                return self.json({"error": "Downtify isn't answering. Try again in a minute."}, 502)
            return self.json({"ok": st == 200}, 200 if st == 200 else 400)
        if name == "import" and self.command == "GET":
            if not q.get("profile"):
                return self.json(import_status(user))
            pid = dz_profile_id(q["profile"])
            pv = dz_import_preview(pid) if pid else {"error": "Paste your Deezer profile link (deezer.com/profile/…)."}
            return self.json(pv, 400 if pv.get("error") else 200)
        if name == "import" and self.command == "POST":
            out, code = import_start(sess, body)
            return self.json(out, code)
        if name == "admin" and admin:
            return self.json(self.admin_act(sess, body) if write else self.admin_state(sess))
        return self.json({"error": "Not found"}, 404)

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
            elif act == "email":
                gu, gp = f.get("gmail", "").strip(), re.sub(r"\s", "", f.get("apppass", ""))
                server = f.get("server", "").strip().lower()
                if gu and not EMAIL_RE.match(gu):
                    err = "That doesn't look like an email address."
                elif server and not SERVER_RE.match(server):
                    err = "The server looks like smtp.example.com or smtp.example.com:587."
                elif gu and gp and (bad := smtp_check(gu, gp, server)):
                    err = bad + " Check them, or leave the fields empty to skip."
                else:
                    if gu and gp:
                        save_settings(gmail_user=gu, smtp_server=server); save_secret(gmail_app_password=gp)
                    save_settings(setup_done=True)
                    try: (DATA / "setup-code").unlink()
                    except OSError: pass
                    return self.redirect("/_cn/login?next=/_cn/admin",
                                         [("Set-Cookie", "cn_setup=; Path=/_cn/setup; Max-Age=0")])
        order = ["admin", "address", "email"]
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
            body += self.ts_block(ts)
            body += '<a class="btn" href="?step=email">Next</a> <a class="btn ghost" href="?step=address">Check again</a>'
        else:
            body = ('<h2>3 · Email invitations (optional)</h2><p>To email invitations and new passwords from your own '
                    'email address. Without it, Cloud Nine shows you the message to send yourself.</p><p class="muted">'
                    'Gmail, Outlook, Yahoo and iCloud need an <b>app password</b> (made in your account\'s security '
                    'settings), not your usual one. The server is found by itself for common providers.</p>'
                    '<form method="post"><input type="hidden" name="act" value="email"><label for="g">Email address</label>'
                    '<input id="g" type="email" name="gmail"><label for="h">Password or app password</label><input id="h" '
                    'type="password" name="apppass" autocomplete="off"><label for="sv">Server (optional, e.g. '
                    'smtp.example.com:587)</label><input id="sv" name="server" autocapitalize="none" spellcheck="false">'
                    '<button>Finish</button></form>')
        out = f'<div class="card"><h1>Set up Cloud Nine</h1>{bar}{msg(err, "bad")}{body}</div>'
        return self.send(200, page("Setup", out, home=False))

    def ts_block(self, ts):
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
        out += (f'<form method="post" action="/_cn/setup?step=address"><input type="hidden" name="act" value="name">'
                f'<label for="n">Name of the address</label><input id="n" type="text" name="name" value="{esc(cur)}" '
                f'pattern="[a-z0-9-]+" required><p class="muted">Becomes https://<i>name</i>.<i>your-tailnet</i>.ts.net. '
                f'Must not be used by another of your devices.</p><button class="ghost">Change name</button></form>')
        return out

    # ── admin page ──
    # ── server settings (admins): app.js draws them in Settings; these are its data and its actions ──
    def admin(self, sid, sess):
        return self.redirect("/#settings/people")

    def admin_state(self, sess):
        ts = ts_report()
        people, me_id = [], ""
        for u in nd_users(sess["user"]):
            people.append({"user": u.get("userName", ""), "email": u.get("email") or "", "admin": bool(u.get("isAdmin"))})
            if u.get("userName") == sess["user"]:
                me_id = u.get("id", "")
        gu, gp, server = gmail()
        st = settings()
        f = SHARED / "ts-hostname"
        if not DESKTOP:
            ts["name"] = ts["name"] or (f.read_text().strip() if f.exists() else "")
        stat = [("Navidrome", "library and music apps", up(ND, "/ping")),
                *([("Sources add-on", "extra songs in search", sources_up())] if source_current() else []),
                ("Downtify", "playlist syncing", up(DT, "/api/server/info")),
                ("Tailscale", "public address", ts["state"] == "Running")]
        return {"people": people, "me_id": me_id, "ts": ts, "desktop_edition": DESKTOP, "image": IMAGE,
                "sources": {**(st.get("sources") or {}), "on": bool(source_current()), "up": sources_up(), "key": has_source_key(),
                            "busy": SRC["busy"], "error": SRC["error"], "arch": platform.machine()}, "email": {"user": gu, "set": bool(gu and gp), "has_pass": bool(gp), "server": server},
                "desktop": {"feishin": st["feishin_autostart"], "idle": st["idle_sync"]} if DESKTOP else None,
                "status": [{"name": n, "what": w, "ok": ok} for n, w, ok in stat], "dtpass": bool(admin_pass()),
                "covers": {k: COVERS[k] for k in ("running", "checked", "found", "at", "missing")},
                "downtify": self.downtify_url(), "support_card": st["support_card"],
                "schedule": {**{"on": False, "start": "08:00", "stop": "01:00", "sleep": False}, **(st.get("schedule") or {}),
                             "host": schedule_host()},
                "support_links": sorted({v[0].get("artist") or k for k, v in _read(DATA / "support-links.json", {}).items() if v})}

    def admin_act(self, sess, f):
        f = {k: v if isinstance(v, bool) else str(v) for k, v in f.items()}
        act, who = f.get("act", ""), f.get("user", "").strip()
        res = None
        if act == "add":
            res = add_user(sess["user"], who, f.get("email", "").strip())
        elif act == "reset":
            res = reset_user(sess["user"], who)
        elif act == "delete":
            res = delete_user(sess["user"], who) if f.get("confirm", "").strip() == who else \
                "Type the name again to confirm. Nothing was removed."
        elif act == "sources":
            line, key = f.get("line", "").strip(), f.get("key", "").strip()
            if key or f.get("clear_key"):
                set_source_key(re.sub(r"\s", "", key)[:4096])
            if line and SRC["busy"]:
                res = "Already installing: wait a few seconds."
            elif line:
                threading.Thread(target=source_job, args=(line,), daemon=True).start()
                res = "Downloading and checking the add-on… this page updates by itself."
            else:
                res = "Key saved." if key else ("Key removed." if f.get("clear_key") else "Nothing to do.")
        elif act == "sources_off":
            remove_source(); res = "Sources add-on turned off and removed. Music apps now talk to Navidrome directly."
        elif act == "email":
            gu, gp = f.get("gmail", "").strip(), re.sub(r"\s", "", f.get("apppass", ""))
            server = f.get("server", "").strip().lower()
            if gu and not EMAIL_RE.match(gu):
                res = "That doesn't look like an email address."
            elif server and not SERVER_RE.match(server):
                res = "The server looks like smtp.example.com or smtp.example.com:587."
            else:
                save_settings(gmail_user=gu, smtp_server=server if gu else "")
                if gp or not gu: save_secret(gmail_app_password=gp)
                bad = smtp_check(*gmail()) if gu and gmail()[1] else ""
                res = (f"Saved, but sending won't work yet: {bad}" if bad else
                       "Email settings saved: signing in works." if gu else "Email invitations switched off.")
        elif act == "name":
            name = f.get("name", "").strip().lower()
            if HOST_RE.match(name):
                set_ts_name(name); res = f"Renaming to '{name}': the address changes within a few seconds."
            else:
                res = "Letters, digits and - only."
        elif act == "desktop":
            save_settings(feishin_autostart=bool(f.get("feishin")), idle_sync=bool(f.get("idle")))
            res = "Saved."
        elif act == "schedule":
            start, stop = f.get("start", "").strip(), f.get("stop", "").strip()
            if not (TIME_RE.match(start) and TIME_RE.match(stop)):
                res = "Times look like 08:00 and 01:00. Nothing changed."
            else:
                save_settings(schedule={"on": bool(f.get("on")), "start": start, "stop": stop, "sleep": bool(f.get("sleep"))})
                res = "Saved: this machine follows it within a minute." if schedule_host() else \
                      "Saved, but this machine has no on-hours timer yet (see below)."
        elif act == "support":
            res = set_support_links(f.get("artist", ""), f.get("links", ""))
        elif act == "support_card":
            save_settings(support_card=bool(f.get("on"))); res = "Saved."
        elif act == "covers":
            threading.Thread(target=covers_fix, args=(True,), daemon=True).start()
            res = "Looking for missing covers: reload this page in a minute to see the result."
        elif act == "dtpass":
            pw = f.get("pass", "")
            if pw and dt_call("POST", "/api/auth/login", {"username": "admin", "password": pw})[0] == 200:
                save_secret(admin_pass=pw); res = "Downtify admin password saved."
            else:
                res = "Downtify refused that password. Nothing changed."
        if isinstance(res, dict):
            text, _ = invite_text(res["user"], res["pass"], res["kind"])
            sent = invite_send(res["user"], res["pass"], res["kind"], res["email"]) if res["email"] else False
            return {"invite": {**res, "text": text, "sent": sent, "failed": bool(res["email"] and gmail()[1] and not sent)}}
        bad = any(w in (res or "") for w in ("Times look", "no on-hours", "refus", "No user", "doesn't", "Type the", "only", "Only https", "Couldn't", "Refusing", "Letters"))
        return {"note": res or "", "kind": "bad" if bad else "ok"}


class Throttle:
    """5 wrong tries per name (and address, see Handler.auth_key) → wait a minute, then the wait doubles with each
    wrong try (up to ~1 hour) until an hour passes without one. Guards every way in: the sign-in page, the music
    apps' /rest and Navidrome's /auth/login (Navidrome's own limit is off: it sees everyone as 127.0.0.1)."""
    def __init__(self):
        self.d = {}
        self.lock = threading.Lock()

    @staticmethod
    def _wait(n):
        return 60 * 2 ** min(n - 5, 6)

    def _ok(self, k):
        n, t = self.d.get(k.lower(), (0, 0))
        return n < 5 or time.time() - t > self._wait(n)

    def ok(self, k):
        with self.lock:
            return self._ok(k)

    def _fail(self, k):
        if len(self.d) > 10000:         # anyone can try names: keep only the last hour's
            self.d = {x: v for x, v in list(self.d.items()) if time.time() - v[1] < 3600}
        n, t = self.d.get(k.lower(), (0, 0))
        self.d[k.lower()] = (1 if time.time() - t > 3600 else n + 1, time.time())

    def fail(self, k):
        with self.lock:
            self._fail(k)

    def take(self, k):
        """For sign-in forms: counts the try as wrong before it is checked (reset() on success), so many tries sent
        at once can't all slip through before the first answer. False: wait."""
        with self.lock:
            if not self._ok(k):
                return False
            self._fail(k)
            return True

    def reset(self, k):
        with self.lock:
            self.d.pop(k.lower(), None)


THROTTLE = Throttle()


def _gateway():
    """The container's default gateway: on the PC edition, Tailscale on the host reaches the page through it."""
    try:
        for line in Path("/proc/net/route").read_text().splitlines()[1:]:
            f = line.split()
            if f[1] == "00000000" and int(f[3], 16) & 2:
                return socket.inet_ntoa(int(f[2], 16).to_bytes(4, "little"))
    except (OSError, ValueError, IndexError):
        pass
    return ""


TRUSTED_PROXIES = {"127.0.0.1", "::1", "::ffff:127.0.0.1"} | ({_gateway()} - {""})


def log_failed_login(where, user, ip):
    print(f"wrong password ({where}): user {user[:64]!r} from {ip}", flush=True)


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
    migrate_source_key()
    threading.Thread(target=serve, args=(4531, "dt"), daemon=True).start()
    threading.Thread(target=covers_watch, daemon=True).start()
    threading.Thread(target=import_watch, daemon=True).start()
    print("Cloud Nine page on :4530 (Downtify front on :4531)", flush=True)
    serve(4530, "main")


if __name__ == "__main__":
    main()
