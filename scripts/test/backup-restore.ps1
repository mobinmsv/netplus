param(
  [string]$SourceDatabase = "netplus",
  [string]$TargetDatabase = "netplus_restore_test",
  [string]$DbHost = "localhost",
  [string]$DbUser = "postgres"
)
$ErrorActionPreference = "Stop"

function Invoke-Psql([string]$query, [string]$database = "") {
  $arguments = @("-U", $DbUser, "-h", $DbHost, "-tA", "-c", $query)
  if ($database) { $arguments = @("-U", $DbUser, "-h", $DbHost, "-d", $database, "-tA", "-c", $query) }
  $output = & psql @arguments 2>$null
  return (($output | Out-String).Trim())
}

$outDir = ".data/backups"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dump = Join-Path $outDir "$SourceDatabase-test-$stamp.dump"
& pg_dump -U $DbUser -h $DbHost -Fc -d $SourceDatabase -f $dump
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }

$existing = Invoke-Psql "SELECT 1 FROM pg_database WHERE datname='$TargetDatabase'"
if ($existing) { & dropdb -U $DbUser -h $DbHost --if-exists $TargetDatabase }
& createdb -U $DbUser -h $DbHost $TargetDatabase
if ($LASTEXITCODE -ne 0) { throw "createdb failed" }
& pg_restore -U $DbUser -h $DbHost -d $TargetDatabase --no-owner --no-privileges $dump
if ($LASTEXITCODE -ne 0) { throw "pg_restore failed" }

$users = Invoke-Psql "SELECT count(*) FROM users" $TargetDatabase
$apps = Invoke-Psql "SELECT count(*) FROM applications" $TargetDatabase
$audit = Invoke-Psql "SELECT count(*) FROM audit_events" $TargetDatabase
$migrations = Invoke-Psql "SELECT count(*) FROM schema_migrations" $TargetDatabase
Write-Host "Restore verified: users=$users applications=$apps audit=$audit migrations=$migrations"
if ([int]$migrations -lt 1) { throw "schema_migrations missing" }
& dropdb -U $DbUser -h $DbHost $TargetDatabase
Write-Host "Test database dropped. Dump retained at $dump"
