# Cloud Nine - server edition installer for Windows (Docker Desktop). Start it with install.cmd.
# Asks for the music folder, starts everything, then you finish in the browser (admin password, public address,
# Deezer, email). Safe to re-run: never overwrites your settings or passwords, and updates older installs.
Set-Location $PSScriptRoot
function Say($t) { Write-Host $t -ForegroundColor Cyan }
function Fail($t) { Write-Host "X $t" -ForegroundColor Red; Read-Host 'Press Enter to close'; exit 1 }
function WriteLF($path, $text) { [IO.File]::WriteAllText((Join-Path $PSScriptRoot $path), ($text -replace "`r`n", "`n"), (New-Object Text.UTF8Encoding $false)) }
function RandomText($n) {
  $abc = [char[]]'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  $b = New-Object byte[] $n; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  -join ($b | ForEach-Object { $abc[$_ % $abc.Length] })
}
function HostTz {   # IANA name when this PowerShell can convert it (7+), else UTC
  try { $i = $null; if ([TimeZoneInfo]::TryConvertWindowsIdToIanaId([TimeZoneInfo]::Local.Id, [ref]$i)) { return $i } } catch { }
  return 'UTC'
}
function PublicUrl {
  $j = docker compose exec -T tailscale tailscale status --json --peers=false 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $j) { return '' }
  $n = (($j -join "`n") | ConvertFrom-Json).Self.DNSName
  if ($n -and $n.TrimEnd('.') -like '*.ts.net') { return 'https://' + $n.TrimEnd('.') } else { return '' }
}

Say '==> Docker Desktop'
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  $ok = Read-Host 'Docker Desktop is missing. Install it now with winget? [Y/n]'
  if ($ok -match '^[nN]') { Fail 'Install Docker Desktop (docker.com), start it, then run install.cmd again.' }
  winget install -e --id Docker.DockerDesktop --source winget --accept-package-agreements --accept-source-agreements
  if ($LASTEXITCODE -ne 0) { Fail 'Docker Desktop could not be installed (see above). Install it from docker.com, then run install.cmd again.' }
  Fail 'Docker Desktop installed: restart Windows, open Docker Desktop once, then run install.cmd again.'
}
docker info *> $null
if ($LASTEXITCODE -ne 0) {
  Say 'Starting Docker Desktop...'
  $exe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if (Test-Path $exe) { Start-Process $exe }
  for ($i = 0; $i -lt 60; $i++) { Start-Sleep 3; docker info *> $null; if ($LASTEXITCODE -eq 0) { break } }
  if ($LASTEXITCODE -ne 0) { Fail 'Docker Desktop is not running: open it, wait until it says "running", then run install.cmd again.' }
}

if (-not (Test-Path .env) -or -not (Test-Path secrets.env)) {
  Say '==> One question (the rest is in the browser)'
  $def = Join-Path $HOME 'Music\CloudNine'
  $music = Read-Host "Music folder [$def]"; if (-not $music) { $music = $def }
  New-Item -ItemType Directory -Force -Path $music | Out-Null
  $music = (Resolve-Path $music).Path -replace '\\', '/'
  if (-not (Test-Path .env)) { WriteLF '.env' "MUSIC_DIR=$music`nPUID=1000`nPGID=1000`nTS_HOSTNAME=cloudnine-pc`nTZ=$(HostTz)`n" }
  if (-not (Test-Path secrets.env)) {
    WriteLF 'secrets.env' ("# Cloud Nine secrets - keep private. NEVER change ND_PASSWORDENCRYPTIONKEY (all passwords depend on it).`n" +
      "ND_PASSWORDENCRYPTIONKEY=$(RandomText 40)`nTS_AUTHKEY=`n")
  }
}
# every install, new or older: the secret header the Cloud Nine page uses to sign people in to Navidrome
if (-not (Select-String -Path secrets.env -Pattern '^ND_REVERSEPROXYUSERHEADER=' -Quiet)) {
  $old = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'secrets.env'))
  WriteLF 'secrets.env' ($old.TrimEnd("`n") + "`n# Cloud Nine page -> Navidrome sign-in header (random, keep private)`nND_REVERSEPROXYUSERHEADER=X-Cn-User-$(RandomText 24)`n")
}
'data\navidrome', 'data\downtify', 'data\tailscale', 'data\portal', 'data\shared', 'data\tsrun' | ForEach-Object { New-Item -ItemType Directory -Force -Path $_ | Out-Null }

Say '==> Downloading and starting the apps (first time: a few minutes)'
docker compose pull -q --ignore-buildable; if ($LASTEXITCODE -ne 0) { Fail 'Download failed (internet connection?)' }
Say '==> Building Octo-Fiesta (first time: 5-15 min)'
docker compose build -q octo-fiesta; if ($LASTEXITCODE -ne 0) { Fail 'Octo-Fiesta could not be built (see above)' }
docker compose up -d;   if ($LASTEXITCODE -ne 0) { Fail 'Could not start the apps (see the message above)' }
for ($i = 0; $i -lt 90; $i++) {
  docker compose exec -T navidrome wget -qO- http://127.0.0.1:4533/ping *> $null; $a = $LASTEXITCODE
  docker compose exec -T navidrome wget -qO- http://127.0.0.1:8000/api/server/info *> $null
  if ($a -eq 0 -and $LASTEXITCODE -eq 0) { break }; Start-Sleep 2
}

if (Select-String -Path secrets.env -Pattern '^ADMIN_PASS=.' -Quiet) {   # an older install: the admin is already chosen
  Say '==> Admin accounts'
  docker compose run --rm tools init; if ($LASTEXITCODE -ne 0) { Fail 'Admin setup failed (see above)' }
  docker compose restart portal *> $null
}
$url = PublicUrl
if ($url) { try { Set-Content -Path (Join-Path $PSScriptRoot '..\invite\site\config.js') -Value "window.CLOUD_NINE_URL = `"$url`";" -Encoding ascii } catch { } }   # for previews of the invitation page
for ($i = 0; $i -lt 30 -and -not (Test-Path data\portal\settings.json) -and -not (Test-Path data\portal\setup-code); $i++) { Start-Sleep 1 }
$code = if (Test-Path data\portal\setup-code) { (Get-Content data\portal\setup-code -Raw).Trim() } else { '' }

Write-Host ''
if ($code) {
  Write-Host '================ * Almost there * ================' -ForegroundColor Yellow
  Write-Host '  Your browser opens the Cloud Nine setup (http://localhost:4533/_cn/setup)'
  Write-Host "  Setup code:  $code"
  Write-Host '  It asks for the admin password and signs you in to Tailscale (the public address).'
  Write-Host '=================================================='
  Start-Process "http://localhost:4533/_cn/setup?code=$code"
} else {
  Write-Host '================ * Cloud Nine is ready * ================' -ForegroundColor Yellow
  Write-Host "  Cloud Nine page:  http://localhost:4533   (sign in as admin -> Admin)"
  Write-Host "  Public address:   $(if ($url) { $url } else { '(not signed in to Tailscale yet: Cloud Nine page -> Admin)' })"
  Write-Host '  Terminal:         cn adduser <name> [email] | resetpw | deluser | status | logs [app] | deezer'
  Write-Host '=========================================================='
}
Write-Host '  Docker Desktop must be running (Settings > General > "Start when you sign in").'
Read-Host 'Press Enter to close'
