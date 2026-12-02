#requires -Version 5.1
<#
.SYNOPSIS
  Build a reproducible, versioned NetPlus release bundle from the current workspace.

.DESCRIPTION
  This script packages only artifacts that actually exist. It:
    * runs `pnpm build` and refuses to package if the build fails;
    * verifies the API, web and host-agent build outputs exist;
    * regenerates the CycloneDX SBOM from the installed production tree;
    * copies the built outputs and the existing Electron NSIS/portable artifacts;
    * copies the CycloneDX SBOM, license inventory and limitation/test evidence;
    * records the real `pnpm audit --prod --json` result (or a supplied JSON file);
    * writes manifest.json, checksums.sha256 and an UNSIGNED notice;
    * reads Authenticode state with Get-AuthenticodeSignature.

  It never signs, installs certificates, timestamps, invents CVE results, invents
  download URLs, or declares a stable release.

.PARAMETER ReleaseLabel
  Optional suffix for the release folder name. Allowed: A-Z a-z 0-9 . _ -

.PARAMETER AuditJsonPath
  Use an existing `pnpm audit --prod --json` output file instead of running audit.
  Relative paths are resolved from the repository root.

.PARAMETER SkipAudit
  Do not run or copy an audit result. The manifest will record SKIPPED.

.PARAMETER OutputRoot
  Release root directory. Defaults to <repository>\release. Relative paths are
  resolved from the repository root.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/release/build-release.ps1

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/release/build-release.ps1 -ReleaseLabel candidate-1

.NOTES
  Exit code 0 means the bundle was produced. It does not mean the product is stable,
  signed, vulnerability-free, or ready for production.
#>
[CmdletBinding()]
param(
  [ValidatePattern('^[A-Za-z0-9._-]*$')]
  [string]$ReleaseLabel = '',

  [string]$AuditJsonPath = '',

  [switch]$SkipAudit,

  [string]$OutputRoot = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$script:FileSources = @{}

function Write-Step {
  param([string]$Message)
  Write-Host ''
  Write-Host "==> $Message" -ForegroundColor Cyan
}

function Get-RelativePath {
  param(
    [Parameter(Mandatory = $true)][string]$BasePath,
    [Parameter(Mandatory = $true)][string]$TargetPath
  )

  $baseFull = [System.IO.Path]::GetFullPath($BasePath).TrimEnd([char[]]@('\', '/'))
  $targetFull = [System.IO.Path]::GetFullPath($TargetPath)
  $prefix = $baseFull + [System.IO.Path]::DirectorySeparatorChar

  if (-not $targetFull.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Path '$TargetPath' is not under '$BasePath'."
  }

  return $targetFull.Substring($prefix.Length).Replace('\', '/')
}

function Get-JsonProperty {
  param(
    $Object,
    [Parameter(Mandatory = $true)][string]$Name,
    $Default = $null
  )

  if ($null -eq $Object) { return $Default }
  $prop = $Object.PSObject.Properties[$Name]
  if ($null -eq $prop) { return $Default }
  return $prop.Value
}

function Get-GitValue {
  param([string[]]$Arguments)

  $output = & git @Arguments 2>$null
  if ($LASTEXITCODE -ne 0) { return $null }
  return (($output | ForEach-Object { [string]$_ }) -join "`n").Trim()
}

function Get-Sha256 {
  param([Parameter(Mandatory = $true)][string]$Path)
  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-AuthenticodeInfo {
  param([Parameter(Mandatory = $true)][string]$Path)

  $signature = Get-AuthenticodeSignature -LiteralPath $Path -ErrorAction SilentlyContinue
  if ($null -eq $signature) {
    return [pscustomobject][ordered]@{
      status            = 'Unavailable'
      statusMessage     = 'Get-AuthenticodeSignature returned no result.'
      signerSubject     = $null
      signerThumbprint  = $null
      signatureValid    = $false
      isSigned          = $false
    }
  }

  $signerSubject = $null
  $signerThumbprint = $null
  if ($null -ne $signature.SignerCertificate) {
    $signerSubject = $signature.SignerCertificate.Subject
    $signerThumbprint = $signature.SignerCertificate.Thumbprint
  }

  $status = [string]$signature.Status
  return [pscustomobject][ordered]@{
    status            = $status
    statusMessage     = [string]$signature.StatusMessage
    signerSubject     = $signerSubject
    signerThumbprint  = $signerThumbprint
    signatureValid    = ($status -eq 'Valid')
    isSigned          = ($status -ne 'NotSigned')
  }
}

function Copy-ReleaseFile {
  param(
    [Parameter(Mandatory = $true)][string]$SourceRel,
    [Parameter(Mandatory = $true)][string]$DestRel
  )

  $source = Join-Path $script:RepoRoot $SourceRel
  if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
    throw "Required source file is missing: $SourceRel"
  }

  $destination = Join-Path $script:Stage $DestRel
  $parent = Split-Path -Parent $destination
  if (-not (Test-Path -LiteralPath $parent -PathType Container)) {
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
  }

  Copy-Item -LiteralPath $source -Destination $destination -Force
  $destKey = Get-RelativePath -BasePath $script:Stage -TargetPath $destination
  $script:FileSources[$destKey] = (Get-RelativePath -BasePath $script:RepoRoot -TargetPath $source)
}

function Copy-ReleaseTree {
  param(
    [Parameter(Mandatory = $true)][string]$SourceRel,
    [Parameter(Mandatory = $true)][string]$DestRel
  )

  $source = Join-Path $script:RepoRoot $SourceRel
  if (-not (Test-Path -LiteralPath $source -PathType Container)) {
    throw "Required source directory is missing: $SourceRel"
  }

  $destination = Join-Path $script:Stage $DestRel
  if (-not (Test-Path -LiteralPath $destination -PathType Container)) {
    New-Item -ItemType Directory -Path $destination -Force | Out-Null
  }

  Get-ChildItem -LiteralPath $source -Recurse -File | ForEach-Object {
    $relative = $_.FullName.Substring($source.Length) -replace '^[\\/]+', ''
    $target = Join-Path $destination $relative
    $parent = Split-Path -Parent $target
    if (-not (Test-Path -LiteralPath $parent -PathType Container)) {
      New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    Copy-Item -LiteralPath $_.FullName -Destination $target -Force
    $destKey = Get-RelativePath -BasePath $script:Stage -TargetPath $target
    $script:FileSources[$destKey] = (Get-RelativePath -BasePath $script:RepoRoot -TargetPath $_.FullName)
  }
}

function Get-ComponentForPath {
  param([string]$RelPath)

  if ($RelPath.StartsWith('artifacts/api/')) { return 'api' }
  if ($RelPath.StartsWith('artifacts/web/')) { return 'web' }
  if ($RelPath.StartsWith('artifacts/host-agent/')) { return 'host-agent' }
  if ($RelPath.StartsWith('artifacts/electron/')) { return 'electron-client' }
  if ($RelPath.StartsWith('artifacts/installers/')) { return 'installers' }
  if ($RelPath.StartsWith('artifacts/docker/')) { return 'docker' }
  if ($RelPath.StartsWith('evidence/sbom/')) { return 'sbom' }
  if ($RelPath.StartsWith('evidence/licenses/')) { return 'licenses' }
  if ($RelPath.StartsWith('evidence/audit/')) { return 'audit' }
  if ($RelPath.StartsWith('evidence/provenance/')) { return 'provenance' }
  if ($RelPath.StartsWith('evidence/')) { return 'evidence' }
  return 'release-metadata'
}

function Get-KindForPath {
  param([string]$RelPath)

  if ($RelPath -match '\.exe$') { return 'windows-pe-executable' }
  if ($RelPath -match '\.blockmap$') { return 'update-blockmap' }
  if ($RelPath -match '\.json$') { return 'json' }
  if ($RelPath -match '\.md$') { return 'markdown' }
  if ($RelPath -match '\.map$') { return 'source-map' }
  if ($RelPath -match '\.dll$') { return 'windows-pe-library' }
  return 'file'
}

function Invoke-PnpmAuditCapture {
  param([Parameter(Mandatory = $true)][string]$RawOutputPath)

  $errorFile = Join-Path ([System.IO.Path]::GetTempPath()) ('netplus-audit-' + [guid]::NewGuid().ToString('N') + '.stderr.txt')
  Write-Host 'Running: pnpm audit --prod --json'
  $lines = & pnpm audit --prod --json 2>$errorFile
  $exitCode = $LASTEXITCODE

  $text = ($lines | ForEach-Object { [string]$_ }) -join [Environment]::NewLine
  if ([string]::IsNullOrEmpty($text)) { $text = '' }

  [System.IO.File]::WriteAllText($RawOutputPath, $text, $script:Utf8NoBom)

  $stderrText = ''
  if (Test-Path -LiteralPath $errorFile -PathType Leaf) {
    $stderrText = [System.IO.File]::ReadAllText($errorFile, [System.Text.Encoding]::UTF8)
    Remove-Item -LiteralPath $errorFile -Force
  }

  return [pscustomobject]@{
    ExitCode    = $exitCode
    Text        = $text
    StderrText  = $stderrText
  }
}

# ---------------------------------------------------------------------------
# 0. Preconditions
# ---------------------------------------------------------------------------

Write-Step 'Checking repository and toolchain'
if (-not (Test-Path -LiteralPath (Join-Path $script:RepoRoot 'package.json') -PathType Leaf)) {
  throw "package.json not found at repository root: $($script:RepoRoot)"
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw 'git is required to record provenance.'
}
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
  throw 'pnpm is required to build and audit.'
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'node is required.'
}

$nodeVersion = (& node --version).Trim()
$pnpmVersion = (& pnpm --version).Trim()
$powerShellVersion = $PSVersionTable.PSVersion.ToString()

$rootPackage = Get-Content -LiteralPath (Join-Path $script:RepoRoot 'package.json') -Raw | ConvertFrom-Json
$productVersion = [string](Get-JsonProperty -Object $rootPackage -Name 'version' -Default '0.0.0')

$gitCommit = Get-GitValue -Arguments @('rev-parse', 'HEAD')
$gitShortCommit = Get-GitValue -Arguments @('rev-parse', '--short=12', 'HEAD')
$gitBranch = Get-GitValue -Arguments @('rev-parse', '--abbrev-ref', 'HEAD')
$gitDescribe = Get-GitValue -Arguments @('describe', '--tags', '--always', '--dirty')
$gitStatusOutput = @(& git status --porcelain 2>$null)
$gitDirty = ($gitStatusOutput.Count -gt 0)
$gitStatusEntries = @($gitStatusOutput | Select-Object -First 200)

$scriptIgnoredByGit = $false
& git check-ignore -q $PSCommandPath 2>$null
if ($LASTEXITCODE -eq 0) { $scriptIgnoredByGit = $true }

if ([string]::IsNullOrWhiteSpace($gitShortCommit)) { $gitShortCommit = 'nogit' }

$osDescription = 'unknown'
$osArchitecture = 'unknown'
try {
  $osDescription = [System.Runtime.InteropServices.RuntimeInformation]::OSDescription
  $osArchitecture = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
} catch {
  $osDescription = [System.Environment]::OSVersion.VersionString
}

$lockfileSha256 = Get-Sha256 -Path (Join-Path $script:RepoRoot 'pnpm-lock.yaml')
$scriptSha256 = Get-Sha256 -Path $PSCommandPath

# ---------------------------------------------------------------------------
# 1. Required build. Refuse to package if it fails.
# ---------------------------------------------------------------------------

Write-Step 'Running pnpm build (this is a hard prerequisite)'
$buildStartedAt = [DateTime]::UtcNow
& pnpm build
$buildExitCode = $LASTEXITCODE
$buildCompletedAt = [DateTime]::UtcNow

if ($buildExitCode -ne 0) {
  throw "pnpm build failed with exit code $buildExitCode. Refusing to package a release bundle."
}
Write-Host 'pnpm build succeeded.'

$requiredOutputs = @(
  'apps/api/dist/index.js',
  'apps/web/dist/index.html',
  'apps/host-agent/dist/index.js'
)

foreach ($required in $requiredOutputs) {
  $fullPath = Join-Path $script:RepoRoot $required
  if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
    throw "pnpm build succeeded but the required output is missing: $required"
  }
  if ((Get-Item -LiteralPath $fullPath).Length -le 0) {
    throw "pnpm build succeeded but the required output is empty: $required"
  }
}

# ---------------------------------------------------------------------------
# 1b. Regenerate the SBOM from the installed production tree
# ---------------------------------------------------------------------------

Write-Step 'Regenerating CycloneDX SBOM from the installed production tree'
$sbomGenerator = Join-Path $script:RepoRoot 'scripts/release/generate-sbom.mjs'
if (-not (Test-Path -LiteralPath $sbomGenerator -PathType Leaf)) {
  throw "SBOM generator is missing: scripts/release/generate-sbom.mjs"
}
& node $sbomGenerator
$sbomGenerationExitCode = $LASTEXITCODE
$sbomGeneratedAt = [DateTime]::UtcNow
if ($sbomGenerationExitCode -ne 0) {
  throw "SBOM generation failed with exit code $sbomGenerationExitCode. Refusing to package a stale SBOM."
}
$sbomSourcePath = Join-Path $script:RepoRoot 'docs/SBOM.json'
if (-not (Test-Path -LiteralPath $sbomSourcePath -PathType Leaf)) {
  throw 'SBOM generation did not produce docs/SBOM.json.'
}
$lockfileSha256 = Get-Sha256 -Path (Join-Path $script:RepoRoot 'pnpm-lock.yaml')

# ---------------------------------------------------------------------------
# 2. Existing Electron artifacts and source freshness
# ---------------------------------------------------------------------------

$electronReleaseDir = Join-Path $script:RepoRoot 'apps/electron-client/release'
$electronCandidates = @(
  [pscustomobject]@{ File = 'NetPlus-Client-Setup-x64.exe'; Kind = 'windows-nsis-installer' },
  [pscustomobject]@{ File = 'NetPlus-Client-Portable-x64.exe'; Kind = 'windows-portable' },
  [pscustomobject]@{ File = 'NetPlus-Client-Setup-x64.exe.blockmap'; Kind = 'update-blockmap' }
)

$electronPresent = @()
$electronMissing = @()
foreach ($candidate in $electronCandidates) {
  $candidatePath = Join-Path $electronReleaseDir $candidate.File
  if (Test-Path -LiteralPath $candidatePath -PathType Leaf) {
    $item = Get-Item -LiteralPath $candidatePath
    $electronPresent += [pscustomobject]@{
      File        = $candidate.File
      Kind        = $candidate.Kind
      Path        = $candidatePath
      SizeBytes   = $item.Length
      LastWriteUtc = $item.LastWriteTimeUtc
    }
  } else {
    $electronMissing += $candidate.File
  }
}

$installerDir = Join-Path $script:RepoRoot 'installer/windows'
$installerCandidates = @('NetPlus-Server-Setup-x64.exe', 'NetPlus-Host-Agent-x64.msi')
$installerPresent = @()
foreach ($fileName in $installerCandidates) {
  $full = Join-Path $installerDir $fileName
  if (Test-Path -LiteralPath $full -PathType Leaf) {
    $installerPresent += [pscustomobject]@{ File = $fileName; FullPath = $full; LastWriteUtc = (Get-Item -LiteralPath $full).LastWriteTimeUtc }
  }
}

$electronSourceLatestUtc = $null
$electronSourceRoots = @(
  'apps/electron-client/src',
  'apps/electron-client/build',
  'apps/electron-client/package.json'
)
foreach ($sourceRel in $electronSourceRoots) {
  $sourcePath = Join-Path $script:RepoRoot $sourceRel
  if (Test-Path -LiteralPath $sourcePath -PathType Container) {
    Get-ChildItem -LiteralPath $sourcePath -Recurse -File | ForEach-Object {
      if ($null -eq $electronSourceLatestUtc -or $_.LastWriteTimeUtc -gt $electronSourceLatestUtc) {
        $electronSourceLatestUtc = $_.LastWriteTimeUtc
      }
    }
  } elseif (Test-Path -LiteralPath $sourcePath -PathType Leaf) {
    $item = Get-Item -LiteralPath $sourcePath
    if ($null -eq $electronSourceLatestUtc -or $item.LastWriteTimeUtc -gt $electronSourceLatestUtc) {
      $electronSourceLatestUtc = $item.LastWriteTimeUtc
    }
  }
}

$electronStale = @()
foreach ($artifact in $electronPresent) {
  if ($null -ne $electronSourceLatestUtc -and $artifact.LastWriteUtc -lt $electronSourceLatestUtc) {
    $electronStale += $artifact.File
  }
}

# ---------------------------------------------------------------------------
# 3. Create the versioned bundle
# ---------------------------------------------------------------------------

$packagingStartedAt = [DateTime]::UtcNow
$timestamp = $packagingStartedAt.ToString('yyyyMMddTHHmmssZ')
$labelPart = ''
if (-not [string]::IsNullOrWhiteSpace($ReleaseLabel)) {
  $labelPart = '-' + $ReleaseLabel
}
$releaseId = "netplus-$productVersion-pre-$gitShortCommit-$timestamp$labelPart"

if ([string]::IsNullOrWhiteSpace($OutputRoot)) {
  $releaseRoot = Join-Path $script:RepoRoot 'release'
} elseif ([System.IO.Path]::IsPathRooted($OutputRoot)) {
  $releaseRoot = $OutputRoot
} else {
  $releaseRoot = Join-Path $script:RepoRoot $OutputRoot
}

New-Item -ItemType Directory -Path $releaseRoot -Force | Out-Null
$script:Stage = Join-Path $releaseRoot $releaseId
if (Test-Path -LiteralPath $script:Stage) {
  throw "Release folder already exists: $($script:Stage)"
}
New-Item -ItemType Directory -Path $script:Stage -Force | Out-Null

try {
  Write-Step "Creating release bundle $releaseId"

  # --- built outputs -------------------------------------------------------
  Copy-ReleaseTree -SourceRel 'apps/api/dist' -DestRel 'artifacts/api/dist'
  Copy-ReleaseFile -SourceRel 'apps/api/package.json' -DestRel 'artifacts/api/package.json'
  Copy-ReleaseTree -SourceRel 'apps/api/migrations' -DestRel 'artifacts/api/migrations'

  Copy-ReleaseTree -SourceRel 'apps/web/dist' -DestRel 'artifacts/web/dist'

  Copy-ReleaseTree -SourceRel 'apps/host-agent/dist' -DestRel 'artifacts/host-agent/dist'
  Copy-ReleaseFile -SourceRel 'apps/host-agent/package.json' -DestRel 'artifacts/host-agent/package.json'

  # Workspace provenance. This is not a self-contained runtime: dependencies
  # are not vendored into the bundle.
  Copy-ReleaseFile -SourceRel 'package.json' -DestRel 'artifacts/workspace-package.json'
  Copy-ReleaseFile -SourceRel 'pnpm-lock.yaml' -DestRel 'evidence/provenance/pnpm-lock.yaml'
  Copy-ReleaseFile -SourceRel 'pnpm-workspace.yaml' -DestRel 'evidence/provenance/pnpm-workspace.yaml'

  # --- existing Electron artifacts ----------------------------------------
  foreach ($artifact in $electronPresent) {
    Copy-ReleaseFile `
      -SourceRel ('apps/electron-client/release/' + $artifact.File) `
      -DestRel ('artifacts/electron/' + $artifact.File)
  }

  # --- unsigned server/host-agent installers -----------------------------
  foreach ($artifact in $installerPresent) {
    Copy-ReleaseFile `
      -SourceRel ('installer/windows/' + $artifact.File) `
      -DestRel ('artifacts/installers/' + $artifact.File)
  }
  foreach ($meta in @('installer-manifest.json', 'SHA256SUMS')) {
    $metaPath = Join-Path $script:RepoRoot ('installer/windows/' + $meta)
    if (Test-Path -LiteralPath $metaPath -PathType Leaf) {
      Copy-ReleaseFile -SourceRel ('installer/windows/' + $meta) -DestRel ('artifacts/installers/' + $meta)
    }
  }

  $dockerZip = Join-Path $script:RepoRoot 'release/NetPlus-Docker-Deployment.zip'
  if (Test-Path -LiteralPath $dockerZip -PathType Leaf) {
    Copy-ReleaseFile -SourceRel 'release/NetPlus-Docker-Deployment.zip' -DestRel 'artifacts/docker/NetPlus-Docker-Deployment.zip'
    $dockerSha = Join-Path $script:RepoRoot 'release/NetPlus-Docker-Deployment.zip.sha256'
    if (Test-Path -LiteralPath $dockerSha -PathType Leaf) {
      Copy-ReleaseFile -SourceRel 'release/NetPlus-Docker-Deployment.zip.sha256' -DestRel 'artifacts/docker/NetPlus-Docker-Deployment.zip.sha256'
    }
  }

  # --- SBOM, licenses, limitation/test evidence ---------------------------
  Copy-ReleaseFile -SourceRel 'docs/SBOM.json' -DestRel 'evidence/sbom/SBOM.json'
  Copy-ReleaseFile -SourceRel 'docs/THIRD_PARTY_LICENSES.md' -DestRel 'evidence/licenses/THIRD_PARTY_LICENSES.md'
  Copy-ReleaseFile -SourceRel 'docs/DEPENDENCY_INVENTORY.md' -DestRel 'evidence/licenses/DEPENDENCY_INVENTORY.md'
  Copy-ReleaseFile -SourceRel 'docs/KNOWN_LIMITATIONS.md' -DestRel 'evidence/KNOWN_LIMITATIONS.md'
  Copy-ReleaseFile -SourceRel 'docs/TEST_REPORT.md' -DestRel 'evidence/TEST_REPORT.md'
  Copy-ReleaseFile -SourceRel 'docs/WINDOWS_ACCEPTANCE_EVIDENCE.md' -DestRel 'evidence/WINDOWS_ACCEPTANCE_EVIDENCE.md'
  Copy-ReleaseFile -SourceRel 'docs/SECURITY_FINDINGS.md' -DestRel 'evidence/SECURITY_FINDINGS.md'

  # --- audit ---------------------------------------------------------------
  $auditDir = Join-Path $script:Stage 'evidence/audit'
  New-Item -ItemType Directory -Path $auditDir -Force | Out-Null
  $auditRawRel = 'evidence/audit/pnpm-audit-prod.json'
  $auditRawFull = Join-Path $script:Stage $auditRawRel
  $auditSummaryRel = 'evidence/audit/pnpm-audit-summary.json'

  $auditSource = 'executed'
  $auditExecutedAt = $null
  $auditExitCode = $null
  $auditText = ''
  $auditStderrText = ''
  $auditParseError = $null
  $auditObj = $null

  if ($SkipAudit) {
    $auditSource = 'skipped'
    $auditStatus = 'SKIPPED'
    $auditText = ''
  } else {
    if (-not [string]::IsNullOrWhiteSpace($AuditJsonPath)) {
      $auditSource = 'provided-file'
      $providedPath = $AuditJsonPath
      if (-not [System.IO.Path]::IsPathRooted($providedPath)) {
        $providedPath = Join-Path $script:RepoRoot $providedPath
      }
      if (-not (Test-Path -LiteralPath $providedPath -PathType Leaf)) {
        throw "Audit JSON file not found: $providedPath"
      }
      $auditText = [System.IO.File]::ReadAllText($providedPath, [System.Text.Encoding]::UTF8)
      [System.IO.File]::WriteAllText($auditRawFull, $auditText, $script:Utf8NoBom)
      $auditStatus = 'PROVIDED_FILE'
      $script:FileSources[$auditRawRel] = 'provided audit file'
    } else {
      Write-Step 'Running pnpm audit --prod --json'
      $auditExecutedAt = [DateTime]::UtcNow
      $capture = Invoke-PnpmAuditCapture -RawOutputPath $auditRawFull
      $auditExitCode = $capture.ExitCode
      $auditText = $capture.Text
      $auditStderrText = $capture.StderrText
      $script:FileSources[$auditRawRel] = 'generated: pnpm audit --prod --json'
      $auditStatus = 'UNPARSED'
    }

    if (-not [string]::IsNullOrEmpty($auditText)) {
      try {
        $auditObj = $auditText | ConvertFrom-Json
      } catch {
        $auditParseError = $_.Exception.Message
      }
    }

    if ($null -ne $auditObj) {
      $auditMetadata = Get-JsonProperty -Object $auditObj -Name 'metadata' -Default $null
      $vulnerabilities = Get-JsonProperty -Object $auditMetadata -Name 'vulnerabilities' -Default $null
      $vulnerabilityTotal = 0
      if ($null -ne $vulnerabilities) {
        foreach ($severityName in @('info', 'low', 'moderate', 'high', 'critical')) {
          $count = Get-JsonProperty -Object $vulnerabilities -Name $severityName -Default 0
          if ($null -ne $count) { $vulnerabilityTotal += [int]$count }
        }
      }

      if ($null -ne $auditExitCode -and $auditExitCode -ne 0 -and $auditExitCode -ne 1) {
        $auditStatus = 'AUDIT_COMMAND_ERROR'
      } elseif ($vulnerabilityTotal -gt 0) {
        $auditStatus = 'VULNERABILITIES_REPORTED'
      } else {
        $auditStatus = 'NO_KNOWN_VULNERABILITIES'
      }
    } elseif (-not $SkipAudit) {
      $auditStatus = 'UNPARSEABLE'
    }
  }

  # Copy audit stderr if the command produced any.
  $auditStderrRel = 'evidence/audit/pnpm-audit-prod.stderr.txt'
  if (-not [string]::IsNullOrEmpty($auditStderrText)) {
    [System.IO.File]::WriteAllText((Join-Path $script:Stage $auditStderrRel), $auditStderrText, $script:Utf8NoBom)
    $script:FileSources[$auditStderrRel] = 'generated: pnpm audit stderr'
  }

  # Build a factual summary from the audit output. No triage is performed.
  $auditAdvisories = @()
  $auditByModule = @()
  $auditMetadataObject = $null
  if ($null -ne $auditObj) {
    $auditMetadataObject = Get-JsonProperty -Object $auditObj -Name 'metadata' -Default $null
    $advisoriesObject = Get-JsonProperty -Object $auditObj -Name 'advisories' -Default $null
    if ($null -ne $advisoriesObject) {
      foreach ($property in $advisoriesObject.PSObject.Properties) {
        $advisory = $property.Value
        $auditAdvisories += [pscustomobject][ordered]@{
          id                 = [string](Get-JsonProperty -Object $advisory -Name 'id' -Default '')
          module             = [string](Get-JsonProperty -Object $advisory -Name 'module_name' -Default (Get-JsonProperty -Object $advisory -Name 'module' -Default ''))
          severity           = [string](Get-JsonProperty -Object $advisory -Name 'severity' -Default '')
          title              = [string](Get-JsonProperty -Object $advisory -Name 'title' -Default '')
          cves               = @(Get-JsonProperty -Object $advisory -Name 'cves' -Default @())
          vulnerableVersions = [string](Get-JsonProperty -Object $advisory -Name 'vulnerable_versions' -Default '')
          patchedVersions    = [string](Get-JsonProperty -Object $advisory -Name 'patched_versions' -Default '')
          url                = [string](Get-JsonProperty -Object $advisory -Name 'url' -Default '')
        }
      }
    }

    $moduleGroups = $auditAdvisories | Group-Object -Property module
    foreach ($group in $moduleGroups) {
      $severityCounts = [ordered]@{
        info     = 0
        low      = 0
        moderate = 0
        high     = 0
        critical = 0
      }
      foreach ($advisory in $group.Group) {
        if ($severityCounts.Contains($advisory.severity)) {
          $severityCounts[$advisory.severity] = [int]$severityCounts[$advisory.severity] + 1
        } else {
          $severityCounts[$advisory.severity] = 1
        }
      }
      $auditByModule += [pscustomobject][ordered]@{
        module     = $group.Name
        advisories = $group.Count
        severities = $severityCounts
      }
    }
  }

  $auditSummary = [pscustomobject][ordered]@{
    command          = 'pnpm audit --prod --json'
    source           = $auditSource
    executedAtUtc    = if ($null -ne $auditExecutedAt) { $auditExecutedAt.ToString('o') } else { $null }
    exitCode         = $auditExitCode
    status           = $auditStatus
    parseError       = $auditParseError
    metadata         = $auditMetadataObject
    advisoryCount    = $auditAdvisories.Count
    advisoriesByModule = $auditByModule
    advisories       = $auditAdvisories
    rawOutput        = $auditRawRel
    note             = 'Recorded from the actual pnpm audit output. This is not a triage decision, remediation, or proof that the product is vulnerability-free. No dependencies were changed.'
  }
  $auditSummaryJson = $auditSummary | ConvertTo-Json -Depth 20
  [System.IO.File]::WriteAllText((Join-Path $script:Stage $auditSummaryRel), $auditSummaryJson + [Environment]::NewLine, $script:Utf8NoBom)
  $script:FileSources[$auditSummaryRel] = 'generated: audit summary'

  # --- SBOM and license metadata -----------------------------------------
  $sbomSourcePath = Join-Path $script:RepoRoot 'docs/SBOM.json'
  $sbomText = [System.IO.File]::ReadAllText($sbomSourcePath, [System.Text.Encoding]::UTF8)
  $sbomObj = $null
  $sbomParseError = $null
  try {
    $sbomObj = $sbomText | ConvertFrom-Json
  } catch {
    $sbomParseError = $_.Exception.Message
  }

  $sbomTimestampRaw = Get-JsonProperty -Object (Get-JsonProperty -Object $sbomObj -Name 'metadata' -Default $null) -Name 'timestamp' -Default $null
  $sbomTimestampUtc = $null
  if ($null -ne $sbomTimestampRaw) {
    try {
      $sbomTimestampUtc = [DateTimeOffset]::Parse([string]$sbomTimestampRaw).UtcDateTime
    } catch {
      $sbomTimestampUtc = $null
    }
  }

  $lockfileItem = Get-Item -LiteralPath (Join-Path $script:RepoRoot 'pnpm-lock.yaml')
  $sbomOlderThanLockfile = $false
  if ($null -ne $sbomTimestampUtc) {
    $sbomOlderThanLockfile = ($lockfileItem.LastWriteTimeUtc -gt $sbomTimestampUtc)
  }

  $sbomComponents = @(Get-JsonProperty -Object $sbomObj -Name 'components' -Default @())
  $sbomMetadataObject = Get-JsonProperty -Object $sbomObj -Name 'metadata' -Default $null
  $sbomProperties = @(Get-JsonProperty -Object $sbomMetadataObject -Name 'properties' -Default @())
  $sbomLockSha256 = $null
  foreach ($sbomProperty in $sbomProperties) {
    if ([string](Get-JsonProperty -Object $sbomProperty -Name 'name' -Default '') -eq 'netplus:pnpmLockSha256') {
      $sbomLockSha256 = [string](Get-JsonProperty -Object $sbomProperty -Name 'value' -Default '')
    }
  }
  $sbomLockHashMatches = ($null -ne $sbomLockSha256 -and $sbomLockSha256 -eq $lockfileSha256)
  $sbomInfo = [pscustomobject][ordered]@{
    path                     = 'evidence/sbom/SBOM.json'
    source                   = 'docs/SBOM.json'
    generatedByWorkflow      = $true
    generator                = 'scripts/release/generate-sbom.mjs'
    generatedAtUtc           = $sbomGeneratedAt.ToString('o')
    bomFormat                = [string](Get-JsonProperty -Object $sbomObj -Name 'bomFormat' -Default '')
    specVersion              = [string](Get-JsonProperty -Object $sbomObj -Name 'specVersion' -Default '')
    serialNumber             = [string](Get-JsonProperty -Object $sbomObj -Name 'serialNumber' -Default '')
    metadataTimestamp        = if ($null -ne $sbomTimestampRaw) { [string]$sbomTimestampRaw } else { $null }
    componentCount           = $sbomComponents.Count
    parseError               = $sbomParseError
    pnpmLockSha256           = $sbomLockSha256
    lockfileSha256           = $lockfileSha256
    lockfileHashMatches      = $sbomLockHashMatches
    lockfileLastWriteTimeUtc = $lockfileItem.LastWriteTimeUtc.ToString('o')
    sbomOlderThanLockfileMtime = $sbomOlderThanLockfile
    sizeBytes                = (Get-Item -LiteralPath $sbomSourcePath).Length
    sha256                   = Get-Sha256 -Path $sbomSourcePath
    note                     = 'Regenerated by scripts/release/generate-sbom.mjs from the installed production dependency tree. The metadata netplus:pnpmLockSha256 value is compared with the packaged lockfile.'
  }

  $licenseFiles = @()
  foreach ($licenseRel in @('docs/THIRD_PARTY_LICENSES.md', 'docs/DEPENDENCY_INVENTORY.md')) {
    $licensePath = Join-Path $script:RepoRoot $licenseRel
    $licenseFiles += [pscustomobject][ordered]@{
      source    = $licenseRel
      path      = 'evidence/licenses/' + (Split-Path -Leaf $licenseRel)
      sizeBytes = (Get-Item -LiteralPath $licensePath).Length
      sha256    = Get-Sha256 -Path $licensePath
    }
  }
  $licenseInfo = [pscustomobject][ordered]@{
    files = $licenseFiles
    note  = 'Copied from the existing repository inventory. This is informational, not legal advice, and was not regenerated by this workflow.'
  }

  # --- Authenticode status (never sign) ----------------------------------
  $signatureRecords = @()
  $electronArtifactInfo = @()
  foreach ($artifact in $electronPresent) {
    $destRel = 'artifacts/electron/' + $artifact.File
    $destFull = Join-Path $script:Stage $destRel
    $destItem = Get-Item -LiteralPath $destFull
    $builtAfterSource = $true
    if ($null -ne $electronSourceLatestUtc) {
      $builtAfterSource = ($artifact.LastWriteUtc -ge $electronSourceLatestUtc)
    }
    $electronArtifactInfo += [pscustomobject][ordered]@{
      file                       = $artifact.File
      kind                       = $artifact.Kind
      packagedPath               = $destRel
      sourcePath                 = 'apps/electron-client/release/' + $artifact.File
      sizeBytes                  = $destItem.Length
      sha256                     = Get-Sha256 -Path $destFull
      sourceLastWriteTimeUtc     = $artifact.LastWriteUtc.ToString('o')
      electronSourceLatestWriteUtc = if ($null -ne $electronSourceLatestUtc) { $electronSourceLatestUtc.ToString('o') } else { $null }
      builtAfterSource           = $builtAfterSource
    }

    if ($artifact.File -notmatch '\.(exe|msi|dll|sys)$') { continue }
    $signatureInfo = Get-AuthenticodeInfo -Path $destFull
    $signatureRecords += [pscustomobject][ordered]@{
      path             = $destRel
      sizeBytes        = $destItem.Length
      sha256           = Get-Sha256 -Path $destFull
      authenticode     = $signatureInfo
      unsigned         = (-not $signatureInfo.signatureValid)
    }
  }

  foreach ($artifact in $installerPresent) {
    $destRel = 'artifacts/installers/' + $artifact.File
    $destFull = Join-Path $script:Stage $destRel
    $destItem = Get-Item -LiteralPath $destFull
    $signatureInfo = Get-AuthenticodeInfo -Path $destFull
    $signatureRecords += [pscustomobject][ordered]@{
      path         = $destRel
      sizeBytes    = $destItem.Length
      sha256       = Get-Sha256 -Path $destFull
      authenticode = $signatureInfo
      unsigned     = (-not $signatureInfo.signatureValid)
    }
  }

  $certificateSources = @()
  foreach ($envName in @('CSC_LINK', 'WIN_CSC_LINK', 'NETPLUS_SIGN_CERT_THUMBPRINT')) {
    $envValue = [System.Environment]::GetEnvironmentVariable($envName)
    if (-not [string]::IsNullOrWhiteSpace($envValue)) {
      $certificateSources += $envName
    }
  }
  $electronPackagePath = Join-Path $script:RepoRoot 'apps/electron-client/package.json'
  if (Test-Path -LiteralPath $electronPackagePath -PathType Leaf) {
    try {
      $electronPackage = Get-Content -LiteralPath $electronPackagePath -Raw | ConvertFrom-Json
      $winConfig = Get-JsonProperty -Object (Get-JsonProperty -Object $electronPackage -Name 'build' -Default $null) -Name 'win' -Default $null
      foreach ($certField in @('certificateFile', 'certificateSubjectName', 'certificateSha1')) {
        if ($null -ne (Get-JsonProperty -Object $winConfig -Name $certField -Default $null)) {
          $certificateSources += ('electron-builder win.' + $certField)
        }
      }
    } catch {
      # package.json parsing failure is recorded indirectly by the build; do not invent a cert state.
    }
  }
  $certificateConfigured = ($certificateSources.Count -gt 0)

  $validSignatureCount = @($signatureRecords | Where-Object { $_.authenticode.signatureValid }).Count
  $notSignedCount = @($signatureRecords | Where-Object { $_.authenticode.status -eq 'NotSigned' }).Count
  if ($signatureRecords.Count -eq 0) {
    $signingStatus = 'NO_WINDOWS_BINARIES'
  } elseif ($validSignatureCount -eq $signatureRecords.Count) {
    $signingStatus = 'SIGNED_VALID'
  } elseif ($notSignedCount -eq $signatureRecords.Count) {
    $signingStatus = 'UNSIGNED'
  } else {
    $signingStatus = 'MIXED_OR_UNVERIFIED'
  }

  $signingInfo = [pscustomobject][ordered]@{
    certificateConfigured      = $certificateConfigured
    certificateSources         = $certificateSources
    status                     = $signingStatus
    signingPerformedByThisScript = $false
    note                       = 'Authenticode state was read from the packaged files with Get-AuthenticodeSignature. This workflow does not sign, timestamp, or install certificates. Any status other than Valid is not a valid signature.'
  }

  # --- human-readable notices -------------------------------------------
  $signatureLines = @()
  if ($signatureRecords.Count -eq 0) {
    $signatureLines += '  (no Windows PE binaries were packaged)'
  } else {
    foreach ($record in $signatureRecords) {
      $signatureLines += ('  {0}  ->  Authenticode: {1}' -f $record.path, $record.authenticode.status)
    }
  }

  if ($certificateConfigured) {
    $certificateNotice = 'Certificate configuration detected: ' + ($certificateSources -join ', ') + '.'
    $certificateNotice2 = 'This workflow still did not sign or timestamp the binaries; the status below is the packaged file state.'
  } else {
    $certificateNotice = 'No Authenticode certificate was configured for this build.'
    $certificateNotice2 = 'This workflow did not sign, timestamp, or install any certificate.'
  }

  if ($signingStatus -eq 'UNSIGNED') {
    $overallSigningLine = 'OVERALL SIGNING STATUS: UNSIGNED - every packaged Windows binary is NotSigned.'
  } elseif ($signingStatus -eq 'SIGNED_VALID') {
    $overallSigningLine = 'OVERALL SIGNING STATUS: SIGNED_VALID (signature state read from the files; this workflow did not sign them).'
  } else {
    $overallSigningLine = 'OVERALL SIGNING STATUS: ' + $signingStatus + ' - inspect manifest.json before distribution.'
  }

  $unsignedNotice = @(
    'NETPLUS RELEASE BUNDLE - WINDOWS BINARY SIGNING STATUS',
    '======================================================',
    '',
    ('Release ID:   ' + $releaseId),
    ('Product:      NetPlus ' + $productVersion + ' (pre-release)'),
    ('Git commit:   ' + $(if ($gitCommit) { $gitCommit } else { 'unknown' })),
    ('Built (UTC):  ' + $packagingStartedAt.ToString('o')),
    '',
    'THIS IS A PRE-RELEASE BUNDLE. IT IS NOT A STABLE RELEASE.',
    '',
    $certificateNotice,
    $certificateNotice2,
    $overallSigningLine,
    '',
    'Windows binaries in this bundle:',
    ''
  ) + $signatureLines + @(
    '',
    'Do not describe these binaries as signed unless manifest.json shows',
    'signatureValid=true for every Windows binary. Do not publish them as a',
    'stable release. Before any external distribution, configure a real',
    'code-signing certificate and sign plus timestamp the binaries in a',
    'controlled release job.',
    '',
    'See manifest.json (signing, windowsBinaries) and checksums.sha256.'
  )
  [System.IO.File]::WriteAllLines((Join-Path $script:Stage 'UNSIGNED-NOTICE.txt'), [string[]]$unsignedNotice, $script:Utf8NoBom)

  $readme = @(
    'NETPLUS RELEASE BUNDLE',
    '======================',
    '',
    ('Release ID: ' + $releaseId),
    ('Product:    NetPlus ' + $productVersion + ' (pre-release)'),
    '',
    'Contents',
    '--------',
    '  artifacts/api/          API dist, package.json, SQL migrations',
    '  artifacts/web/          Vite production build',
    '  artifacts/host-agent/   Host-agent dist and package.json',
    '  artifacts/electron/     Existing electron-builder NSIS/portable artifacts',
    '  evidence/sbom/          CycloneDX SBOM regenerated from the installed production tree',
    '  evidence/licenses/      Existing license/dependency inventory',
    '  evidence/audit/         Recorded pnpm audit output and factual summary',
    '  evidence/provenance/    Workspace package and lockfile copies',
    '  evidence/               Known limitations, test report, Windows evidence, security findings',
    '  manifest.json           Build provenance, file sizes, SHA-256 hashes, signing state, blockers',
    '  checksums.sha256        SHA-256 for every file except checksums.sha256 itself',
    '  UNSIGNED-NOTICE.txt     Explicit unsigned/pre-release notice',
    '',
    'IMPORTANT',
    '---------',
    '* This is not a self-contained runtime: Node dependencies are not vendored.',
    '* This is not a stable release and is not production-hardened.',
    '* Windows binaries are unsigned unless UNSIGNED-NOTICE.txt says otherwise.',
    '* No signature, timestamp, CVE triage, or download URL is invented by this bundle.',
    '',
    'Verify checksums from this directory (Git Bash):',
    '  sha256sum -c checksums.sha256',
    '',
    'PowerShell equivalent (one file):',
    '  (Get-FileHash -Algorithm SHA256 .\artifacts\electron\NetPlus-Client-Setup-x64.exe).Hash',
    '',
    'Reproduce this bundle from a clean checkout with:',
    '  pnpm install --frozen-lockfile',
    '  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/release/build-release.ps1'
  )
  [System.IO.File]::WriteAllLines((Join-Path $script:Stage 'README.txt'), [string[]]$readme, $script:Utf8NoBom)

  # --- collect every packaged file --------------------------------------
  Write-Step 'Hashing packaged files'
  $files = @()
  $packagedFiles = Get-ChildItem -LiteralPath $script:Stage -Recurse -File | Sort-Object FullName
  foreach ($file in $packagedFiles) {
    $rel = Get-RelativePath -BasePath $script:Stage -TargetPath $file.FullName
    $sourceRel = $null
    if ($script:FileSources.ContainsKey($rel)) {
      $sourceRel = $script:FileSources[$rel]
    }

    $entry = [pscustomobject][ordered]@{
      path            = $rel
      component       = Get-ComponentForPath -RelPath $rel
      kind            = Get-KindForPath -RelPath $rel
      sizeBytes       = $file.Length
      sha256          = Get-Sha256 -Path $file.FullName
      source          = $sourceRel
      lastWriteTimeUtc = $file.LastWriteTimeUtc.ToString('o')
    }

    if ($rel -match '\.(exe|msi|dll|sys)$') {
      $entry | Add-Member -NotePropertyName 'authenticode' -NotePropertyValue (Get-AuthenticodeInfo -Path $file.FullName)
    }

    $files += $entry
  }

  $componentSummaries = @()
  $componentGroups = $files | Group-Object -Property component
  foreach ($group in $componentGroups) {
    $bytes = ($group.Group | Measure-Object -Property sizeBytes -Sum).Sum
    $componentSummaries += [pscustomobject][ordered]@{
      name      = $group.Name
      fileCount = $group.Count
      sizeBytes = [int64]$bytes
    }
  }

  # --- blockers (facts, not promises) -----------------------------------
  $blockers = @()
  if ($gitDirty) {
    $blockers += [pscustomobject][ordered]@{
      id     = 'clean-repository'
      status = 'BLOCKED'
      detail = ('The git working tree was dirty at packaging time (' + $gitStatusEntries.Count + ' status entries captured, dirty=true). The bundle is not reproducible from the git commit alone. Commit/tag the exact source and rebuild from a clean worktree before calling it a reproducible release.')
    }
  }
  if ($scriptIgnoredByGit) {
    $blockers += [pscustomobject][ordered]@{
      id     = 'release-script-gitignored'
      status = 'BLOCKED'
      detail = 'scripts/release/build-release.ps1 is ignored by the repository .gitignore rule `release/`. The workflow runs locally, but it will not be committed unless the rule is narrowed (for example /release/ plus apps/electron-client/release/) or the script is force-added with git add -f. This release-agent session could not edit .gitignore.'
    }
  }
  if ($signingStatus -ne 'SIGNED_VALID') {
    $blockers += [pscustomobject][ordered]@{
      id     = 'code-signing'
      status = 'BLOCKED'
      detail = 'No Authenticode certificate is configured; Windows binaries are unsigned. This workflow does not sign or timestamp.'
    }
  }
  if ($electronMissing.Count -gt 0) {
    $blockers += [pscustomobject][ordered]@{
      id     = 'electron-artifacts-missing'
      status = 'BLOCKED'
      detail = ('Missing electron-builder artifacts: ' + ($electronMissing -join ', '))
    }
  }
  if ($electronStale.Count -gt 0) {
    $blockers += [pscustomobject][ordered]@{
      id     = 'electron-artifacts-stale'
      status = 'BLOCKED'
      detail = ('These Electron artifacts are older than the current electron-client source: ' + ($electronStale -join ', ') + '. Rebuild them with pnpm --filter @netplus/electron-client dist:win.')
    }
  }
  $blockers += [pscustomobject][ordered]@{
    id     = 'host-agent-installer'
    status = 'BLOCKED'
    detail = 'No host-agent MSI/EXE installer or Windows service/session-worker package exists. The bundled agent is a Node.js dist output plus package.json, not an installer.'
  }
  $blockers += [pscustomobject][ordered]@{
    id     = 'msi-service-installer'
    status = 'BLOCKED'
    detail = 'No MSI or Windows service package exists for the API/control plane or host agent. WiX/Inno/standalone NSIS CLI tools are not on PATH and no .NET SDK was reported. The existing Electron installer is an NSIS artifact, not an MSI/service.'
  }
  $blockers += [pscustomobject][ordered]@{
    id     = 'installer-test-matrix'
    status = 'BLOCKED'
    detail = 'No clean-VM install/uninstall/upgrade evidence was produced. The Electron artifacts were packaged but not installed during this run.'
  }
  if ($auditSummary.advisoryCount -gt 0) {
    $blockers += [pscustomobject][ordered]@{
      id     = 'dependency-cve-triage'
      status = 'OPEN'
      detail = ('pnpm audit status ' + $auditStatus + ' with ' + $auditSummary.advisoryCount + ' advisories. No triage or remediation was performed and no dependencies were changed. See evidence/audit/.')
    }
  }
  if (-not $sbomLockHashMatches -or $sbomOlderThanLockfile) {
    $blockers += [pscustomobject][ordered]@{
      id     = 'sbom-regeneration'
      status = 'BLOCKED'
      detail = ('The regenerated SBOM did not validate against the packaged lockfile (metadata timestamp ' + [string]$sbomInfo.metadataTimestamp + '; lockfile mtime ' + [string]$sbomInfo.lockfileLastWriteTimeUtc + '; lockfileHashMatches=' + [string]$sbomLockHashMatches + '; sbomOlderThanLockfileMtime=' + [string]$sbomOlderThanLockfile + ').')
    }
  }
  $blockers += [pscustomobject][ordered]@{
    id     = 'stable-release'
    status = 'BLOCKED'
    detail = 'This is a pre-release bundle. Code signing, host-agent/MSI service packaging, installer testing, clean-repository reproducibility, OS-level isolation, a maintained vulnerability programme and an independent penetration test are not complete.'
  }

  # --- manifest ----------------------------------------------------------
  $manifest = [pscustomobject][ordered]@{
    schemaVersion = 1
    releaseId     = $releaseId
    product       = [pscustomobject][ordered]@{
      name        = 'NetPlus'
      packageName = 'netplus'
      version     = $productVersion
      releaseType = 'pre-release'
      stable      = $false
    }
    build         = [pscustomobject][ordered]@{
      startedAtUtc          = $buildStartedAt.ToString('o')
      completedAtUtc        = $buildCompletedAt.ToString('o')
      packagingStartedAtUtc = $packagingStartedAt.ToString('o')
      pnpmBuildExitCode     = $buildExitCode
      pnpmBuildCommand      = 'pnpm build'
      nodeVersion           = $nodeVersion
      pnpmVersion           = $pnpmVersion
      powerShellVersion     = $powerShellVersion
      osDescription         = $osDescription
      osArchitecture        = $osArchitecture
      scriptIgnoredByGit    = $scriptIgnoredByGit
      lockfileSha256        = $lockfileSha256
      git                   = [pscustomobject][ordered]@{
        commit       = $gitCommit
        shortCommit  = $gitShortCommit
        branch       = $gitBranch
        describe     = $gitDescribe
        dirty        = $gitDirty
        statusEntries = $gitStatusEntries
      }
      electronSourceLatestWriteUtc = if ($null -ne $electronSourceLatestUtc) { $electronSourceLatestUtc.ToString('o') } else { $null }
    }
    files         = $files
    components    = $componentSummaries
    electronArtifacts = $electronArtifactInfo
    windowsBinaries = $signatureRecords
    signing       = $signingInfo
    sbom          = $sbomInfo
    licenses      = $licenseInfo
    audit         = $auditSummary
    blockers      = $blockers
    generation    = [pscustomobject][ordered]@{
      script       = 'scripts/release/build-release.ps1'
      scriptSha256 = $scriptSha256
      command      = 'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/release/build-release.ps1'
      note         = 'All values were read from the workspace/artifacts at packaging time. No signature, timestamp, CVE result or download URL is fabricated.'
    }
  }

  $manifestPath = Join-Path $script:Stage 'manifest.json'
  $manifestJson = $manifest | ConvertTo-Json -Depth 20
  [System.IO.File]::WriteAllText($manifestPath, $manifestJson + [Environment]::NewLine, $script:Utf8NoBom)

  # --- checksums ---------------------------------------------------------
  Write-Step 'Writing checksums.sha256'
  $checksumLines = @()
  $checksumFiles = Get-ChildItem -LiteralPath $script:Stage -Recurse -File | Sort-Object FullName
  foreach ($file in $checksumFiles) {
    $rel = Get-RelativePath -BasePath $script:Stage -TargetPath $file.FullName
    if ($rel -eq 'checksums.sha256') { continue }
    $checksumLines += ((Get-Sha256 -Path $file.FullName) + '  ' + $rel)
  }
  # checksums.sha256 must use LF endings so `sha256sum -c` works from Git Bash/WSL.
  $checksumText = ($checksumLines -join "`n") + "`n"
  [System.IO.File]::WriteAllText((Join-Path $script:Stage 'checksums.sha256'), $checksumText, $script:Utf8NoBom)

  # --- console report ----------------------------------------------------
  $totalBytes = ($files | Measure-Object -Property sizeBytes -Sum).Sum
  Write-Host ''
  Write-Host 'Release bundle created.' -ForegroundColor Green
  Write-Host "  Path:      $($script:Stage)"
  Write-Host "  Manifest:  $manifestPath"
  Write-Host "  Checksums: $(Join-Path $script:Stage 'checksums.sha256')"
  Write-Host "  Files:     $($files.Count + 2) (including manifest and checksums)"
  Write-Host ("  Bytes:     {0}" -f ([int64]$totalBytes + (Get-Item -LiteralPath $manifestPath).Length))
  Write-Host ''
  Write-Host 'Windows binaries:'
  foreach ($record in $signatureRecords) {
    Write-Host ("  {0}  {1} bytes  sha256={2}  Authenticode={3}" -f $record.path, $record.sizeBytes, $record.sha256, $record.authenticode.status)
  }
  Write-Host ''
  Write-Host "Signing status: $signingStatus (certificate configured: $certificateConfigured)"
  Write-Host "Audit status:   $auditStatus"
  Write-Host ''
  Write-Host 'Blockers:'
  foreach ($blocker in $blockers) {
    Write-Host ("  [{0}] {1}: {2}" -f $blocker.status, $blocker.id, $blocker.detail)
  }
  Write-Host ''
}
catch {
  if (Test-Path -LiteralPath $script:Stage) {
    Remove-Item -LiteralPath $script:Stage -Recurse -Force
  }
  Write-Host ''
  Write-Host 'RELEASE PACKAGING FAILED. Incomplete bundle removed.' -ForegroundColor Red
  throw
}
