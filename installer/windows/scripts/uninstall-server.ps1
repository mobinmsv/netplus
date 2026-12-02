#requires -Version 5.1
<#
.SYNOPSIS
  Stop and remove NetPlus Server services before Inno Setup removes files.

.DESCRIPTION
  Data under C:\ProgramData\NetPlus is intentionally kept so an uninstall
  cannot destroy encryption keys, logs or a database connection configuration.
  Delete that directory manually after confirming it is no longer needed.
#>
[CmdletBinding()]
param(
  [string]$InstallDir = '',
  [string]$DataDir = ''
)

$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'

function Write-Log {
  param([string]$Message)
  Write-Host ('[uninstall] ' + $Message)
}

if ([string]::IsNullOrWhiteSpace($InstallDir)) {
  $InstallDir = Split-Path -Parent $PSScriptRoot
}
if ([string]::IsNullOrWhiteSpace($DataDir)) {
  $DataDir = Join-Path $env:ProgramData 'NetPlus'
}

$manifestPath = Join-Path $InstallDir 'install-manifest.json'
if (Test-Path -LiteralPath $manifestPath -PathType Leaf) {
  try {
    $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    if ($manifest.dataDir) { $DataDir = [string]$manifest.dataDir }
  } catch { }
}

$serviceDir = Join-Path $InstallDir 'service'
foreach ($name in @('NetPlusTLS', 'NetPlusAPI', 'NetPlusHostAgent')) {
  $exe = Join-Path $serviceDir ($name + '.exe')
  Write-Log "Stopping and removing service $name"
  if (Test-Path -LiteralPath $exe -PathType Leaf) {
    & $exe stop 2>&1 | Out-Null
    & $exe uninstall 2>&1 | Out-Null
  } else {
    & sc.exe stop $name 2>&1 | Out-Null
    & sc.exe delete $name 2>&1 | Out-Null
  }
}

foreach ($ruleName in @('NetPlus Server (TCP 80)', 'NetPlus Server (TCP 443)', 'NetPlus Server (TCP 8080)', 'NetPlus Server (TCP 8443)')) {
  Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
}

Write-Log "Files under $InstallDir will be removed by the uninstaller."
Write-Log "Data under $DataDir was kept. Delete it manually if it is no longer needed."
exit 0
