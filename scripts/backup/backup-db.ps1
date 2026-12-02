param(
  [string]$Database = "netplus",
  [string]$OutDir = ".data/backups",
  [string]$DbHost = "localhost",
  [string]$DbUser = "postgres"
)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$file = Join-Path $OutDir "$Database-$stamp.dump"
Write-Host "Backing up $Database to $file"
& pg_dump -U $DbUser -h $DbHost -Fc -d $Database -f $file
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }
& pg_restore --list $file | Out-Null
if ($LASTEXITCODE -ne 0) { throw "backup verification failed" }
$hash = (Get-FileHash $file -Algorithm SHA256).Hash
"$stamp  $Database  $file  $hash" | Out-File -Append -Encoding utf8 (Join-Path $OutDir "backups.log")
Write-Host "OK $file"
Write-Host "SHA256 $hash"
Write-Host "Encrypt this file before storing it off-host. It contains user/session/audit data."
