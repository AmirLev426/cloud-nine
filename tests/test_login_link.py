#!/usr/bin/env python3
"""The invitation link must carry a login the welcome page accepts.

music-invite.py packs "user\\npassword" into #k=<base64url>; invite/site/invite.js unpacks it and
only shows it if both parts match its own regexes. This test uses the real password generator
(scripts/common.sh) and reads the page's rules straight from app.js, so a change on either side
that breaks the link makes it fail.   Run:  python3 -I -B tests/test_login_link.py
"""
import base64, os, re, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
URL = os.environ.get("CN_URL", "https://cloudnine.example.ts.net")   # CN_URL=https://<yours> to test your own address
js = (ROOT / "invite/site/invite.js").read_text()
user_rule = re.search(r"if \(/(\^\[A-Za-z0-9\._-\][^/]*\$)/\.test\(u\)", js).group(1)
pass_rule = re.search(r"/(\^\[A-Za-z0-9\][^/]*\$)/\.test\(p\)", js).group(1)
frag_rule = re.search(r"location\.hash\.match\(/(.*?k=\(.*?\)\$)/\)", js).group(1)

for user in ["ab", "maman", "jean.luc_2", "x" * 32]:
    for _ in range(20):
        pw = subprocess.run(["bash", "-c", f'HERE="{ROOT}/scripts"; source "$HERE/common.sh"; gen_pass'],
                            capture_output=True, text=True, check=True).stdout.strip()
        out = subprocess.run([sys.executable, "-I", "-B", str(ROOT / "scripts/music-invite.py"), "text", user,
                              URL],
                             capture_output=True, text=True, check=True, env={**os.environ, "INVITE_PASS": pw}).stdout
        link = re.search(r"https://\S+/welcome/invite\.html(#k=\S+)", out).group(1)
        m = re.search(frag_rule, link)
        assert m, f"page would ignore the link fragment: {link}"
        k = m.group(1)
        u, p = base64.urlsafe_b64decode(k + "=" * (-len(k) % 4)).decode().split("\n")
        assert (u, p) == (user, pw), "login changed on the way"
        assert re.fullmatch(user_rule, u), f"page rejects user {u!r}"
        assert re.fullmatch(pass_rule, p), f"page rejects generated password {p!r}"
print("ok: 80 generated logins all survive the link and pass the page's rules")
