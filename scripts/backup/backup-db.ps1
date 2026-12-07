param(
  [string]$Database = "netplus",
  [string]$OutDir = ".data/backups",
  [string]$DbHost = "localhost",
  [string]$DbUser = "postgres",
  [switch]$Encrypt,
  [int]$RetainDays = 14
)
$ErrorActionPreference = "Stop"
if ($RetainDays -lt 0 -or $RetainDays -gt 3650) { throw "RetainDays must be between 0 and 3650" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$file = Join-Path $OutDir "$Database-$stamp.dump"
Write-Host "Backing up $Database to $file"
& pg_dump -U $DbUser -h $DbHost -Fc -d $Database -f $file
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }
& pg_restore --list $file | Out-Null
if ($LASTEXITCODE -ne 0) { throw "backup verification failed" }
$storedFile = $file
$encrypted = $false
if ($Encrypt) {
  $passphrase = $env:NETPLUS_BACKUP_PASSPHRASE
  if ([string]::IsNullOrWhiteSpace($passphrase)) {
    throw "NETPLUS_BACKUP_PASSPHRASE is required for -Encrypt; the dump was left at $file"
  }
  $gpg = (Get-Command gpg -ErrorAction Stop).Source
  $storedFile = "$file.gpg"
  $passFile = Join-Path $env:TEMP ("netplus-backup-pass-" + [guid]::NewGuid().ToString("N"))
  $verifyFile = Join-Path $env:TEMP ("netplus-backup-verify-" + [guid]::NewGuid().ToString("N") + ".dump")
  try {
    [System.IO.File]::WriteAllText($passFile, $passphrase, [System.Text.UTF8Encoding]::new($false))
    & $gpg --batch --yes --pinentry-mode loopback --passphrase-file $passFile --symmetric --cipher-algo AES256 --output $storedFile $file
    if ($LASTEXITCODE -ne 0) { throw "gpg encryption failed; the plaintext dump remains at $file" }
    # Prove the ciphertext decrypts and is still a valid archive before deleting plaintext.
    & $gpg --batch --yes --pinentry-mode loopback --passphrase-file $passFile --decrypt --output $verifyFile $storedFile
    if ($LASTEXITCODE -ne 0) { throw "encrypted backup verification failed; the plaintext dump remains at $file" }
    & pg_restore --list $verifyFile | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "decrypted backup verification failed; the plaintext dump remains at $file" }
  } finally {
    Remove-Item -LiteralPath $passFile -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $verifyFile -Force -ErrorAction SilentlyContinue
  }
  Remove-Item -LiteralPath $file -Force
  $encrypted = $true
}
$hash = (Get-FileHash $storedFile -Algorithm SHA256).Hash
"$stamp  $Database  $storedFile  $hash  encrypted=$encrypted" | Out-File -Append -Encoding utf8 (Join-Path $OutDir "backups.log")
if ($RetainDays -gt 0) {
  $cutoff = (Get-Date).AddDays(-$RetainDays)
  Get-ChildItem -LiteralPath $OutDir -File -Filter "$Database-*.dump*" |
    Where-Object { $_.LastWriteTime -lt $cutoff } |
    ForEach-Object {
      Remove-Item -LiteralPath $_.FullName -Force
      Write-Host "Pruned $($_.Name) (retention $RetainDays days)"
    }
}
Write-Host "OK $storedFile"
Write-Host "SHA256 $hash"
Write-Host "Encrypt this file before storing it off-host. It contains user/session/audit data."
