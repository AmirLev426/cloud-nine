#!/usr/bin/env python3
"""Cloud Nine in one container: starts every part, restarts any that stops, stops all on `docker stop`.

  /music   your music (Downtify and Octo-Fiesta download into it)
  /data    everything else: secrets.env, navidrome/, downtify/, portal/, shared/, tailscale/
  :4530    the Cloud Nine page (publish it as 4533)      :4531  Playlists (publish it as 8000)

First start: writes /data/secrets.env (Navidrome's password key: back it up, never change it), then the
setup code is in the log (`docker logs cloudnine`) and at http://<machine>:4533/_cn/setup.
Optional: CN_TAILSCALE=off (you publish it yourself), TS_AUTHKEY, TS_HOSTNAME, TZ.
"""
import os, secrets, signal, string, subprocess, sys, threading, time

DATA = "/data"
CN = "/cn"                                  # the repository's scripts, invite page and Cloud Nine page
SH = f"{DATA}/shared"
TSRUN = f"{DATA}/tsrun"


def rand(n):
    a = string.ascii_letters + string.digits
    return "".join(secrets.choice(a) for _ in range(n))


def load_secrets():
    p = f"{DATA}/secrets.env"
    if not os.path.exists(p):
        old = os.umask(0o077)
        with open(p, "w") as f:
            f.write("# Cloud Nine secrets — keep private. NEVER change ND_PASSWORDENCRYPTIONKEY (all passwords depend on it).\n"
                    f"ND_PASSWORDENCRYPTIONKEY={rand(40)}\n"
                    f"# Cloud Nine page -> Navidrome sign-in header (random, keep private)\nND_REVERSEPROXYUSERHEADER=X-Cn-User-{rand(24)}\n")
        os.umask(old)
        print("✦ First start: wrote /data/secrets.env (back it up with your music)", flush=True)
    env = {}
    for line in open(p):
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            env[k] = v
    return env


def main():
    for d in ("navidrome", "downtify", "portal", "shared", "tailscale", "tsrun"):
        os.makedirs(f"{DATA}/{d}", exist_ok=True)
    s = load_secrets()
    base = {**os.environ, **s}
    nd = {"ND_DATAFOLDER": f"{DATA}/navidrome", "ND_MUSICFOLDER": "/music", "ND_ADDRESS": "127.0.0.1", "ND_PORT": "4533",
          "ND_REVERSEPROXYWHITELIST": "127.0.0.1/32", "ND_SCANSCHEDULE": "1m", "ND_LOGLEVEL": "info",
          "ND_ENABLESHARING": "true", "ND_ENABLEINSIGHTSCOLLECTOR": "false", "ND_ENABLEEXTERNALSERVICES": "true",
          "ND_DEFAULTDOWNSAMPLINGFORMAT": "mp3"}
    octo = {"ASPNETCORE_ENVIRONMENT": "Production", "ASPNETCORE_URLS": "http://127.0.0.1:4534",
            "Library__DownloadPath": "/music", "Subsonic__Url": "http://127.0.0.1:4533", "Subsonic__MusicService": "Deezer",
            "Subsonic__StorageMode": "Permanent", "Subsonic__DownloadMode": "Track", "Subsonic__EnableExternalPlaylists": "true",
            "Subsonic__DisableLibraryScan": "true", "Subsonic__FolderTemplate": "Octo-Fiesta/{artist}/{album}/{track} - {title}",
            "Subsonic__PlaylistsDirectory": "Octo-Fiesta/playlists", "Deezer__Quality": "MP3_128",
            "CN_SHARED": SH, "CN_OCTO_CMD": "/opt/octo-fiesta/octo-fiesta", "HOME": f"{DATA}/shared"}
    ts = {"TS_STATE_DIR": f"{DATA}/tailscale", "TS_SOCKET": f"{TSRUN}/tailscaled.sock", "TS_SERVE_CONFIG": f"{CN}/server/tailscale/serve.json",
          "TS_USERSPACE": "true", "TS_AUTH_ONCE": "true", "TS_HOSTNAME": os.environ.get("TS_HOSTNAME", "cloudnine"),
          "CN_SHARED": SH, "CN_CONTAINERBOOT": "/usr/local/bin/containerboot", "HOME": f"{DATA}/tailscale"}
    portal = {"CN_EDITION": "image", "CN_APP": CN, "CN_DATA": f"{DATA}/portal", "CN_SHARED": SH, "CN_TS_SOCKET": f"{TSRUN}/tailscaled.sock",
              "ND_PORT": os.environ.get("ND_PORT", "4533"), "DT_PORT": os.environ.get("DT_PORT", "8000")}
    apps = [
        ("navidrome", ["/opt/navidrome/navidrome"], nd, "/opt/navidrome"),
        ("downtify", [sys.executable, "main.py", "web", "--host", "127.0.0.1"], {"HOME": f"{DATA}/downtify"}, "/downtify"),
        ("octo-fiesta", ["/bin/sh", f"{CN}/server/run/octo-fiesta.sh"], octo, "/opt/octo-fiesta"),
        ("portal", [sys.executable, "-I", "-B", "-u", f"{CN}/server/portal/portal.py"], portal, CN),
    ]
    if os.environ.get("CN_TAILSCALE", "on") != "off":
        apps.append(("tailscale", ["/bin/sh", f"{CN}/server/run/tailscale.sh"], ts, DATA))

    procs, stopping = {}, threading.Event()

    def run(name, cmd, env, cwd):
        delay = 1
        while not stopping.is_set():
            started = time.time()
            p = subprocess.Popen(cmd, env={**base, **env}, cwd=cwd)
            procs[name] = p
            code = p.wait()
            if stopping.is_set():
                return
            delay = 1 if time.time() - started > 60 else min(delay * 2, 30)
            print(f"⟳ {name} stopped (exit {code}); starting it again in {delay} s", flush=True)
            stopping.wait(delay)

    def stop(*_):
        stopping.set()
        for p in procs.values():
            if p.poll() is None:
                p.terminate()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    threads = [threading.Thread(target=run, args=a, daemon=True) for a in apps]
    for t in threads:
        t.start()
    while not stopping.is_set():
        stopping.wait(1)
    deadline = time.time() + 8
    for p in procs.values():
        try:
            p.wait(max(0.1, deadline - time.time()))
        except subprocess.TimeoutExpired:
            p.kill()


if __name__ == "__main__":
    main()
