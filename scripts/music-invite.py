#!/usr/bin/env python3
"""Build / preview / send the music-server invitation email.

  music-invite.py text    USER MUSIC_URL            -> plain text to stdout
  music-invite.py preview USER MUSIC_URL            -> writes a private HTML preview, prints its path
  music-invite.py send    USER MUSIC_URL TO_EMAIL   -> sends via Gmail SMTP
  music-invite.py gmail   USER MUSIC_URL TO_EMAIL   -> prints a prefilled Gmail compose link
The password is read from the INVITE_PASS environment variable (never from argv).

Image: ../invite/email/banner.jpg (built by invite/build_assets.py).
SMTP: Gmail address in ~/.config/music-server/smtp.conf (GMAIL_USER=), App Password in the system keyring
(secret-tool, service=music-server key=gmail-app-password).
"""
import html, os, re, subprocess, sys, smtplib, ssl, mimetypes, tempfile, urllib.parse
from email.message import EmailMessage
from pathlib import Path

HERE = Path(__file__).resolve().parent
CONF = Path.home() / ".config/music-server/smtp.conf"
SUBJECT = "✨ You've been blessed: welcome to Cloud Nine"


def image():
    p = HERE.parent / "invite/email/banner.jpg"
    return p if p.exists() else None


def invite_link(u, p, m):
    """Personal link: the login rides in the #fragment, which browsers never send to the server."""
    import base64
    k = base64.urlsafe_b64encode(f"{u}\n{p}".encode()).decode().rstrip("=")
    return f"{m}/welcome/#k={k}"


def text(u, p, m):
    return f"""You have been blessed. ✨

Someone has chosen you. Open your invitation:
{invite_link(u, p, m)}

— Cloud Nine
"""


GOLD, DEEP, INK, MUTED, CREAM = "#c39a45", "#8c6420", "#2e2618", "#6b5f4a", "#fffaf0"
SERIF = "Cinzel,'Trajan Pro',Georgia,'Times New Roman',serif"
SANS = "Inter,'Helvetica Neue',Helvetica,Arial,sans-serif"


def card(img_src, badge, title, line, button, link, note=""):
    """One heavenly card, shared by the invite and the reset email (tables + inline styles = works in Gmail/Apple Mail)."""
    e = html.escape
    img = (f'<tr><td style="padding:0;line-height:0"><img src="{img_src}" alt="Golden gates in the clouds" width="560" '
           f'style="display:block;width:100%;max-width:560px;height:auto;border:0;border-radius:22px 22px 0 0"></td></tr>') if img_src else ""
    note = f'<tr><td style="padding:0 40px 4px;text-align:center;font-family:{SANS};font-size:13px;line-height:1.5;color:{MUTED}">{e(note)}</td></tr>' if note else ""
    return f"""<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<style>@font-face{{font-family:Cinzel;font-weight:400 900;src:url({e(link.split("#")[0])}assets/fonts/cinzel.woff2) format("woff2")}}</style></head>
<body style="margin:0;padding:0;background:#e9f3fa">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#4f86ad" style="background:#4f86ad;background-image:linear-gradient(180deg,#3f7299 0%,#7fb0d2 55%,#e9f3fa 100%)"><tr><td align="center" style="padding:36px 14px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" bgcolor="{CREAM}" style="max-width:560px;width:100%;background:{CREAM};border-radius:24px;border:1px solid #e6cf95;box-shadow:0 0 0 6px rgba(255,250,240,.35),0 18px 44px rgba(20,35,60,.28)">
{img}
<tr><td style="padding:4px 32px 0;text-align:center;font-family:{SANS};font-size:11px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;color:{GOLD}">&#10022;&nbsp; {e(badge)} &nbsp;&#10022;</td></tr>
<tr><td style="padding:12px 28px 0;text-align:center;font-family:{SERIF};font-size:30px;line-height:1.2;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:{DEEP}">{e(title)}</td></tr>
<tr><td style="padding:12px 36px 0;text-align:center;font-family:{SANS};font-size:16px;line-height:1.5;color:{INK}">{line}</td></tr>
<tr><td align="center" style="padding:22px 0 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
  <td width="70" valign="middle"><div style="height:1px;background:#e2c88a;font-size:0;line-height:0">&nbsp;</div></td>
  <td style="padding:0 12px;font-size:14px;color:{GOLD}">&#10022;</td>
  <td width="70" valign="middle"><div style="height:1px;background:#e2c88a;font-size:0;line-height:0">&nbsp;</div></td></tr></table></td></tr>
<tr><td align="center" style="padding:24px 28px 22px">
  <a href="{e(link)}" style="display:inline-block;padding:15px 34px;border-radius:999px;background:#b8902f;background-image:linear-gradient(180deg,#e4c06d 0%,#b8902f 100%);border:1px solid {DEEP};color:#ffffff;font-family:{SANS};font-weight:bold;font-size:16px;letter-spacing:.5px;text-decoration:none;text-shadow:0 1px 1px rgba(80,50,10,.35);box-shadow:0 6px 18px rgba(140,100,32,.35)">&#10022;&nbsp; {e(button)}</a>
</td></tr>
{note}
<tr><td style="padding:14px 32px 30px;text-align:center;font-family:{SERIF};font-size:13px;letter-spacing:2px;text-transform:uppercase;color:{GOLD}">Welcome to Cloud Nine</td></tr>
</table>
<p style="margin:18px 0 0;font-family:{SANS};font-size:12px;color:#33576f">This link is personal: please don't forward it.</p>
</td></tr></table></body></html>"""


def html_body(u, p, m, img_src):
    # keep the mystery: the email only opens the door, the site tells the rest
    return card(img_src, "Sealed for you", "Someone Has Chosen You", "The gates are waiting.",
                "Open your invitation", invite_link(u, p, m))


def app_password():
    if os.environ.get("GMAIL_APP_PASSWORD"):          # server edition: from its secrets file
        return os.environ["GMAIL_APP_PASSWORD"]
    r = subprocess.run(["secret-tool", "lookup", "service", "music-server", "key", "gmail-app-password"], capture_output=True, text=True)
    return r.stdout.strip()


RESET_SUBJECT = "🔑 Your new Cloud Nine password"


def text_reset(u, p, m):
    return f"""Your Cloud Nine password has been reset. 🔑

Your new login is waiting here:
{invite_link(u, p, m)}

Didn't ask for this? Reply to this email.

— Cloud Nine
"""


def html_reset(u, p, m, img_src):
    return card(img_src, "A new key", "Your Key Was Renewed", "Your new login is waiting behind the gates.",
                "Open your new login", invite_link(u, p, m), "Didn't ask for this? Reply to this email.")


def conf():
    c = {"GMAIL_USER": os.environ["GMAIL_USER"]} if os.environ.get("GMAIL_USER") else {}
    if CONF.exists():
        for line in CONF.read_text().splitlines():
            k, _, v = line.partition("=")
            c.setdefault(k.strip(), v.strip())
    return c


EMAIL_RE = re.compile(r"^[^\s@\"<>,;]+@[^\s@\"<>,;]+\.[A-Za-z]{2,}$")
USER_RE = re.compile(r"^[A-Za-z0-9._-]{2,32}$")
URL_RE = re.compile(r"^https://[A-Za-z0-9.-]+(:\d+)?$|^https://<address>$")


def main():
    mode, u, m = sys.argv[1:4]
    p = os.environ.get("INVITE_PASS", "")
    global text, html_body, SUBJECT
    if os.environ.get("INVITE_KIND") == "reset":
        text, html_body, SUBJECT = text_reset, html_reset, RESET_SUBJECT
    if not USER_RE.match(u) or not URL_RE.match(m) or not p:
        sys.exit("invalid input")
    if mode == "text":
        print(text(u, p, m)); return
    to = sys.argv[4] if len(sys.argv) > 4 else ""
    if mode in ("send", "gmail") and not EMAIL_RE.match(to):
        sys.exit("invalid email")
    if mode == "gmail":
        q = {"view": "cm", "fs": "1", "to": to, "su": SUBJECT, "body": text(u, p, m)}
        sender = conf().get("GMAIL_USER", "")
        if EMAIL_RE.match(sender):
            q = {"authuser": sender, **q}          # compose from the Cloud Nine account, not the default one
        print("https://mail.google.com/mail/?" + urllib.parse.urlencode(q, quote_via=urllib.parse.quote)); return
    img = image()
    if mode == "preview":
        fd, out = tempfile.mkstemp(prefix="music-invite-", suffix=".html", dir=os.environ.get("XDG_RUNTIME_DIR"))  # 0600, private dir
        with os.fdopen(fd, "w") as f:
            f.write(html_body(u, p, m, img.as_uri() if img else ""))
        print(out); return
    if mode == "send":
        c = conf()
        pw = app_password()
        if not c.get("GMAIL_USER") or not pw:
            sys.exit("no SMTP config")
        msg = EmailMessage()
        msg["Subject"], msg["From"], msg["To"] = SUBJECT, f"Cloud Nine <{c['GMAIL_USER']}>", to
        msg.set_content(text(u, p, m))
        msg.add_alternative(html_body(u, p, m, "cid:invite" if img else ""), subtype="html")
        if img:
            mt, _ = mimetypes.guess_type(img.name)
            maintype, subtype = (mt or "image/jpeg").split("/")
            msg.get_payload()[1].add_related(img.read_bytes(), maintype=maintype, subtype=subtype, cid="<invite>",
                                            disposition="inline", filename="cloud-nine.jpg")   # named + inline: no "noname" attachment
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, context=ssl.create_default_context()) as s:
            s.login(c["GMAIL_USER"], pw.replace(" ", ""))
            s.send_message(msg)
        print("sent")


if __name__ == "__main__":
    main()
