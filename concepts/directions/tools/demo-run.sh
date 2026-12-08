#!/bin/bash
# Throwaway Cloud Nine demo for screenshots: Navidrome + Cloud Nine page on 127.0.0.1:4640,
# demo library of silent tracks + Creative Commons covers. Separate from the real server.
# Remove with:  sudo docker rm -f cn-demo-nd cn-demo-portal
set -e
S=/tmp/claude-1000/s/355413167956/scratchpad
mkdir -p "$S"/demo-run/{nd,portal,shared}; chown -R 1000:1000 "$S"/demo-run
HDR=X-CnDemo-$(openssl rand -hex 6)
docker rm -f cn-demo-nd cn-demo-portal >/dev/null 2>&1 || true
docker run -d --name cn-demo-nd --user 1000:1000 -p 127.0.0.1:4640:4530 \
  -e ND_ADDRESS=127.0.0.1 -e ND_REVERSEPROXYWHITELIST=127.0.0.1/32 -e ND_REVERSEPROXYUSERHEADER="$HDR" \
  -e ND_PASSWORDENCRYPTIONKEY="demo-$(openssl rand -hex 8)" -e ND_SCANSCHEDULE=1m \
  -e ND_ENABLEINSIGHTSCOLLECTOR=false -e ND_ENABLEEXTERNALSERVICES=false \
  -v "$S/demo-run/nd:/data" -v "$S/demo-lib:/music:ro" deluan/navidrome:0.64.2 >/dev/null
docker run -d --name cn-demo-portal --user 1000:1000 --network container:cn-demo-nd \
  -e ND_REVERSEPROXYUSERHEADER="$HDR" -e TZ=Europe/Paris \
  -v /home/levi/Music/music-server:/app:ro -v "$S/demo-run/portal:/data" -v "$S/demo-run/shared:/shared" -v "$S/demo-lib:/music" \
  --entrypoint python3 python:3.13-alpine -I -B -u /app/server/portal/portal.py >/dev/null
echo "demo started: http://127.0.0.1:4640"
