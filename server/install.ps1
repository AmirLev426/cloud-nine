# Cloud Nine - server edition installer for Windows (Docker Desktop). Start it with install.cmd.
# Asks 5 things, then runs by itself. Safe to re-run (never overwrites your settings or passwords).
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
  Say '==> Questions (the rest runs by itself)'
  $def = Join-Path $HOME 'Music\CloudNine'
  $music = Read-Host "Music folder [$def]"; if (-not $music) { $music = $def }
  New-Item -ItemType Directory -Force -Path $music | Out-Null
  $music = (Resolve-Path $music).Path -replace '\\', '/'
  do { $pass = Read-Host 'Choose the admin password (both apps, 8+ characters)' } while ($pass.Length -lt 8)
  $hn = Read-Host 'Name of the public address, must not be used by another of your devices [cloudnine-pc]'; if (-not $hn) { $hn = 'cloudnine-pc' }
  $key = Read-Host 'Tailscale auth key (Enter = sign in with a link instead)'
  $arl = [Net.NetworkCredential]::new('', (Read-Host 'Deezer ARL for Deezer results in search (hidden; Enter = skip, add it later with: cn deezer)' -AsSecureString)).Password
  if (-not (Test-Path .env)) { WriteLF '.env' "MUSIC_DIR=$music`nPUID=1000`nPGID=1000`nTS_HOSTNAME=$hn`nTZ=$(HostTz)`n" }
  if (-not (Test-Path secrets.env)) {
    WriteLF 'secrets.env' ("# Cloud Nine secrets - keep private. NEVER change ND_PASSWORDENCRYPTIONKEY (all passwords depend on it).`n" +
      "ND_PASSWORDENCRYPTIONKEY=$(RandomText 40)`nADMIN_PASS=$pass`nTS_AUTHKEY=$key`n" +
      "# Optional: Deezer ARL of a throwaway free Deezer account (Deezer results in search). Change it with: cn deezer`nDeezer__Arl=$arl`n" +
      "# Optional, to email invitations: a Gmail address + its App Password (myaccount.google.com/apppasswords)`nGMAIL_USER=`nGMAIL_APP_PASSWORD=`n")
  }
}
'data\navidrome', 'data\downtify', 'data\tailscale' | ForEach-Object { New-Item -ItemType Directory -Force -Path $_ | Out-Null }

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

Say '==> Admin accounts'
docker compose run --rm tools init; if ($LASTEXITCODE -ne 0) { Fail 'Admin setup failed (see above)' }

Say '==> Public address (Tailscale)'
$url = PublicUrl; $shown = ''
for ($i = 0; -not $url -and $i -lt 100; $i++) {
  $l = (docker compose logs tailscale 2>&1 | Select-String -Pattern 'https://login\.tailscale\.com/a/[A-Za-z0-9]+' -AllMatches | Select-Object -Last 1).Matches.Value
  if ($l -and $l -ne $shown) { Write-Host "Sign in to Tailscale in your browser (waiting up to 5 min): $l"; Start-Process $l; $shown = $l }
  Start-Sleep 3; $url = PublicUrl
}

if ($url) { try { Set-Content -Path (Join-Path $PSScriptRoot '..\invite\site\config.js') -Value "window.CLOUD_NINE_URL = `"$url`";" -Encoding ascii } catch { } }   # for previews of the invitation page

Write-Host ''
Write-Host '================ * Cloud Nine is ready * ================' -ForegroundColor Yellow
Write-Host "  Public address:   $(if ($url) { $url } else { '(not signed in to Tailscale yet: run install.cmd again)' })"
if ($url) { Write-Host "  Invitation page:  $url/welcome/" }
Write-Host '  On this PC:       http://localhost:4533 (music)   http://localhost:8000 (downloads)   login: admin'
Write-Host '  Invite someone:   cn adduser <name> [email]      (in this folder)'
Write-Host '  Other commands:   cn resetpw <name>  |  cn deluser <name>  |  cn status  |  cn deezer'
Write-Host '  Docker Desktop must be running (Settings > General > "Start when you sign in").'
Write-Host '=========================================================='
Read-Host 'Press Enter to close'
