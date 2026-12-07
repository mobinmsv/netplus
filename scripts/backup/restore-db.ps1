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
$tempFile = $null
$restoreFile = $DumpFile
try {
  if ($DumpFile -match '\.gpg$') {
    $passphrase = $env:NETPLUS_BACKUP_PASSPHRASE
    if ([string]::IsNullOrWhiteSpace($passphrase)) {
      throw "NETPLUS_BACKUP_PASSPHRASE is required to restore an encrypted dump"
    }
    $gpg = (Get-Command gpg -ErrorAction Stop).Source
    $tempFile = Join-Path ([System.IO.Path]::GetTempPath()) ("netplus-restore-" + [guid]::NewGuid().ToString("N") + ".dump")
    $passFile = Join-Path $env:TEMP ("netplus-restore-pass-" + [guid]::NewGuid().ToString("N"))
    try {
      [System.IO.File]::WriteAllText($passFile, $passphrase, [System.Text.UTF8Encoding]::new($false))
      & $gpg --batch --yes --pinentry-mode loopback --passphrase-file $passFile --decrypt --output $tempFile $DumpFile
      if ($LASTEXITCODE -ne 0) { throw "gpg decryption failed" }
    } finally {
      Remove-Item -LiteralPath $passFile -Force -ErrorAction SilentlyContinue
    }
    $restoreFile = $tempFile
  }
  $exists = ((& psql -U $DbUser -h $DbHost -tAc "SELECT 1 FROM pg_database WHERE datname='$TargetDatabase'" | Out-String)).Trim()
  if (-not $exists) {
    & createdb -U $DbUser -h $DbHost $TargetDatabase
    if ($LASTEXITCODE -ne 0) { throw "createdb failed" }
  }
  if (-not $Force) {
    $answer = Read-Host "Restore will overwrite objects in '$TargetDatabase'. Type RESTORE to continue"
    if ($answer -ne "RESTORE") { Write-Host "Aborted"; exit 1 }
  }
  & pg_restore -U $DbUser -h $DbHost -d $TargetDatabase --clean --if-exists $restoreFile
  if ($LASTEXITCODE -ne 0) { throw "pg_restore reported errors; inspect output" }
  Write-Host "Restore completed into $TargetDatabase"
  Write-Host "Run: SELECT count(*) FROM users; SELECT count(*) FROM audit_events; and a login smoke test."
} finally {
  if ($tempFile -and (Test-Path -LiteralPath $tempFile)) {
    Remove-Item -LiteralPath $tempFile -Force
  }
}
