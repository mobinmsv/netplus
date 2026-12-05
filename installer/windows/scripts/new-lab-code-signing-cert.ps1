#requires -Version 5.1
<#
.SYNOPSIS
  Creates a throwaway self-signed Authenticode code-signing certificate for
  lab pipeline testing only.

.DESCRIPTION
  The certificate is created in the current user's personal store with
  New-SelfSignedCertificate -Type CodeSigningCert (EKU 1.3.6.1.5.5.7.3.3),
  exported as PFX plus public certificate PEM, and removed from the store again
  unless -KeepInStore is passed.

  The PFX, public certificate, generated password and metadata are written to
  .data\code-signing by default. That directory is git-ignored. The generated
  password is never printed. No certificate is added to Trusted Root, so
  Windows and signtool will treat the resulting signatures as untrusted.

  This is not a production certificate and must never be used to describe an
  artifact as trusted or release-ready.

.PARAMETER OutDir
  Output directory. Defaults to <repo>\.data\code-signing.

.PARAMETER Subject
  Certificate subject. Defaults to CN=NetPlus Lab Code Signing (UNTRUSTED).

.PARAMETER ValidDays
  Certificate lifetime in days. Defaults to 7.

.PARAMETER Force
  Overwrite an existing lab certificate set. The previous certificate is
  removed from Cert:\CurrentUser\My when its thumbprint is recorded in
  cert-info.json.

.PARAMETER KeepInStore
  Keep the certificate and private key in Cert:\CurrentUser\My after export.
  By default the certificate is removed from the store after export; the PFX
  remains the private-key copy produced by this script.
#>
[CmdletBinding()]
param(
  [string]$OutDir = '',
  [string]$Subject = 'CN=NetPlus Lab Code Signing (UNTRUSTED)',
  [ValidateRange(1, 365)]
  [int]$ValidDays = 7,
  [switch]$Force,
  [switch]$KeepInStore
)

$ErrorActionPreference = 'Stop'
$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-Step {
  param([string]$Message)
  Write-Host ''
  Write-Host "==> $Message" -ForegroundColor Cyan
}

function Set-RestrictedPathAcl {
  param([Parameter(Mandatory = $true)][string]$Path)

  if (-not (Test-Path -LiteralPath $Path)) { throw "ACL target not found: $Path" }
  $userSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $inheritance = if (Test-Path -LiteralPath $Path -PathType Container) { '(OI)(CI)F' } else { 'F' }
  $grantArguments = @(
    ('*' + $userSid + ':' + $inheritance),
    ('*S-1-5-18:' + $inheritance),
    ('*S-1-5-32-544:' + $inheritance)
  )
  $arguments = @($Path, '/inheritance:r', '/grant:r') + $grantArguments

  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = & icacls @arguments 2>&1
    $exitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previous
  }
  if ($exitCode -ne 0) {
    throw "Failed to restrict the ACL on '$Path' (icacls exit $exitCode): $($output | Out-String)"
  }
}

$RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).Path
if ([string]::IsNullOrWhiteSpace($OutDir)) {
  $OutDir = Join-Path $RepoRoot '.data\code-signing'
} elseif (-not [System.IO.Path]::IsPathRooted($OutDir)) {
  $OutDir = Join-Path $RepoRoot $OutDir
}
$OutDir = [System.IO.Path]::GetFullPath($OutDir)

$pfxPath = Join-Path $OutDir 'netplus-lab-codesign.pfx'
$cerPath = Join-Path $OutDir 'netplus-lab-codesign.cer'
$pemPath = Join-Path $OutDir 'netplus-lab-codesign.pem'
$passwordPath = Join-Path $OutDir 'netplus-lab-codesign.password.txt'
$infoPath = Join-Path $OutDir 'cert-info.json'

Write-Step 'Preparing lab certificate directory'
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
Set-RestrictedPathAcl -Path $OutDir

$existing = @($pfxPath, $cerPath, $pemPath, $passwordPath, $infoPath) | Where-Object { Test-Path -LiteralPath $_ }
if ($existing.Count -gt 0 -and -not $Force) {
  throw "Lab certificate files already exist in $OutDir. Pass -Force to replace them, or move the existing files first."
}

if ($Force) {
  # Remove the previous lab certificate from the user store, but only when the
  # thumbprint comes from our own cert-info.json.
  if (Test-Path -LiteralPath $infoPath -PathType Leaf) {
    try {
      $oldInfo = Get-Content -LiteralPath $infoPath -Raw | ConvertFrom-Json
      if ($oldInfo.thumbprint) {
        $oldStorePath = "Cert:\CurrentUser\My\$($oldInfo.thumbprint)"
        if (Test-Path -LiteralPath $oldStorePath) {
          Remove-Item -LiteralPath $oldStorePath -Force
          Write-Host "Removed previous lab certificate $($oldInfo.thumbprint) from Cert:\CurrentUser\My."
        }
      }
    } catch {
      Write-Warning "Could not remove the previous lab certificate: $($_.Exception.Message)"
    }
  }
  foreach ($path in @($pfxPath, $cerPath, $pemPath, $passwordPath, $infoPath)) {
    Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
  }
}

Write-Step 'Generating certificate password'
$passwordBytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try {
  $rng.GetBytes($passwordBytes)
} finally {
  $rng.Dispose()
}
$plainPassword = [Convert]::ToBase64String($passwordBytes)
[System.IO.File]::WriteAllText($passwordPath, $plainPassword + "`r`n", $script:Utf8NoBom)
Set-RestrictedPathAcl -Path $passwordPath
Write-Host "Password file written (contents were not printed): $passwordPath"

$cert = $null
$securePassword = ConvertTo-SecureString -String $plainPassword -AsPlainText -Force

try {
  Write-Step 'Creating self-signed code-signing certificate'
  $cert = New-SelfSignedCertificate `
    -Type CodeSigningCert `
    -Subject $Subject `
    -CertStoreLocation 'Cert:\CurrentUser\My' `
    -KeyAlgorithm RSA `
    -KeyLength 3072 `
    -HashAlgorithm SHA256 `
    -NotAfter (Get-Date).AddDays($ValidDays) `
    -KeyExportPolicy Exportable `
    -FriendlyName 'NetPlus Lab Code Signing (UNTRUSTED)'
  if (-not $cert) { throw 'New-SelfSignedCertificate did not return a certificate.' }

  $ekuExtension = @($cert.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' })[0]
  if (-not $ekuExtension) { throw 'The generated certificate has no Extended Key Usage extension.' }
  $ekuText = $ekuExtension.Format($false)
  if ($ekuText -notmatch '1\.3\.6\.1\.5\.5\.7\.3\.3' -and $ekuText -notmatch 'Code Signing') {
    throw "The generated certificate does not contain the Code Signing EKU 1.3.6.1.5.5.7.3.3. EKU text: $ekuText"
  }
  Write-Host "EKU check: $ekuText"

  $ekuOids = @()
  if ($ekuExtension -is [System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]) {
    foreach ($oid in $ekuExtension.EnhancedKeyUsages) { $ekuOids += $oid.Value }
  } else {
    $ekuOids += '1.3.6.1.5.5.7.3.3'
  }

  Write-Step 'Exporting PFX, DER certificate and PEM certificate'
  Export-PfxCertificate -Cert $cert -FilePath $pfxPath -Password $securePassword -Force | Out-Null
  Set-RestrictedPathAcl -Path $pfxPath
  Export-Certificate -Cert $cert -FilePath $cerPath -Type CERT -Force | Out-Null
  Set-RestrictedPathAcl -Path $cerPath

  $base64 = [Convert]::ToBase64String($cert.RawData)
  $pem = New-Object System.Text.StringBuilder
  [void]$pem.AppendLine('-----BEGIN CERTIFICATE-----')
  for ($i = 0; $i -lt $base64.Length; $i += 64) {
    [void]$pem.AppendLine($base64.Substring($i, [Math]::Min(64, $base64.Length - $i)))
  }
  [void]$pem.AppendLine('-----END CERTIFICATE-----')
  [System.IO.File]::WriteAllText($pemPath, $pem.ToString(), $script:Utf8NoBom)
  Set-RestrictedPathAcl -Path $pemPath

  Write-Step 'Validating the exported PFX'
  $roundTripCert = New-Object -TypeName System.Security.Cryptography.X509Certificates.X509Certificate2 -ArgumentList @($pfxPath, $plainPassword)
  try {
    if (-not $roundTripCert.HasPrivateKey) { throw 'The exported PFX does not contain a private key.' }
    if ($roundTripCert.Thumbprint -ne $cert.Thumbprint) { throw 'The PFX round-trip thumbprint does not match the generated certificate.' }
  } finally {
    $roundTripCert.Dispose()
  }

  $sha256 = [System.Security.Cryptography.SHA256]::Create()
  try {
    $certFingerprint = ([BitConverter]::ToString($sha256.ComputeHash($cert.RawData))).Replace('-', '').ToLowerInvariant()
  } finally {
    $sha256.Dispose()
  }
  $pfxHash = (Get-FileHash -LiteralPath $pfxPath -Algorithm SHA256).Hash.ToLowerInvariant()

  $info = [ordered]@{
    schemaVersion     = 1
    generatedAtUtc    = [DateTime]::UtcNow.ToString('o')
    purpose           = 'UNTRUSTED lab Authenticode code-signing certificate; NOT for release or redistribution'
    subject           = $cert.Subject
    issuer            = $cert.Issuer
    thumbprint        = $cert.Thumbprint
    serialNumber      = $cert.SerialNumber
    notBefore         = $cert.NotBefore.ToUniversalTime().ToString('o')
    notAfter          = $cert.NotAfter.ToUniversalTime().ToString('o')
    keyAlgorithm      = 'RSA'
    keyLength         = 3072
    hashAlgorithm     = 'SHA256'
    ekuOids           = @($ekuOids)
    certificateSha256 = $certFingerprint
    pfxFile           = [System.IO.Path]::GetFileName($pfxPath)
    pfxSha256         = $pfxHash
    pemFile           = [System.IO.Path]::GetFileName($pemPath)
    passwordFile      = [System.IO.Path]::GetFileName($passwordPath)
    passwordFileAcl   = 'current user, SYSTEM and Administrators only'
    trustedByWindows  = $false
    trustNote         = 'Self-signed root is not installed in Trusted Root; Authenticode chain will be untrusted.'
    keptInStore       = [bool]$KeepInStore
    storePath         = $(if ($KeepInStore) { "Cert:\CurrentUser\My\$($cert.Thumbprint)" } else { $null })
    cleanupHint       = $(if ($KeepInStore) { "Remove-Item Cert:\CurrentUser\My\$($cert.Thumbprint) -Force" } else { 'Certificate was removed from the user store after export.' })
  }
  [System.IO.File]::WriteAllText($infoPath, ($info | ConvertTo-Json -Depth 6) + [Environment]::NewLine, $script:Utf8NoBom)
  Set-RestrictedPathAcl -Path $infoPath

  if (-not $KeepInStore) {
    $storePath = "Cert:\CurrentUser\My\$($cert.Thumbprint)"
    if (Test-Path -LiteralPath $storePath) {
      Remove-Item -LiteralPath $storePath -Force
    }
    if (Test-Path -LiteralPath $storePath) {
      throw "Failed to remove the lab certificate from Cert:\CurrentUser\My\$($cert.Thumbprint)."
    }
  }

  Write-Host ''
  Write-Host 'Lab code-signing certificate created (UNTRUSTED).' -ForegroundColor Yellow
  Write-Host "  Subject:    $($cert.Subject)"
  Write-Host "  Thumbprint: $($cert.Thumbprint)"
  Write-Host "  NotAfter:   $($cert.NotAfter.ToUniversalTime().ToString('u')) (UTC)"
  Write-Host "  PFX:        $pfxPath"
  Write-Host "  PEM cert:   $pemPath"
  Write-Host "  Password:   stored in $passwordPath (not printed)"
  Write-Host "  Metadata:   $infoPath"

  if ($KeepInStore) {
    Write-Host "  Store:      Cert:\CurrentUser\My\$($cert.Thumbprint) (private key retained)"
  } else {
    Write-Host '  Store:      certificate removed from Cert:\CurrentUser\My after export'
  }
  Write-Host ''
  Write-Host 'This certificate is NOT trusted by Windows, signtool or SmartScreen.' -ForegroundColor Yellow
  Write-Host 'It must only be used with -AllowUntrustedLab to exercise the signing pipeline.'
} catch {
  if ($cert) {
    $storePath = "Cert:\CurrentUser\My\$($cert.Thumbprint)"
    if (Test-Path -LiteralPath $storePath) {
      Remove-Item -LiteralPath $storePath -Force -ErrorAction SilentlyContinue
    }
  }
  throw
} finally {
  $plainPassword = $null
  $securePassword = $null
}
