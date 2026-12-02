param(
  [Parameter(Mandatory = $true)][string]$DumpFile,
  [Parameter(Mandatory = $true)][string]$TargetDatabase,
  [string]$DbHost = "localhost",
  [string]$DbUser = "postgres",
  [switch]$Force
)
$ErrorActionPreference = "Stop"
if ($TargetDatabase -notmatch "_restore$|_test$") {
  throw "Refusing to restore into '$TargetDatabase'. Target name must end in _restore or _test."
}
if (-not (Test-Path -LiteralPath $DumpFile)) { throw "Dump file not found: $DumpFile" }
$exists = [string](& psql -U $DbUser -h $DbHost -tAc "SELECT 1 FROM pg_database WHERE datname='$TargetDatabase'")
$exists = $exists.Trim()
if (-not $exists) {
  & createdb -U $DbUser -h $DbHost $TargetDatabase
  if ($LASTEXITCODE -ne 0) { throw "createdb failed" }
}
if (-not $Force) {
  $answer = Read-Host "Restore will overwrite objects in '$TargetDatabase'. Type RESTORE to continue"
  if ($answer -ne "RESTORE") { Write-Host "Aborted"; exit 1 }
}
& pg_restore -U $DbUser -h $DbHost -d $TargetDatabase --clean --if-exists $DumpFile
if ($LASTEXITCODE -ne 0) { throw "pg_restore reported errors; inspect output" }
Write-Host "Restore completed into $TargetDatabase"
Write-Host "Run: SELECT count(*) FROM users; SELECT count(*) FROM audit_events; and a login smoke test."
