# Cloud Nine admin commands (Windows): cn adduser NAME [EMAIL] | resetpw NAME | deluser NAME | url | status | logs [app] | restart | deezer | setup-code
# (all of this is also on the Cloud Nine page: http://localhost:4533 -> Admin)
Set-Location $PSScriptRoot
switch ($args[0]) {
  'status'  { docker compose ps; exit }
  'logs'    { $app = if ($args[1]) { $args[1] } else { 'portal' }; docker compose logs --tail 50 $app; exit }
  'restart' { docker compose up -d --force-recreate; exit }
  'setup-code' { if (Test-Path data\portal\setup-code) { Get-Content data\portal\setup-code } else { 'Setup is already done: sign in on the Cloud Nine page as admin.' }; exit }
  'deezer'  {
    $arl = [Net.NetworkCredential]::new('', (Read-Host 'Deezer ARL (hidden; a throwaway free account, never your main one)' -AsSecureString)).Password
    if ($arl -notmatch '^[0-9a-zA-Z]+$') { Write-Host 'X An ARL is a long string of letters and digits: nothing changed'; exit 1 }
    New-Item -ItemType Directory -Force -Path data\shared | Out-Null
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'data\shared\deezer.arl'), "$arl`n", (New-Object Text.UTF8Encoding $false))
    Write-Host 'Saved: Octo-Fiesta restarts with it within a few seconds'; exit
  }
}
$url = ''
$j = docker compose exec -T tailscale tailscale status --json --peers=false 2>$null
if ($LASTEXITCODE -eq 0 -and $j) { $n = (($j -join "`n") | ConvertFrom-Json).Self.DNSName; if ($n -and $n.TrimEnd('.') -like '*.ts.net') { $url = 'https://' + $n.TrimEnd('.') } }
docker compose run --rm -e "PUBLIC_URL=$url" tools @args
