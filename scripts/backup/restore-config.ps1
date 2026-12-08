param(
  [Parameter(Mandatory = $true)][string]$ArchiveFile,
  [string]$TargetDir = ".data/config-restore",
  [switch]$Force
)
$ErrorActionPreference = "Stop"
if (-not (Test-Path -LiteralPath $ArchiveFile)) { throw "config archive not found: $ArchiveFile" }
$restoreFile = $ArchiveFile
$decrypted = $null
try {
  if ($ArchiveFile -match '\.gpg$') {
    $passphrase = $env:NETPLUS_BACKUP_PASSPHRASE
    if ([string]::IsNullOrWhiteSpace($passphrase)) { throw "NETPLUS_BACKUP_PASSPHRASE is required to decrypt a config archive" }
    $gpg = (Get-Command gpg -ErrorAction Stop).Source
    $decrypted = Join-Path $env:TEMP ("netplus-config-restore-" + [guid]::NewGuid().ToString("N") + ".zip")
    $passFile = Join-Path $env:TEMP ("netplus-config-restore-pass-" + [guid]::NewGuid().ToString("N"))
    try {
      [System.IO.File]::WriteAllText($passFile, $passphrase, [System.Text.UTF8Encoding]::new($false))
      & $gpg --batch --yes --pinentry-mode loopback --passphrase-file $passFile --decrypt --output $decrypted $ArchiveFile
      if ($LASTEXITCODE -ne 0) { throw "gpg decryption failed" }
    } finally {
      Remove-Item -LiteralPath $passFile -Force -ErrorAction SilentlyContinue
    }
    $restoreFile = $decrypted
  }
  $staging = Join-Path $env:TEMP ("netplus-config-extract-" + [guid]::NewGuid().ToString("N"))
  Expand-Archive -LiteralPath $restoreFile -DestinationPath $staging -Force
  $manifestPath = Join-Path $staging "manifest.json"
  if (-not (Test-Path -LiteralPath $manifestPath)) { throw "config archive has no manifest.json" }
  $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
  if (-not $manifest) { throw "config manifest is empty" }
  if (Test-Path -LiteralPath $TargetDir) {
    if (-not $Force) { throw "target directory already exists: $TargetDir (use -Force to replace restored files)" }
  } else {
    New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
  }
  $restored = @()
  foreach ($entry in @($manifest)) {
    $source = Join-Path $staging $entry.archivePath
    if (-not (Test-Path -LiteralPath $source)) { throw "archive entry missing: $($entry.archivePath)" }
    $hash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
    if ($hash -ne $entry.sha256) { throw "hash mismatch for $($entry.archivePath)" }
    $destination = Join-Path $TargetDir $entry.archivePath
    Copy-Item -LiteralPath $source -Destination $destination -Force
    $restored += [pscustomobject]@{ archivePath = $entry.archivePath; originalPath = $entry.originalPath; sha256 = $hash; bytes = $entry.bytes }
  }
  Write-Host "Restored $($restored.Count) configuration file(s) to $TargetDir"
  Write-Host "Review the files, then place each one at its original path (no automatic overwrite):"
  foreach ($item in $restored) {
    Write-Host ("  {0} -> {1}  ({2} bytes, {3})" -f $item.archivePath, $item.originalPath, $item.bytes, $item.sha256)
  }
  Write-Host "Restart the API/agent only after the restored secrets and paths have been reviewed."
} finally {
  if ($decrypted -and (Test-Path -LiteralPath $decrypted)) { Remove-Item -LiteralPath $decrypted -Force -ErrorAction SilentlyContinue }
}
