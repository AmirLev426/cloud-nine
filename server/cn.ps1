# Cloud Nine admin commands (Windows): cn adduser NAME [EMAIL] | resetpw NAME | deluser NAME | url | status | logs [app] | restart | deezer
Set-Location $PSScriptRoot
switch ($args[0]) {
  'status'  { docker compose ps; exit }
  'logs'    { $app = if ($args[1]) { $args[1] } else { 'downtify' }; docker compose logs --tail 50 $app; exit }
  'restart' { docker compose up -d --force-recreate; exit }
  'deezer'  {
    $arl = [Net.NetworkCredential]::new('', (Read-Host 'Deezer ARL (hidden; a throwaway free account, never your main one)' -AsSecureString)).Password
    if ($arl -notmatch '^[0-9a-fA-F]+$') { Write-Host 'X An ARL is a long string of 0-9 and a-f: nothing changed'; exit 1 }
    $lines = @(Get-Content secrets.env | Where-Object { $_ -notmatch '^Deezer__Arl=' }) + "Deezer__Arl=$arl"
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'secrets.env'), (($lines -join "`n") + "`n"), (New-Object Text.UTF8Encoding $false))
    docker compose up -d --force-recreate octo-fiesta; if ($LASTEXITCODE -eq 0) { Write-Host 'Saved: Deezer results show up in search now' }; exit
  }
}
$url = ''
$j = docker compose exec -T tailscale tailscale status --json --peers=false 2>$null
if ($LASTEXITCODE -eq 0 -and $j) { $n = (($j -join "`n") | ConvertFrom-Json).Self.DNSName; if ($n -and $n.TrimEnd('.') -like '*.ts.net') { $url = 'https://' + $n.TrimEnd('.') } }
docker compose run --rm -e "PUBLIC_URL=$url" tools @args
