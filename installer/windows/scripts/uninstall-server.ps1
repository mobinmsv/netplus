#requires -Version 5.1
<#
.SYNOPSIS
  Stop and remove NetPlus Beta services before Inno Setup removes files.

.DESCRIPTION
  By default the database, keys, recordings, transfers and logs under
  C:\ProgramData\NetPlus are preserved for a future upgrade. Pass
  /REMOVEDATA=1 to the uninstaller, or answer Yes to the uninstall prompt, to
  delete them. The uninstaller never deletes a path it cannot confirm belongs
  to NetPlus.
#>
[CmdletBinding()]
param(
  [string]$InstallDir = '',
  [string]$DataDir = ''
)

$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  $argLine = '-NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '" -InstallDir "' + $InstallDir + '"'
  if ($DataDir) { $argLine += ' -DataDir "' + $DataDir + '"' }
  $elevated = Start-Process -FilePath 'powershell.exe' -ArgumentList $argLine -Verb RunAs -Wait -PassThru
  exit $elevated.ExitCode
}

function Write-Log {
  param([string]$Message)
  Write-Host ('[uninstall] ' + $Message)
}

if ([string]::IsNullOrWhiteSpace($InstallDir)) { $InstallDir = Split-Path -Parent $PSScriptRoot }
if ([string]::IsNullOrWhiteSpace($DataDir)) { $DataDir = Join-Path $env:ProgramData 'NetPlus' }

$manifestPath = Join-Path $InstallDir 'install-manifest.json'
if (Test-Path -LiteralPath $manifestPath -PathType Leaf) {
  try {
    $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    if ($manifest.dataDir) { $DataDir = [string]$manifest.dataDir }
  } catch { }
}

$serviceDir = Join-Path $InstallDir 'service'
$pgCtl = Join-Path $InstallDir 'postgres\bin\pg_ctl.exe'

foreach ($name in @('NetPlusTLS', 'NetPlusAPI')) {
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

if (Get-Service -Name 'NetPlusPostgres' -ErrorAction SilentlyContinue) {
  Write-Log 'Stopping and unregistering NetPlusPostgres'
  & sc.exe stop NetPlusPostgres 2>&1 | Out-Null
  try { (Get-Service -Name NetPlusPostgres).WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30)) } catch { }
  if (Test-Path -LiteralPath $pgCtl -PathType Leaf) {
    & $pgCtl unregister -N NetPlusPostgres 2>&1 | Out-Null
  }
  if (Get-Service -Name 'NetPlusPostgres' -ErrorAction SilentlyContinue) {
    & sc.exe delete NetPlusPostgres 2>&1 | Out-Null
  }
}

# Remove the per-user Startup shortcut and Scheduled Task from older builds.
$startupPattern = Join-Path $env:SystemDrive 'Users\*\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\NetPlus Host Agent.lnk'
foreach ($link in (Get-ChildItem -Path $startupPattern -ErrorAction SilentlyContinue)) {
  Remove-Item -LiteralPath $link.FullName -Force -ErrorAction SilentlyContinue
  Write-Log ('Removed startup shortcut ' + $link.FullName)
}
& schtasks.exe /Delete /TN 'NetPlusHostAgent' /F 2>&1 | Out-Null
if ($LASTEXITCODE -eq 0) { Write-Log 'Removed NetPlusHostAgent Scheduled Task' }

foreach ($rule in (Get-NetFirewallRule -DisplayName 'NetPlus Beta*' -ErrorAction SilentlyContinue)) {
  Remove-NetFirewallRule -InputObject $rule -ErrorAction SilentlyContinue
  Write-Log ('Removed firewall rule ' + $rule.DisplayName)
}

$flagPath = Join-Path $InstallDir 'remove-data.flag'
$removeData = Test-Path -LiteralPath $flagPath -PathType Leaf
if ($removeData) {
  $resolvedData = [System.IO.Path]::GetFullPath($DataDir).TrimEnd('\')
  $expectedRoot = [System.IO.Path]::GetFullPath((Join-Path $env:ProgramData 'NetPlus')).TrimEnd('\')
  if ($resolvedData -eq $expectedRoot) {
    Write-Log "Deleting NetPlus data at $resolvedData (explicitly requested)"
    Remove-Item -LiteralPath $resolvedData -Recurse -Force -ErrorAction SilentlyContinue
  } else {
    Write-Log "Refusing to delete unexpected data path: $resolvedData" 
  }
} else {
  Write-Log "Data under $DataDir was kept for upgrade or manual cleanup."
  Write-Log 'Run the uninstaller with /REMOVEDATA=1 to delete it.'
}

Write-Log 'NetPlus Beta services removed. Files will be deleted by the uninstaller.'
exit 0
