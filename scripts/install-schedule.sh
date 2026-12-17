#!/bin/sh
# Installs Cloud Nine's on-hours timer (Settings → Server → On-hours) on a Linux machine with systemd. Run as root:
#   sh scripts/install-schedule.sh desktop|server /path/to/cloud-nine
# Copies scripts/cn-schedule root-owned to /usr/local/lib/cloudnine/, writes /etc/cloudnine-schedule.conf (the only
# place its commands come from) and enables cn-schedule.timer (every minute). Safe to re-run.
set -eu
ED=$1; DIR=$(cd "$2" && pwd)
# shellcheck disable=SC2015  # either command missing -> skip
command -v systemctl >/dev/null && command -v python3 >/dev/null || { echo "  (on-hours: needs systemd and python3, skipped)"; exit 0; }
install -d -o root -g root -m 755 /usr/local/lib/cloudnine
install -o root -g root -m 755 "$DIR/scripts/cn-schedule" /usr/local/lib/cloudnine/cn-schedule
if [ "$ED" = desktop ]; then
  START=/usr/local/bin/music\ on; STOP=/usr/local/bin/music\ off
else
  DC="$(command -v docker) compose --project-directory $DIR/server"
  START="$DC up -d --remove-orphans"; STOP="$DC stop"
fi
SLEEP=yes; command -v rtcwake >/dev/null && [ -e /sys/class/rtc/rtc0/wakealarm ] || SLEEP=no
umask 022
printf '# Cloud Nine on-hours (scripts/install-schedule.sh). Commands run as root: keep this file root-owned.\nSETTINGS=%s\nSTATUS=%s\nSTART=%s\nSTOP=%s\nSLEEP=%s\n' \
  "$DIR/server/data/portal/settings.json" "$DIR/server/data/portal/schedule-status.json" "$START" "$STOP" "$SLEEP" \
  > /etc/cloudnine-schedule.conf
chown root:root /etc/cloudnine-schedule.conf; chmod 644 /etc/cloudnine-schedule.conf
printf '[Unit]\nDescription=Cloud Nine on-hours (Settings → Server → On-hours)\n[Service]\nType=oneshot\nExecStart=/usr/bin/env python3 -I /usr/local/lib/cloudnine/cn-schedule\n' \
  > /etc/systemd/system/cn-schedule.service
printf '[Unit]\nDescription=Cloud Nine on-hours, every minute\n[Timer]\nOnBootSec=45s\nOnCalendar=*-*-* *:*:00\nAccuracySec=5s\n[Install]\nWantedBy=timers.target\n' \
  > /etc/systemd/system/cn-schedule.timer
systemctl daemon-reload
systemctl enable --now cn-schedule.timer >/dev/null 2>&1
echo "  on-hours timer installed (set the hours on the Cloud Nine page → Settings → Server → On-hours; sleep/wake: $SLEEP)"
