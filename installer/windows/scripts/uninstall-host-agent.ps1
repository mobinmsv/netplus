#requires -Version 5.1
<#
.SYNOPSIS
  Stop and remove the NetPlus Host Agent service. Keeps the enrolled agent
  config and logs under C:\ProgramData\NetPlusHostAgent for manual cleanup.
#>
[CmdletBinding()]
param([string]$InstallDir = '')

$ErrorActionPreference = 'Continue'
if ([string]::IsNullOrWhiteSpace($InstallDir)) { $InstallDir = Split-Path -Parent $PSScriptRoot }
$serviceDir = Join-Path $InstallDir 'service'
$serviceExe = Join-Path $serviceDir 'NetPlusHostAgent.exe'

Write-Host 'Stopping and removing NetPlusHostAgent service...'
if (Test-Path -LiteralPath $serviceExe -PathType Leaf) {
  & $serviceExe stop 2>&1 | Out-Null
  & $serviceExe uninstall 2>&1 | Out-Null
} else {
  & sc.exe stop NetPlusHostAgent 2>&1 | Out-Null
  & sc.exe delete NetPlusHostAgent 2>&1 | Out-Null
}
Write-Host 'NetPlusHostAgent service removed. Data under C:\ProgramData\NetPlusHostAgent was kept.'
exit 0
