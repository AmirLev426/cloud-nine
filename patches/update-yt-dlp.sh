#!/bin/sh
# Puts the latest yt-dlp (+ yt-dlp-ejs, its YouTube signature solver) in patches/pylib, which Downtify
# loads ahead of its own copy (PYTHONPATH in compose.yaml). Run it when downloads start failing with
# "Signature solving failed" / "The page needs to be reloaded", then restart Downtify.
# Wheels come from PyPI and are checked against PyPI's sha256 before use.
set -eu
dir=$(cd "$(dirname "$0")" && pwd)/pylib
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
for pkg in yt-dlp yt-dlp-ejs; do
  curl -fsSL "https://pypi.org/pypi/$pkg/json" -o "$tmp/$pkg.json"
  set -- $(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); w=[u for u in d["urls"] if u["filename"].endswith("-py3-none-any.whl")][0]; print(d["info"]["version"], w["url"], w["digests"]["sha256"])' "$tmp/$pkg.json")
  echo "$pkg $1"
  curl -fsSL "$2" -o "$tmp/$pkg.whl"
  echo "$3  $tmp/$pkg.whl" | sha256sum -c --quiet
  mkdir -p "$tmp/new"; python3 -m zipfile -e "$tmp/$pkg.whl" "$tmp/new"
done
rm -rf "$dir.old"; [ -d "$dir" ] && mv "$dir" "$dir.old"
mv "$tmp/new" "$dir"; rm -rf "$dir.old"
echo "installed in $dir"
