param(
  [string[]]$ConfigPath = @(".env"),
  [string]$OutDir = ".data/backups",
  [switch]$Encrypt,
  [int]$RetainDays = 14
)
$ErrorActionPreference = "Stop"
if ($RetainDays -lt 0 -or $RetainDays -gt 3650) { throw "RetainDays must be between 0 and 3650" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$files = @()
foreach ($entry in $ConfigPath) {
  if (-not (Test-Path -LiteralPath $entry)) { throw "config file not found: $entry" }
  $files += (Resolve-Path -LiteralPath $entry).Path
}
if (-not $files.Count) { throw "no configuration files selected" }

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$archive = Join-Path $OutDir "config-$stamp.zip"
$staging = Join-Path $env:TEMP ("netplus-config-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $staging | Out-Null
try {
  $manifest = @()
  for ($i = 0; $i -lt $files.Count; $i++) {
    $full = $files[$i]
    $name = "{0:D2}-{1}" -f $i, (Split-Path $full -Leaf)
    Copy-Item -LiteralPath $full -Destination (Join-Path $staging $name) -Force
    $item = Get-Item -LiteralPath $full
    $manifest += [pscustomobject]@{
      originalPath = $full
      archivePath = $name
      sha256 = (Get-FileHash -LiteralPath $full -Algorithm SHA256).Hash
      bytes = $item.Length
    }
  }
  $manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $staging "manifest.json") -Encoding utf8
  Compress-Archive -Path (Join-Path $staging "*") -DestinationPath $archive -Force
} finally {
  Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
}

$stored = $archive
$encrypted = $false
if ($Encrypt) {
  $passphrase = $env:NETPLUS_BACKUP_PASSPHRASE
  if ([string]::IsNullOrWhiteSpace($passphrase)) { throw "NETPLUS_BACKUP_PASSPHRASE is required for -Encrypt; the archive was left at $archive" }
  $gpg = (Get-Command gpg -ErrorAction Stop).Source
  $stored = "$archive.gpg"
  $passFile = Join-Path $env:TEMP ("netplus-config-pass-" + [guid]::NewGuid().ToString("N"))
  $verifyDir = Join-Path $env:TEMP ("netplus-config-verify-" + [guid]::NewGuid().ToString("N"))
  try {
    [System.IO.File]::WriteAllText($passFile, $passphrase, [System.Text.UTF8Encoding]::new($false))
    & $gpg --batch --yes --pinentry-mode loopback --passphrase-file $passFile --symmetric --cipher-algo AES256 --output $stored $archive
    if ($LASTEXITCODE -ne 0) { throw "gpg encryption failed; the plaintext archive remains at $archive" }
    New-Item -ItemType Directory -Path $verifyDir | Out-Null
    $verifyZip = Join-Path $verifyDir "config.zip"
    & $gpg --batch --yes --pinentry-mode loopback --passphrase-file $passFile --decrypt --output $verifyZip $stored
    if ($LASTEXITCODE -ne 0) { throw "encrypted config verification failed; the plaintext archive remains at $archive" }
    Expand-Archive -LiteralPath $verifyZip -DestinationPath (Join-Path $verifyDir "contents") -Force
    if (-not (Test-Path -LiteralPath (Join-Path $verifyDir "contents\manifest.json"))) { throw "decrypted config archive has no manifest" }
  } finally {
    Remove-Item -LiteralPath $passFile -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $verifyDir -Recurse -Force -ErrorAction SilentlyContinue
  }
  Remove-Item -LiteralPath $archive -Force
  $encrypted = $true
}

$hash = (Get-FileHash -LiteralPath $stored -Algorithm SHA256).Hash
"$stamp  config  $stored  $hash  encrypted=$encrypted  files=$($files.Count)" | Out-File -Append -Encoding utf8 (Join-Path $OutDir "backups.log")
if ($RetainDays -gt 0) {
  $cutoff = (Get-Date).AddDays(-$RetainDays)
  Get-ChildItem -LiteralPath $OutDir -File -Filter "config-*.zip*" |
    Where-Object { $_.LastWriteTime -lt $cutoff } |
    ForEach-Object {
      Remove-Item -LiteralPath $_.FullName -Force
      Write-Host "Pruned $($_.Name) (retention $RetainDays days)"
    }
}
Write-Host "OK $stored"
Write-Host "SHA256 $hash"
Write-Host "This archive may contain secrets. Store it encrypted and off-host."
