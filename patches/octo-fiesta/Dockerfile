# Octo-Fiesta v0.11 + album-dedup.patch: search no longer lists a Deezer album you already have
# (same title + artist, local copy has at least as many tracks); a partial local album is replaced
# by the fuller Deezer one. substreamer-server-search.patch (local only): keeps Substreamer's library
# sync unfinished so its search still asks the server (see SubstreamerSearchSentinel.cs). Built by setup.sh / `music on`. Drop this folder and go back to the
# ghcr.io/v1ck3s/octo-fiesta image once upstream ships the fix: https://github.com/V1ck3s/octo-fiesta/pull/371
FROM mcr.microsoft.com/dotnet/sdk:9.0 AS build
ARG REF=b6a48b8b4d790baa9794ce9d9712e186e388a91a   # tag v0.11
WORKDIR /src
RUN git init -q . && git fetch -q --depth 1 https://github.com/V1ck3s/octo-fiesta "$REF" && git checkout -q FETCH_HEAD
COPY album-dedup.patch substreamer-server-search.patch ./
RUN git apply album-dedup.patch && git apply substreamer-server-search.patch \
 && dotnet test octo-fiesta.Tests -c Release --nologo -v q \
 && dotnet publish octo-fiesta/octo-fiesta.csproj -c Release -p:Version=0.11.0-cn6 -o /app/publish

FROM mcr.microsoft.com/dotnet/aspnet:9.0
WORKDIR /app
RUN mkdir -p /app/downloads
COPY --from=build /app/publish .
EXPOSE 8080
ENV ASPNETCORE_URLS=http://+:8080
ENTRYPOINT ["dotnet", "octo-fiesta.dll"]
