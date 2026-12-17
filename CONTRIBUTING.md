# Contributing

Issues and pull requests are welcome. Start with [HOW-IT-WORKS.md](HOW-IT-WORKS.md): it maps the pieces and
where each feature lives.

## Checks before a pull request
```sh
python3 -I -B tests/test_login_link.py          # invitation link round trip
python3 -m py_compile server/portal/portal.py server/cn.py server/image/start.py scripts/*.py
for f in server/portal/static/*.js invite/site/*.js; do node --check "$f"; done
shellcheck -s sh server/lib.sh -x server/cn server/install.sh server/run/*.sh scripts/*.sh
shellcheck setup.sh scripts/music scripts/feishin-music
```
Pull requests also build and smoke-test the one-container image (`.github/workflows/image.yml`).
