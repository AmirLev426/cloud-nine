"""Cloud Nine admin commands, server edition. Runs inside the 'tools' container (started by ./cn or cn.cmd).

  cn init                      first run: admin in both apps, Downtify linked to Navidrome (done by the installer)
  cn adduser NAME [EMAIL]      new account in both apps + invitation (emailed when email is set up, else printed)
  cn resetpw NAME              new password in both apps + message (emailed to the saved address, else printed)
  cn deluser NAME              delete from both apps (asks to type the name again)
  cn url                       the public address

Settings come from the Cloud Nine page (data/portal) or, for older installs, secrets.env (ADMIN_PASS,
GMAIL_USER, GMAIL_APP_PASSWORD); PUBLIC_URL from the wrapper.
"""
import json, os, re, secrets, string, subprocess, sys

APP = os.environ.get("CN_APP", "/app") + "/scripts"
USER_RE = re.compile(r"^[A-Za-z0-9._-]{2,32}$")
EMAIL_RE = re.compile(r"^[^\s@\"<>,;]+@[^\s@\"<>,;]+\.[A-Za-z]{2,}$")
URL = os.environ.get("PUBLIC_URL") or "https://<address>"


def portal(name):
    try:
        with open(os.environ.get("CN_DATA", "/app/server/data/portal") + f"/{name}.json") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


ADMIN = portal("secrets").get("admin_pass") or os.environ.get("ADMIN_PASS", "")
os.environ["SMTP_USER"] = portal("settings").get("gmail_user") or os.environ.get("GMAIL_USER", "")
os.environ["SMTP_PASSWORD"] = portal("secrets").get("gmail_app_password") or os.environ.get("GMAIL_APP_PASSWORD", "")
os.environ["SMTP_SERVER"] = portal("settings").get("smtp_server", "")


def accounts(mode, **extra):
    """Run music-accounts.py (shared with the PC edition). Returns its stdout; exits on failure."""
    env = {**os.environ, "ND_ADMIN": "admin", "ND_PASS": ADMIN, "DT_ADMIN": "admin", "DT_PASS": ADMIN,
           "ND_LINK_URL": "http://127.0.0.1:4533", **extra}
    r = subprocess.run([sys.executable, "-I", "-B", f"{APP}/music-accounts.py", mode], env=env, stdout=subprocess.PIPE, text=True)
    if r.returncode:
        sys.exit(r.returncode)
    return r.stdout.strip()


def deliver(user, password, email, kind):
    env = {**os.environ, "INVITE_PASS": password, **({"INVITE_KIND": "reset"} if kind == "reset" else {})}
    inv = [sys.executable, "-I", "-B", f"{APP}/music-invite.py"]
    if email and os.environ["SMTP_USER"] and os.environ["SMTP_PASSWORD"]:
        if subprocess.run(inv + ["send", user, URL, email], env=env, stdout=subprocess.DEVNULL).returncode == 0:
            print(f"✉ Sent to {email}."); return
        print("✗ Sending failed (check the email settings on the Cloud Nine page). Send this yourself:")
    else:
        print("Send this to them yourself (it contains their login — only to them):")
    text = subprocess.run(inv + ["text", user, URL], env=env, stdout=subprocess.PIPE, text=True).stdout
    print("\n" + text)


def main():
    a = sys.argv[1:]
    cmd = a[0] if a else ""
    if cmd == "url":
        print(URL); return
    if len(ADMIN) < 8:
        sys.exit("No admin password yet: finish the setup on the Cloud Nine page first (http://<machine>:4533)")
    if cmd == "init":
        accounts("init"); return
    if cmd not in ("adduser", "resetpw", "deluser") or len(a) < 2:
        sys.exit(__doc__)
    user = a[1]
    if not USER_RE.match(user):
        sys.exit("Username: letters, digits, . _ - only (2-32 chars)")
    if cmd == "deluser":
        if input(f"This permanently deletes '{user}' from both apps. Type the name again to confirm: ").strip() != user:
            print("Doesn't match — cancelled, nothing deleted."); return
        accounts("delete", NEW_USER=user)
        print(f"🗑  '{user}' removed."); return
    pw = "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(16))
    if cmd == "adduser":
        email = a[2] if len(a) > 2 else ""
        if email and not EMAIL_RE.match(email):
            sys.exit("That doesn't look like an email address.")
        accounts("create", NEW_USER=user, NEW_PASS=pw, NEW_EMAIL=email)
        deliver(user, pw, email, "invite")
    else:
        email = accounts("reset", NEW_USER=user, NEW_PASS=pw)
        deliver(user, pw, email, "reset")


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        print("\nCancelled.")
