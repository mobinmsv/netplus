#requires -Version 5.1
<#
.SYNOPSIS
  Repair a NetPlus Server installation: re-apply migrations, rewrite service
  configuration and restart services. Keeps the existing database and admin.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$installDir = Split-Path -Parent $PSScriptRoot
$manifest = Join-Path $installDir 'install-manifest.json'
if (-not (Test-Path -LiteralPath $manifest -PathType Leaf)) {
  Write-Host 'install-manifest.json was not found. Reinstall NetPlus Server instead.' -ForegroundColor Red
  exit 1
}

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Host 'Requesting administrator privileges...'
  $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'))
  Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -Verb RunAs | Out-Null
  exit 0
}

$installer = Join-Path $installDir 'scripts\install-server.ps1'
if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) {
  Write-Host 'install-server.ps1 is missing; reinstall NetPlus Server.' -ForegroundColor Red
  exit 1
}

& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installer -ConfigPath $manifest -Repair
exit $LASTEXITCODE
