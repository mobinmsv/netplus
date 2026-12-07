#requires -Version 5.1
<#
.SYNOPSIS
  Create a Start-menu shortcut that opens the NetPlus network configuration script.

.DESCRIPTION
  Installer/lab helper. The shortcut runs Windows PowerShell against
  configure-network.ps1. It contains no token, password or other secret: only
  the script path is passed. Plan mode works as a normal user; Apply/Rollback
  still demand an elevated shell and -Execute, and the firewall/Defender are
  never changed by either script.

.EXAMPLE
  .\install-network-shortcut.ps1
#>
param(
  [string]$Name = 'NetPlus Network Configuration',
  [string]$ConfigPath
)

$ErrorActionPreference = 'Stop'

$scriptPath = Join-Path $PSScriptRoot 'configure-network.ps1'
if (-not (Test-Path -LiteralPath $scriptPath)) {
  throw "Configuration script not found: $scriptPath"
}

$programs = [Environment]::GetFolderPath('Programs')
if (-not $programs -or -not (Test-Path -LiteralPath $programs)) {
  throw 'Start-menu Programs folder was not found for the current user'
}

$shell = New-Object -ComObject WScript.Shell
$shortcutPath = Join-Path $programs "$Name.lnk"
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$scriptPath`""
if ($ConfigPath) {
  $arguments += " -ConfigPath `"$ConfigPath`""
}
$shortcut.Arguments = $arguments
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.IconLocation = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe,0"
$shortcut.Description = 'NetPlus network configuration (plan is read-only; apply/rollback require elevation)'
$shortcut.Save()

[ordered]@{
  created = $true
  shortcut = $shortcutPath
  target = $shortcut.TargetPath
  arguments = $shortcut.Arguments
  note = 'The shortcut carries no secrets. Plan needs no elevation; Apply/Rollback require an elevated shell and -Execute.'
} | ConvertTo-Json -Depth 4
