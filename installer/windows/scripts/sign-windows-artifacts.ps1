#requires -Version 5.1
<#
.SYNOPSIS
  Signs NetPlus EXE/MSI artifacts with Authenticode (SHA-256 plus an RFC3161
  timestamp) and verifies the result.

.DESCRIPTION
  This script is deliberately strict:

  * it locates signtool.exe and fails closed when it is missing;
  * it signs with SHA-256 and /tr <RFC3161 URL> /td sha256;
  * it verifies every file with Get-AuthenticodeSignature and
    signtool verify /pa /all /v;
  * it fails when the certificate chain is not trusted, unless the explicit
    -AllowUntrustedLab switch is passed (for a self-signed lab certificate);
  * it requires a timestamp certificate unless -SkipTimestamp is explicitly
    combined with -AllowUntrustedLab (offline lab only);
  * it never prints the PFX password.

  -VerifyOnly checks already-signed files without signing them. It is useful
  for the lab trust-gate test and for release verification.

  This script does not install certificates, add trust anchors, or invent
  signatures. A lab signature is NOT a trusted release signature.

.PARAMETER Files
  One or more EXE/MSI files. Directories and wildcards are not accepted.

.PARAMETER SignToolPath
  Explicit path to signtool.exe. Also configurable with NETPLUS_SIGNTOOL.
  When omitted, PATH, Windows Kits, a Visual Studio developer prompt
  (WindowsSdkVerBinPath/WindowsSdkDir) and the repo-local
  .data\code-signing\tools cache are searched.

.PARAMETER PfxPath
  PFX containing the code-signing certificate and private key. Also
  configurable with NETPLUS_SIGN_PFX.

.PARAMETER PfxPasswordFile
  File whose first line is the PFX password. Preferred over -PfxPassword.
  Also configurable with NETPLUS_SIGN_PFX_PASSWORD_FILE.

.PARAMETER PfxPassword
  PFX password as a SecureString. The value is converted to a plain string
  only for the signtool process argument and is never printed. Prefer a
  restricted password file for automation.

.PARAMETER ExpectedThumbprint
  Optional signer thumbprint to pin in -VerifyOnly mode. In signing mode the
  thumbprint is always derived from the PFX.

.PARAMETER TimestampUrl
  RFC3161 timestamp URL. Defaults to NETPLUS_TIMESTAMP_URL or
  http://timestamp.digicert.com.

.PARAMETER AllowUntrustedLab
  Allow a cryptographically present but untrusted chain. Intended only for
  self-signed lab certificates. The report still marks the artifact
  SIGNED_UNTRUSTED_LAB.

.PARAMETER SkipTimestamp
  Skip /tr and /td. Only accepted together with -AllowUntrustedLab, for
  offline lab runs. A missing timestamp is reported explicitly.

.PARAMETER VerifyOnly
  Do not sign; verify the existing signature. Requires signtool.exe because
  both Get-AuthenticodeSignature and signtool /verify /pa are used.

.PARAMETER OutputJsonPath
  Optional path for a JSON report. The report never contains the password.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)]
  [string[]]$Files,
  [string]$SignToolPath = '',
  [string]$PfxPath = '',
  [string]$PfxPasswordFile = '',
  [System.Security.SecureString]$PfxPassword,
  [string]$ExpectedThumbprint = '',
  [string]$TimestampUrl = '',
  [switch]$AllowUntrustedLab,
  [switch]$SkipTimestamp,
  [switch]$VerifyOnly,
  [string]$OutputJsonPath = ''
)

$ErrorActionPreference = 'Stop'
$script:RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).Path
$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-Step {
  param([string]$Message)
  Write-Host ''
  Write-Host "==> $Message" -ForegroundColor Cyan
}

function Resolve-SignTool {
  param([string]$ExplicitPath)

  $checked = New-Object System.Collections.Generic.List[string]

  if (-not [string]::IsNullOrWhiteSpace($ExplicitPath)) {
    if (Test-Path -LiteralPath $ExplicitPath -PathType Leaf) {
      return (Resolve-Path -LiteralPath $ExplicitPath).Path
    }
    throw "signtool.exe was not found at -SignToolPath '$ExplicitPath'. No signature was created."
  }

  $command = Get-Command -Name 'signtool.exe' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($command) { return $command.Source }
  $checked.Add('PATH (Get-Command signtool.exe)')

  $kitRoots = @()
  if ($env:ProgramFiles) { $kitRoots += (Join-Path $env:ProgramFiles 'Windows Kits\10\bin') }
  if (${env:ProgramFiles(x86)}) { $kitRoots += (Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin') }
  foreach ($root in $kitRoots) {
    if ([string]::IsNullOrWhiteSpace($root)) { continue }
    $checked.Add((Join-Path $root '<sdk-version>\x64\signtool.exe'))
    if (-not (Test-Path -LiteralPath $root -PathType Container)) { continue }
    $versions = Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue | Sort-Object -Property @{
      Expression = { try { [version]$_.Name } catch { [version]'0.0.0.0' } }
    } -Descending
    foreach ($versionDir in $versions) {
      $candidate = Join-Path $versionDir.FullName 'x64\signtool.exe'
      if (Test-Path -LiteralPath $candidate -PathType Leaf) { return (Resolve-Path -LiteralPath $candidate).Path }
    }
    $direct = Join-Path $root 'x64\signtool.exe'
    if (Test-Path -LiteralPath $direct -PathType Leaf) { return (Resolve-Path -LiteralPath $direct).Path }
  }

  if ($env:WindowsSdkVerBinPath) {
    $candidate = Join-Path $env:WindowsSdkVerBinPath 'signtool.exe'
    $checked.Add($candidate)
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return (Resolve-Path -LiteralPath $candidate).Path }
  }
  if ($env:WindowsSdkDir) {
    $candidate = Join-Path $env:WindowsSdkDir 'bin\x64\signtool.exe'
    $checked.Add($candidate)
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return (Resolve-Path -LiteralPath $candidate).Path }
  }

  $localTools = Join-Path $script:RepoRoot '.data\code-signing\tools'
  $checked.Add((Join-Path $localTools '**\x64\signtool.exe'))
  if (Test-Path -LiteralPath $localTools -PathType Container) {
    $found = Get-ChildItem -LiteralPath $localTools -Recurse -Filter 'signtool.exe' -File -ErrorAction SilentlyContinue |
      Where-Object { $_.Directory.Name -eq 'x64' } |
      Sort-Object -Property FullName -Descending |
      Select-Object -First 1
    if ($found) { return $found.FullName }
  }

  $lines = @(
    'signtool.exe was not found. The script fails closed and will not create a fake signature.',
    '',
    'Checked:'
  )
  foreach ($entry in $checked) { $lines += ('  - ' + $entry) }
  $lines += @(
    '',
    'Install the Windows SDK component "Windows SDK Signing Tools for Desktop Apps",',
    'or pass -SignToolPath / set NETPLUS_SIGNTOOL.',
    'For CI, the official Microsoft.Windows.SDK.BuildTools NuGet package can be',
    'extracted under .data\code-signing\tools (see docs\CODE_SIGNING.md).'
  )
  throw ($lines -join [Environment]::NewLine)
}

function Hide-Secret {
  param([string]$Text, [string]$Secret)
  if ([string]::IsNullOrEmpty($Text) -or [string]::IsNullOrEmpty($Secret)) { return $Text }
  return $Text.Replace($Secret, '***')
}

function Invoke-NativeTool {
  param(
    [Parameter(Mandatory = $true)][string]$FilePath,
    [Parameter(Mandatory = $true)][string[]]$Arguments
  )

  $nonce = [Guid]::NewGuid().ToString('N')
  $stdoutPath = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), "netplus-native-$nonce.out")
  $stderrPath = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), "netplus-native-$nonce.err")

  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'SilentlyContinue'
  try {
    & $FilePath @Arguments 1> $stdoutPath 2> $stderrPath
    $exitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previous
  }

  try {
    $stdout = if (Test-Path -LiteralPath $stdoutPath) { Get-Content -LiteralPath $stdoutPath -Raw } else { '' }
    $stderr = if (Test-Path -LiteralPath $stderrPath) { Get-Content -LiteralPath $stderrPath -Raw } else { '' }
  } finally {
    Remove-Item -LiteralPath $stdoutPath, $stderrPath -Force -ErrorAction SilentlyContinue
  }
  if ($null -eq $stdout) { $stdout = '' }
  if ($null -eq $stderr) { $stderr = '' }
  if ($null -eq $exitCode) { $exitCode = 1 }

  return [pscustomobject]@{
    ExitCode = $exitCode
    Output   = (($stdout + [Environment]::NewLine + $stderr).Trim())
  }
}
function Read-PfxPassword {
  param(
    [System.Security.SecureString]$SecurePassword,
    [string]$PasswordFile
  )

  if ($SecurePassword -and -not [string]::IsNullOrWhiteSpace($PasswordFile)) {
    throw 'Specify either -PfxPassword or -PfxPasswordFile, not both.'
  }

  if ($SecurePassword) {
    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecurePassword)
    try {
      $plain = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    } finally {
      [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
    if ([string]::IsNullOrEmpty($plain)) { throw 'The supplied -PfxPassword is empty.' }
    return $plain
  }

  if (-not [string]::IsNullOrWhiteSpace($PasswordFile)) {
    if (-not (Test-Path -LiteralPath $PasswordFile -PathType Leaf)) { throw "PFX password file not found: $PasswordFile" }
    $line = Get-Content -LiteralPath $PasswordFile -TotalCount 1
    if ([string]::IsNullOrEmpty($line)) { throw "PFX password file is empty: $PasswordFile" }
    return $line
  }

  throw 'No PFX password was supplied. Use -PfxPasswordFile (preferred) or -PfxPassword <SecureString>.'
}

function Open-PfxCertificate {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Password
  )

  $certificate = $null
  try {
    $certificate = New-Object -TypeName System.Security.Cryptography.X509Certificates.X509Certificate2 -ArgumentList @($Path, $Password)
  } catch {
    throw 'Unable to open the PFX. The password may be wrong, the PFX corrupt, or the file unreadable. Details are withheld so a password cannot be echoed.'
  }

  if (-not $certificate.HasPrivateKey) {
    $certificate.Dispose()
    throw 'The PFX does not contain a private key.'
  }

  $eku = @($certificate.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' })[0]
  if (-not $eku) {
    $certificate.Dispose()
    throw 'The PFX certificate has no Extended Key Usage extension.'
  }
  $ekuText = $eku.Format($false)
  if ($ekuText -notmatch '1\.3\.6\.1\.5\.5\.7\.3\.3' -and $ekuText -notmatch 'Code Signing') {
    $certificate.Dispose()
    throw "The PFX certificate is not valid for code signing (EKU 1.3.6.1.5.5.7.3.3 missing). EKU text: $ekuText"
  }

  return $certificate
}

function Test-SignedArtifact {
  param(
    [Parameter(Mandatory = $true)][string]$File,
    [Parameter(Mandatory = $true)][string]$Signtool,
    [string]$ExpectedThumbprint,
    [bool]$AllowUntrustedLab,
    [bool]$SkipTimestamp,
    [string]$TimestampUrl
  )

  $signature = Get-AuthenticodeSignature -LiteralPath $File
  $verification = Invoke-NativeTool -FilePath $Signtool -Arguments @('verify', '/pa', '/all', '/v', $File)
  $statusText = [string]$signature.Status
  $trusted = ($statusText -eq 'Valid' -and $verification.ExitCode -eq 0)

  if (-not $trusted) {
    if (-not $AllowUntrustedLab) {
      $message = "Authenticode verification failed for '$File'." + [Environment]::NewLine +
        "Get-AuthenticodeSignature Status: $statusText ($($signature.StatusMessage))" + [Environment]::NewLine +
        "signtool verify exit: $($verification.ExitCode)" + [Environment]::NewLine +
        $verification.Output
      throw $message
    }

    if ($statusText -notin @('UnknownError', 'NotTrusted')) {
      throw "Authenticode status '$statusText' is not an untrusted-chain result; -AllowUntrustedLab is refused. $($signature.StatusMessage)"
    }
    if (-not $signature.SignerCertificate) {
      throw "No signer certificate is present on '$File'."
    }
    if ($verification.Output -notmatch '(?i)(not trusted|untrusted|0x800B0109|0x800B010A|0x800B010D)') {
      throw "signtool verify failed for a reason other than an untrusted certificate chain on '$File'. Exit: $($verification.ExitCode).`n$($verification.Output)"
    }
    Write-Warning "Signature on $File is present but the certificate chain is NOT trusted. Allowed only because -AllowUntrustedLab was passed."
  }

  if (-not $signature.SignerCertificate) {
    throw "No signer certificate is present on '$File'."
  }
  if (-not [string]::IsNullOrWhiteSpace($ExpectedThumbprint) -and $signature.SignerCertificate.Thumbprint -ne $ExpectedThumbprint) {
    throw "Signer thumbprint $($signature.SignerCertificate.Thumbprint) does not match expected $ExpectedThumbprint on '$File'."
  }

  $hasTimestamp = ($null -ne $signature.TimeStamperCertificate)
  # A trusted timestamp allows an already-timestamped binary to remain valid
  # after the signer certificate expires. Without a trusted timestamp, enforce
  # the certificate's validity window.
  if (-not ($trusted -and $hasTimestamp)) {
    $now = Get-Date
    if ($signature.SignerCertificate.NotBefore -gt $now) { throw "Signer certificate is not yet valid on '$File'." }
    if ($signature.SignerCertificate.NotAfter -lt $now) { throw "Signer certificate has expired on '$File'." }
  }

  if (-not $SkipTimestamp) {
    if (-not $hasTimestamp) {
      throw "No RFC3161 timestamp certificate is present on '$File'. Refusing to treat the signature as release-ready."
    }
  } else {
    Write-Warning "Timestamp verification was explicitly skipped for $File (-SkipTimestamp with -AllowUntrustedLab)."
  }

  $hash = (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant()
  $size = (Get-Item -LiteralPath $File).Length
  return [ordered]@{
    file                   = $File
    sizeBytes              = $size
    sha256                 = $hash
    getAuthenticodeStatus  = $statusText
    getAuthenticodeMessage = $signature.StatusMessage
    trusted                = $trusted
    status                 = $(if ($trusted) { 'VALID_TRUSTED' } elseif ($AllowUntrustedLab) { 'SIGNED_UNTRUSTED_LAB' } else { 'UNTRUSTED' })
    signerSubject          = $(if ($signature.SignerCertificate) { $signature.SignerCertificate.Subject } else { $null })
    signerThumbprint       = $(if ($signature.SignerCertificate) { $signature.SignerCertificate.Thumbprint } else { $null })
    signerNotBefore        = $(if ($signature.SignerCertificate) { $signature.SignerCertificate.NotBefore.ToUniversalTime().ToString('o') } else { $null })
    signerNotAfter         = $(if ($signature.SignerCertificate) { $signature.SignerCertificate.NotAfter.ToUniversalTime().ToString('o') } else { $null })
    timestamped            = ($null -ne $signature.TimeStamperCertificate)
    timestampSubject       = $(if ($signature.TimeStamperCertificate) { $signature.TimeStamperCertificate.Subject } else { $null })
    timestampUrl           = $(if ($SkipTimestamp) { $null } else { $TimestampUrl })
    signtoolExitCode       = $verification.ExitCode
    signtoolVerified       = ($verification.ExitCode -eq 0)
  }
}

if ([string]::IsNullOrWhiteSpace($SignToolPath)) { $SignToolPath = $env:NETPLUS_SIGNTOOL }
if ([string]::IsNullOrWhiteSpace($PfxPath)) { $PfxPath = $env:NETPLUS_SIGN_PFX }
if ([string]::IsNullOrWhiteSpace($PfxPasswordFile)) { $PfxPasswordFile = $env:NETPLUS_SIGN_PFX_PASSWORD_FILE }

if ($SkipTimestamp -and -not $AllowUntrustedLab) {
  throw '-SkipTimestamp is only allowed together with -AllowUntrustedLab. Production signing must be timestamped.'
}

if ([string]::IsNullOrWhiteSpace($TimestampUrl)) {
  if (-not [string]::IsNullOrWhiteSpace($env:NETPLUS_TIMESTAMP_URL)) {
    $TimestampUrl = $env:NETPLUS_TIMESTAMP_URL
  } else {
    $TimestampUrl = 'http://timestamp.digicert.com'
  }
}
if (-not $SkipTimestamp) {
  $timestampUri = $null
  if (-not [Uri]::TryCreate($TimestampUrl, [UriKind]::Absolute, [ref]$timestampUri)) {
    throw "Invalid -TimestampUrl: $TimestampUrl"
  }
  if ($timestampUri.Scheme -notin @('http', 'https')) {
    throw "Timestamp URL must be http or https, not '$($timestampUri.Scheme)'."
  }
}

$resolvedFiles = New-Object System.Collections.Generic.List[string]
$seen = @{}
foreach ($inputFile in $Files) {
  if (-not (Test-Path -LiteralPath $inputFile -PathType Leaf)) {
    throw "Input file not found: $inputFile"
  }
  $fullPath = (Resolve-Path -LiteralPath $inputFile).Path
  if (-not $seen.ContainsKey($fullPath)) {
    $seen[$fullPath] = $true
    $resolvedFiles.Add($fullPath)
  }
}
if ($resolvedFiles.Count -eq 0) { throw 'No input files were supplied.' }
foreach ($file in $resolvedFiles) {
  if ([System.IO.Path]::GetExtension($file).ToLowerInvariant() -notin @('.exe', '.msi')) {
    throw "Only EXE and MSI files are supported. Unsupported file: $file"
  }
}

$signtool = Resolve-SignTool -ExplicitPath $SignToolPath
$signtoolVersion = (Get-Item -LiteralPath $signtool).VersionInfo.ProductVersion
Write-Host "signtool: $signtool"
Write-Host "signtool version: $signtoolVersion"

$pfxCertificate = $null
$plainPassword = $null
$expected = $ExpectedThumbprint

if (-not $VerifyOnly) {
  if ([string]::IsNullOrWhiteSpace($PfxPath)) {
    throw 'No PFX was supplied. Use -PfxPath or NETPLUS_SIGN_PFX.'
  }
  if (-not (Test-Path -LiteralPath $PfxPath -PathType Leaf)) {
    throw "PFX file not found: $PfxPath"
  }
  $plainPassword = Read-PfxPassword -SecurePassword $PfxPassword -PasswordFile $PfxPasswordFile
  $pfxCertificate = Open-PfxCertificate -Path $PfxPath -Password $plainPassword
  $expected = $pfxCertificate.Thumbprint
  Write-Host "PFX certificate: $($pfxCertificate.Subject)"
  Write-Host "PFX thumbprint:  $expected"
} elseif ([string]::IsNullOrWhiteSpace($expected)) {
  Write-Warning '-VerifyOnly was used without -ExpectedThumbprint. The signer identity will be reported but not pinned.'
}

$reports = @()
try {
  foreach ($file in $resolvedFiles) {
    $name = [System.IO.Path]::GetFileName($file)
    if (-not $VerifyOnly) {
      Write-Step "Signing $name"
      $signArguments = @('sign', '/fd', 'sha256', '/f', $PfxPath, '/p', $plainPassword)
      if (-not $SkipTimestamp) { $signArguments += @('/tr', $TimestampUrl, '/td', 'sha256') }
      $signArguments += @('/v', $file)

      $display = "signtool sign /fd sha256 /f `"$PfxPath`" /p ***"
      if (-not $SkipTimestamp) { $display += " /tr `"$TimestampUrl`" /td sha256" }
      $display += " /v `"$file`""
      Write-Host "  $display"

      $signResult = Invoke-NativeTool -FilePath $signtool -Arguments $signArguments
      $safeOutput = Hide-Secret -Text $signResult.Output -Secret $plainPassword
      if ($signResult.ExitCode -ne 0) {
        throw "signtool sign failed for '$file' (exit $($signResult.ExitCode)).`n$safeOutput"
      }
      if (-not [string]::IsNullOrWhiteSpace($safeOutput)) { Write-Host $safeOutput }
    } else {
      Write-Step "Verifying $name"
    }

    $report = Test-SignedArtifact -File $file -Signtool $signtool -ExpectedThumbprint $expected -AllowUntrustedLab ([bool]$AllowUntrustedLab) -SkipTimestamp ([bool]$SkipTimestamp) -TimestampUrl $TimestampUrl
    $reports += $report
    Write-Host ("  status={0} trusted={1} timestamped={2} signer={3}" -f $report.status, $report.trusted, $report.timestamped, $report.signerThumbprint)
  }
} finally {
  if ($pfxCertificate) { $pfxCertificate.Dispose() }
  $plainPassword = $null
}

if (-not [string]::IsNullOrWhiteSpace($OutputJsonPath)) {
  $jsonPath = [System.IO.Path]::GetFullPath($OutputJsonPath)
  $jsonDir = Split-Path -Parent $jsonPath
  if (-not [string]::IsNullOrWhiteSpace($jsonDir)) { New-Item -ItemType Directory -Path $jsonDir -Force | Out-Null }
  $document = [ordered]@{
    schemaVersion    = 1
    generatedAtUtc   = [DateTime]::UtcNow.ToString('o')
    mode             = $(if ($VerifyOnly) { 'verify' } else { 'sign' })
    signtoolPath     = $signtool
    signtoolVersion  = $signtoolVersion
    timestampUrl     = $(if ($SkipTimestamp -or $VerifyOnly) { $null } else { $TimestampUrl })
    allowUntrustedLab = [bool]$AllowUntrustedLab
    skipTimestamp    = [bool]$SkipTimestamp
    files            = $reports
  }
  [System.IO.File]::WriteAllText($jsonPath, ($document | ConvertTo-Json -Depth 8) + [Environment]::NewLine, $script:Utf8NoBom)
  Write-Host "Report: $jsonPath"
}

$trustedCount = @($reports | Where-Object { $_.trusted }).Count
Write-Host ''
Write-Host ('Authenticode {0} complete: {1} file(s), {2} trusted.' -f $(if ($VerifyOnly) { 'verification' } else { 'signing' }), $reports.Count, $trustedCount) -ForegroundColor Green
if ($SkipTimestamp) {
  Write-Warning 'RFC3161 timestamps were explicitly skipped. The artifacts are not timestamped.'
}
if ($AllowUntrustedLab -and $trustedCount -lt $reports.Count) {
  Write-Warning 'One or more signatures are untrusted lab signatures. Do NOT ship these artifacts as release builds.'
}
