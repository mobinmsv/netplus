#requires -Version 5.1
<#
.SYNOPSIS
  Assemble the NetPlus 0.1.0-beta.1 internal-evaluation release directory.

.DESCRIPTION
  Copies the standalone setup, optional Electron artifacts, docs, SBOM and
  evidence; writes SHA256SUMS.txt and RELEASE_MANIFEST.json. It does not sign
  anything and refuses to claim a stable release.
#>
[CmdletBinding()]
param(
  [string]$InstallerPath = '',
  [string]$OutputDir = '',
  [string]$ReleaseBundle = ''
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
if ([string]::IsNullOrWhiteSpace($InstallerPath)) {
  $InstallerPath = Join-Path $RepoRoot 'installer\windows\NetPlus-Beta-Setup-x64.exe'
}
if ([string]::IsNullOrWhiteSpace($OutputDir)) {
  $OutputDir = Join-Path $RepoRoot 'release\netplus-0.1.0-beta.1'
}
if ([string]::IsNullOrWhiteSpace($ReleaseBundle)) {
  $latest = Get-ChildItem -LiteralPath (Join-Path $RepoRoot 'release') -Directory -Filter 'netplus-0.1.0-pre-*' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($latest) { $ReleaseBundle = $latest.FullName }
}
$InstallerPath = (Resolve-Path -LiteralPath $InstallerPath).Path
if (Test-Path -LiteralPath $OutputDir) { Remove-Item -LiteralPath $OutputDir -Recurse -Force }
New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Copy-Doc {
  param([string]$Relative)
  $source = Join-Path $RepoRoot $Relative
  if (Test-Path -LiteralPath $source -PathType Leaf) {
    Copy-Item -LiteralPath $source -Destination $OutputDir
  }
}

$setupName = 'NetPlus-Beta-Setup-x64.exe'
Copy-Item -LiteralPath $InstallerPath -Destination (Join-Path $OutputDir $setupName)

if ($ReleaseBundle) {
  foreach ($name in @('NetPlus-Client-Setup-x64.exe', 'NetPlus-Client-Portable-x64.exe')) {
    $p = Join-Path $ReleaseBundle ('artifacts\electron\' + $name)
    if (Test-Path -LiteralPath $p -PathType Leaf) { Copy-Item -LiteralPath $p -Destination $OutputDir }
  }
  $sbom = Join-Path $ReleaseBundle 'evidence\sbom\SBOM.json'
  if (Test-Path -LiteralPath $sbom -PathType Leaf) { Copy-Item -LiteralPath $sbom -Destination (Join-Path $OutputDir 'SBOM.json') }
}

Copy-Doc 'docs\BETA_QUICK_START_FA.md'
Copy-Doc 'docs\BETA_INSTALLATION_GUIDE_FA.md'
Copy-Doc 'docs\BETA_SCOPE.md'
Copy-Doc 'docs\KNOWN_LIMITATIONS.md'
Copy-Doc 'docs\INSTALLATION_TEST_REPORT.md'
Copy-Doc 'docs\RELEASE_NOTES_BETA.md'
Copy-Doc 'docs\BETA_RELEASE_REPORT_FA.md'

$setupHash = (Get-FileHash -LiteralPath (Join-Path $OutputDir $setupName) -Algorithm SHA256).Hash.ToLowerInvariant()
$setupSize = (Get-Item -LiteralPath (Join-Path $OutputDir $setupName)).Length
$commit = (& git -C $RepoRoot rev-parse HEAD).Trim()
$short = (& git -C $RepoRoot rev-parse --short HEAD).Trim()
$status = @(& git -C $RepoRoot status --porcelain)
$dirty = $status.Count -gt 0

$files = New-Object System.Collections.Generic.List[object]
foreach ($file in (Get-ChildItem -LiteralPath $OutputDir -File | Sort-Object Name)) {
  if ($file.Name -eq 'SHA256SUMS.txt' -or $file.Name -eq 'RELEASE_MANIFEST.json') { continue }
  $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  $files.Add([ordered]@{ name = $file.Name; sizeBytes = $file.Length; sha256 = $hash })
}
$lines = foreach ($f in $files) { $f.sha256 + '  ' + $f.name }
[System.IO.File]::WriteAllText((Join-Path $OutputDir 'SHA256SUMS.txt'), (($lines -join "`n") + "`n"), $utf8)

$manifest = [ordered]@{
  schemaVersion = 1
  product = 'NetPlus'
  version = '0.1.0-beta.1'
  classification = 'BETA_CANDIDATE — INTERNAL EVALUATION — UNSIGNED — NOT STABLE'
  signing = 'UNSIGNED (no Authenticode certificate; no SmartScreen bypass)'
  source = [ordered]@{
    commit = $commit
    shortCommit = $short
    dirty = $dirty
    statusEntries = $status
  }
  setup = [ordered]@{
    file = $setupName
    sizeBytes = $setupSize
    sha256 = $setupHash
    bundled = @(
      'Node.js 22.20.0',
      'PostgreSQL 16.9 (EDB binaries)',
      'Caddy 2.11.9',
      'WinSW 2.14.2',
      'Microsoft Visual C++ 2015-2022 x64 redistributable'
    )
    prerequisites = @(
      'Windows 10/11 x64 or Windows Server 2022 x64',
      'Administrator for service installation',
      'No Node.js/pnpm/PostgreSQL development tooling required'
    )
  }
  files = $files
  evidence = [ordered]@{
    installationTestReport = 'INSTALLATION_TEST_REPORT.md'
    sbom = $(if (Test-Path (Join-Path $OutputDir 'SBOM.json')) { 'SBOM.json (CycloneDX; pnpm production dependencies; bundled binaries listed above)' } else { 'not included' })
  }
  limitations = @(
    'Unsigned; SmartScreen may warn.',
    'Host agent runs interactively with --isolation off; OS-level launch isolation is not complete.',
    'Printing, audio, drive redirection, browser RDP and production WebRTC are deferred.',
    'Clean-VM install/upgrade/reboot acceptance is not complete unless INSTALLATION_TEST_REPORT.md says otherwise.',
    'PostgreSQL runs as LocalSystem in this beta.'
  )
}
$json = $manifest | ConvertTo-Json -Depth 10
[System.IO.File]::WriteAllText((Join-Path $OutputDir 'RELEASE_MANIFEST.json'), $json + [Environment]::NewLine, $utf8)

Write-Host ''
Write-Host 'Beta release directory assembled.' -ForegroundColor Green
Write-Host ('  Path:   ' + $OutputDir)
Write-Host ('  Setup:  ' + $setupSize + ' bytes  sha256=' + $setupHash)
Write-Host ('  Commit: ' + $short + ' dirty=' + $dirty)
