# Cloud Nine in one image: the Cloud Nine page + Navidrome + Octo-Fiesta + Downtify + Tailscale.
# Build from the repository root:   docker build -f server/image/Dockerfile -t cloudnine .
# Run (see server/README.md, "One container"):
#   docker run -d --name cloudnine --restart unless-stopped -p 4533:4530 -p 8000:4531 \
#     -v /path/to/music:/music -v /path/to/cloudnine-data:/data ghcr.io/amirlev426/cloudnine
# Versions are the same pins as server/compose.yaml; bump them together.

# Octo-Fiesta v0.11 + Cloud Nine's three patches (see patches/octo-fiesta/Dockerfile), as one
# self-contained program for Alpine (no .NET runtime needed in the final image)
FROM --platform=$BUILDPLATFORM mcr.microsoft.com/dotnet/sdk:9.0 AS octo
ARG TARGETARCH
ARG REF=b6a48b8b4d790baa9794ce9d9712e186e388a91a
WORKDIR /src
RUN git init -q . && git fetch -q --depth 1 https://github.com/V1ck3s/octo-fiesta "$REF" && git checkout -q FETCH_HEAD
COPY patches/octo-fiesta/*.patch ./
RUN git apply album-dedup.patch && git apply download-external.patch && git apply artist-page.patch \
 && dotnet test octo-fiesta.Tests -c Release --nologo -v q \
 && RID=linux-musl-$([ "$TARGETARCH" = arm64 ] && echo arm64 || echo x64) \
 && dotnet publish octo-fiesta/octo-fiesta.csproj -c Release -r "$RID" --self-contained true \
      -p:Version=0.11.0-cn8 -o /out

FROM deluan/navidrome:0.64.2 AS navidrome
FROM tailscale/tailscale:v1.104 AS tailscale

# Base: Downtify, pinned (patches/deezer.py is made for this exact build); Alpine with Python and ffmpeg
FROM ghcr.io/henriquesebastiao/downtify@sha256:5f288efa615440aaa441798015de640da037e85e42d9ed790eb0138b5992eabd
RUN apk add --no-cache libstdc++ libgcc icu-libs          # what the self-contained Octo-Fiesta needs
COPY --from=navidrome /app/navidrome /opt/navidrome/navidrome
COPY --from=tailscale /usr/local/bin/tailscale /usr/local/bin/tailscaled /usr/local/bin/containerboot /usr/local/bin/
COPY --from=octo /out /opt/octo-fiesta
COPY patches/deezer.py /downtify/downtify/deezer.py
COPY scripts/ /cn/scripts/
COPY invite/site/ /cn/invite/site/
COPY server/portal/ /cn/server/portal/
COPY server/run/ /cn/server/run/
COPY server/tailscale/ /cn/server/tailscale/
COPY server/cn.py server/image/start.py /cn/server/
RUN rm -rf /downloads && ln -s /music /downloads && mkdir -p /music /data && chmod 777 /music /data \
 && printf '#!/bin/sh\n# cn adduser NAME [EMAIL] | resetpw NAME | deluser NAME (inside the container: docker exec -it cloudnine cn …)\nset -a; . /data/secrets.env; set +a\nexec env CN_APP=/cn CN_DATA=/data/portal python3 -I -B /cn/server/cn.py "$@"\n' > /usr/local/bin/cn \
 && chmod 755 /usr/local/bin/cn
ENV TZ=UTC
VOLUME ["/music", "/data"]
EXPOSE 4530 4531
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s CMD wget -qO- http://127.0.0.1:4530/_cn/health >/dev/null || exit 1
ENTRYPOINT ["python3", "-I", "-B", "-u", "/cn/server/start.py"]
