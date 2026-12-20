# Cloud Nine in one image: the Cloud Nine page + Navidrome + Downtify + Tailscale (+ the sources slot for an optional add-on).
# Build from the repository root:   docker build -f server/image/Dockerfile -t cloudnine .
# Run (see server/README.md, "One container"):
#   docker run -d --name cloudnine --restart unless-stopped -p 4533:4530 -p 8000:4531 \
#     -v /path/to/music:/music -v /path/to/cloudnine-data:/data ghcr.io/amirlev426/cloudnine
# Versions are the same pins as server/compose.yaml; bump them together.

FROM deluan/navidrome:0.65.0 AS navidrome
FROM tailscale/tailscale:v1.104 AS tailscale

# Base: Downtify, pinned (patches/deezer.py is made for this exact build); Alpine with Python and ffmpeg
FROM ghcr.io/henriquesebastiao/downtify@sha256:f8a066b392bae83aaca2e5e99e28657a905ce8f1f3c1706df0a30173cdb10d66
RUN apk add --no-cache libstdc++ libgcc icu-libs          # what self-contained add-ons (Settings → Music → Sources) need
COPY --from=navidrome /app/navidrome /opt/navidrome/navidrome
COPY --from=tailscale /usr/local/bin/tailscale /usr/local/bin/tailscaled /usr/local/bin/containerboot /usr/local/bin/
COPY patches/deezer.py /downtify/downtify/deezer.py
# song matching fixes, see the file (off: -e DOWNTIFY_PREFER_EXPLICIT=0 / DOWNTIFY_STRICT_MATCH=0)
COPY patches/prefer-explicit/sitecustomize.py /cn/patches/
COPY scripts/music-accounts.py scripts/music-invite.py /cn/scripts/
COPY invite/site/ /cn/invite/site/
COPY server/portal/ /cn/server/portal/
COPY server/run/ /cn/server/run/
COPY server/tailscale/ /cn/server/tailscale/
COPY server/cn.py server/image/start.py /cn/server/
RUN rm -rf /downloads && ln -s /music /downloads && mkdir -p /music /data && chmod 777 /music /data \
 && printf '#!/bin/sh\n# cn adduser NAME [EMAIL] | resetpw NAME | deluser NAME (inside the container: docker exec -it cloudnine cn …)\nset -a; . /data/secrets.env; set +a\nexec env CN_APP=/cn CN_DATA=/data/portal python3 -I -B /cn/server/cn.py "$@"\n' > /usr/local/bin/cn \
 && chmod 755 /usr/local/bin/cn
ENV TZ=UTC PYTHONPATH=/cn/patches
VOLUME ["/music", "/data"]
EXPOSE 4530 4531
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s CMD wget -qO- http://127.0.0.1:4530/_cn/health >/dev/null || exit 1
ENTRYPOINT ["python3", "-I", "-B", "-u", "/cn/server/start.py"]
