# Cloud Nine admin commands (Windows): cn adduser NAME [EMAIL] | resetpw NAME | deluser NAME | url | status | logs [app] | restart | setup-code
# (all of this is also on the Cloud Nine page: http://localhost:4533 -> Settings)
Set-Location $PSScriptRoot
switch ($args[0]) {
  'status'  { docker compose ps; exit }
  'logs'    { $app = if ($args[1]) { $args[1] } else { 'portal' }; docker compose logs --tail 50 $app; exit }
  'restart' { docker compose up -d --force-recreate --remove-orphans; exit }
  'setup-code' { if (Test-Path data\portal\setup-code) { Get-Content data\portal\setup-code } else { 'Setup is already done: sign in on the Cloud Nine page as admin.' }; exit }
}
$url = ''
$j = docker compose exec -T tailscale tailscale status --json --peers=false 2>$null
if ($LASTEXITCODE -eq 0 -and $j) { $n = (($j -join "`n") | ConvertFrom-Json).Self.DNSName; if ($n -and $n.TrimEnd('.') -like '*.ts.net') { $url = 'https://' + $n.TrimEnd('.') } }
docker compose run --rm -e "PUBLIC_URL=$url" tools @args
