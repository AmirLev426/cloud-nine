#!/usr/bin/env python3
"""Build / send the Cloud Nine invitation email (called by the Cloud Nine page and server/cn.py).

  music-invite.py text    USER MUSIC_URL            -> plain text to stdout
  music-invite.py send    USER MUSIC_URL TO_EMAIL   -> sends it by email
  music-invite.py check                             -> signs in to the email server only (exit 0 = OK)
Email account: SMTP_USER, SMTP_PASSWORD, optional SMTP_SERVER ("host" or "host:port"; guessed from the
address for common providers). GMAIL_USER / GMAIL_APP_PASSWORD from older installs still work.
The password is read from the INVITE_PASS environment variable (never from argv).
No images: the email is pure HTML (no attachments).
"""
import html, os, re, sys, smtplib, ssl
from email.message import EmailMessage

SUBJECT = "✉ Sealed, with your name on it"


def invite_link(u, p, m):
    """Personal link: the login rides in the #fragment, which browsers never send to the server."""
    import base64
    k = base64.urlsafe_b64encode(f"{u}\n{p}".encode()).decode().rstrip("=")
    return f"{m}/welcome/invite.html#k={k}"


def text(u, p, m):
    return f"""The clouds have parted. ✨

Someone you trust has kept you a place on Cloud Nine, {u}.
Behind this seal: your username and password. Sound on, then open it:
{invite_link(u, p, m)}

This link holds your login: please don't forward it.
— Cloud Nine
"""


GOLD, DEEP, INK, MUTED, CREAM = "#c39a45", "#8c6420", "#2e2618", "#6b5f4a", "#fffaf0"
SERIF = "Cinzel,'Trajan Pro',Georgia,'Times New Roman',serif"
SANS = "Inter,'Helvetica Neue',Helvetica,Arial,sans-serif"


def card(user, badge, title, line, button, link, note="", hint=""):
    """One heavenly card, shared by the invite and the reset email (tables + inline styles = works in Gmail/Apple Mail)."""
    e = html.escape
    hint = f'<tr><td style="padding:0 40px 6px;text-align:center;font-family:{SANS};font-size:14px;font-style:italic;line-height:1.5;color:{MUTED}">{e(hint)}</td></tr>' if hint else ""
    note = f'<tr><td style="padding:0 40px 4px;text-align:center;font-family:{SANS};font-size:13px;line-height:1.5;color:{MUTED}">{e(note)}</td></tr>' if note else ""
    return f"""<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<style>@font-face{{font-family:Cinzel;font-weight:400 900;src:url({e(link.split("#")[0].rsplit("/", 1)[0])}/assets/fonts/cinzel.woff2) format("woff2")}}</style></head>
<body style="margin:0;padding:0;background:#e9f3fa">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#4f86ad" style="background:#4f86ad;background-image:linear-gradient(180deg,#3f7299 0%,#7fb0d2 55%,#e9f3fa 100%)"><tr><td align="center" style="padding:36px 14px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" bgcolor="{CREAM}" style="max-width:560px;width:100%;background:{CREAM};border-radius:24px;border:1px solid #e6cf95;box-shadow:0 0 0 6px rgba(255,250,240,.35),0 18px 44px rgba(20,35,60,.28)">
<tr><td style="padding:34px 32px 0;text-align:center;font-family:{SERIF};font-size:30px;line-height:1;color:{GOLD}">&#10022;</td></tr>
<tr><td style="padding:14px 32px 0;text-align:center;font-family:{SANS};font-size:11px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;color:{GOLD}">{e(badge)}</td></tr>
<tr><td style="padding:12px 28px 0;text-align:center;font-family:{SERIF};font-size:30px;line-height:1.2;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:{DEEP}">{e(title)}</td></tr>
<tr><td style="padding:12px 36px 0;text-align:center;font-family:{SANS};font-size:16px;line-height:1.5;color:{INK}">{e(line)}</td></tr>
<tr><td align="center" style="padding:22px 28px 0"><table role="presentation" cellpadding="0" cellspacing="0" style="border:1px solid #e2c88a;border-radius:14px;background:#fdf3dc"><tr>
  <td style="padding:12px 26px;text-align:center"><div style="font-family:{SANS};font-size:10px;letter-spacing:3px;text-transform:uppercase;color:{MUTED}">Reserved for</div>
  <div style="padding-top:4px;font-family:{SERIF};font-size:22px;font-weight:bold;letter-spacing:1px;color:{DEEP}">{e(user)}</div></td></tr></table></td></tr>
<tr><td align="center" style="padding:22px 0 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
  <td width="70" valign="middle"><div style="height:1px;background:#e2c88a;font-size:0;line-height:0">&nbsp;</div></td>
  <td style="padding:0 12px;font-size:14px;color:{GOLD}">&#10022;</td>
  <td width="70" valign="middle"><div style="height:1px;background:#e2c88a;font-size:0;line-height:0">&nbsp;</div></td></tr></table></td></tr>
<tr><td align="center" style="padding:24px 28px 22px">
  <a href="{e(link)}" style="display:inline-block;padding:15px 34px;border-radius:999px;background:#b8902f;background-image:linear-gradient(180deg,#e4c06d 0%,#b8902f 100%);border:1px solid {DEEP};color:#ffffff;font-family:{SANS};font-weight:bold;font-size:16px;letter-spacing:.5px;text-decoration:none;text-shadow:0 1px 1px rgba(80,50,10,.35);box-shadow:0 6px 18px rgba(140,100,32,.35)">&#10022;&nbsp; {e(button)}</a>
</td></tr>
{hint}{note}
<tr><td style="padding:14px 32px 30px;text-align:center;font-family:{SERIF};font-size:13px;letter-spacing:2px;text-transform:uppercase;color:{GOLD}">&mdash; Cloud Nine &mdash;</td></tr>
</table>
<p style="margin:18px 0 0;font-family:{SANS};font-size:12px;color:#33576f">This link holds your login: please don't forward it.</p>
</td></tr></table></body></html>"""


def html_body(u, p, m):
    # keep the mystery and never repeat the page's words: the email only opens the door
    return card(u, "For your eyes only", "The Clouds Have Parted", "Someone you trust has kept you a place on Cloud Nine.",
                "Break the seal", invite_link(u, p, m), hint="Behind it: your username and password. 🔊 Sound on.")


RESET_SUBJECT = "🔑 A new key for Cloud Nine"


def text_reset(u, p, m):
    return f"""The old key no longer fits. 🔑

A new one has been made for you, {u}. Behind this link: your new password.
{invite_link(u, p, m)}

Didn't ask for this? Reply to this email.
— Cloud Nine
"""


def html_reset(u, p, m):
    return card(u, "Key renewed", "The Old Key No Longer Fits", "A new one has been made for you.",
                "Take your new key", invite_link(u, p, m), hint="Behind it: your new password.", note="Didn't ask for this? Reply to this email.")


EMAIL_RE = re.compile(r"^[^\s@\"<>,;]+@[^\s@\"<>,;]+\.[A-Za-z]{2,}$")
USER_RE = re.compile(r"^[A-Za-z0-9._-]{2,32}$")
URL_RE = re.compile(r"^https://[A-Za-z0-9.-]+(:\d+)?$|^https://<address>$")


# Common providers: address domain -> (server, port). Port 465 = TLS from the start, anything else = STARTTLS.
PROVIDERS = {
    ("gmail.com", "googlemail.com"): ("smtp.gmail.com", 465),
    ("outlook.com", "outlook.fr", "hotmail.com", "hotmail.fr", "live.com", "live.fr", "msn.com"): ("smtp-mail.outlook.com", 587),
    ("yahoo.com", "yahoo.fr", "ymail.com"): ("smtp.mail.yahoo.com", 465),
    ("icloud.com", "me.com", "mac.com"): ("smtp.mail.me.com", 587),
    ("gmx.com", "gmx.fr", "gmx.net", "gmx.de"): ("mail.gmx.net", 465),
    ("orange.fr", "wanadoo.fr"): ("smtp.orange.fr", 465),
    ("free.fr",): ("smtp.free.fr", 465),
    ("laposte.net",): ("smtp.laposte.net", 465),
    ("sfr.fr",): ("smtp.sfr.fr", 465),
}
SERVER_RE = re.compile(r"^[A-Za-z0-9.-]+(:\d{1,5})?$")


def account():
    """(user, password, host, port) from the environment; exits when it isn't set up."""
    user = os.environ.get("SMTP_USER") or os.environ.get("GMAIL_USER", "")
    pw = (os.environ.get("SMTP_PASSWORD") or os.environ.get("GMAIL_APP_PASSWORD", "")).replace(" ", "")
    server = os.environ.get("SMTP_SERVER", "").strip()
    if not user or not pw:
        sys.exit("no SMTP config")
    if server:
        if not SERVER_RE.match(server):
            sys.exit("invalid server")
        host, _, port = server.partition(":")
        return user, pw, host, int(port or 465)
    domain = user.rpartition("@")[2].lower()
    for names, (host, port) in PROVIDERS.items():
        if domain in names:
            return user, pw, host, port
    return user, pw, "smtp." + domain, 587


def connect():
    """Signed-in SMTP connection (always encrypted: TLS on 465, STARTTLS otherwise)."""
    user, pw, host, port = account()
    ctx = ssl.create_default_context()
    if port == 465:
        s = smtplib.SMTP_SSL(host, port, context=ctx, timeout=20)
    else:
        s = smtplib.SMTP(host, port, timeout=20); s.starttls(context=ctx)
    s.login(user, pw)
    return s, user


def main():
    if sys.argv[1:2] == ["check"]:
        try:
            connect()[0].quit()
        except smtplib.SMTPAuthenticationError:
            sys.exit("The server refused the address or password.")
        except (OSError, smtplib.SMTPException) as e:
            sys.exit(f"Couldn't reach the email server ({e.__class__.__name__}).")
        print("ok"); return
    mode, u, m = sys.argv[1:4]
    p = os.environ.get("INVITE_PASS", "")
    global text, html_body, SUBJECT
    if os.environ.get("INVITE_KIND") == "reset":
        text, html_body, SUBJECT = text_reset, html_reset, RESET_SUBJECT
    if not USER_RE.match(u) or not URL_RE.match(m) or not p:
        sys.exit("invalid input")
    if mode == "text":
        print(text(u, p, m)); return
    if mode != "send":
        sys.exit("unknown mode")
    to = sys.argv[4] if len(sys.argv) > 4 else ""
    if not EMAIL_RE.match(to):
        sys.exit("invalid email")
    s, gu = connect()
    msg = EmailMessage()
    msg["Subject"], msg["From"], msg["To"] = SUBJECT, f"Cloud Nine <{gu}>", to
    msg.set_content(text(u, p, m))
    msg.add_alternative(html_body(u, p, m), subtype="html")
    with s:
        s.send_message(msg)
    print("sent")


if __name__ == "__main__":
    main()
