#requires -Version 5.1
<#
.SYNOPSIS
  One-time cleanup for the pre-Manager host-agent MSI/service and autostart.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$InstallDir
)

$ErrorActionPreference = 'Continue'
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-InstallDir', ('"' + $InstallDir + '"'))
  $elevated = Start-Process -FilePath 'powershell.exe' -ArgumentList $argList -Verb RunAs -Wait -PassThru
  exit $elevated.ExitCode
}

$InstallDir = [System.IO.Path]::GetFullPath($InstallDir)
$managerExe = Join-Path $InstallDir 'manager\NetPlusManager.exe'
$taskName = 'NetPlusHostAgent'
$taskAction = if (Test-Path -LiteralPath $managerExe -PathType Leaf) { '"' + $managerExe + '" --autostart' } else { '' }

# Remove the old Session-0 WinSW service from the retired Host Agent MSI; it
# cannot capture the interactive desktop and must not run alongside Manager.
$oldService = Get-Service -Name 'NetPlusHostAgent' -ErrorAction SilentlyContinue
if ($null -ne $oldService) {
  & sc.exe stop NetPlusHostAgent 2>&1 | Out-Null
  Start-Sleep -Milliseconds 800
  & sc.exe delete NetPlusHostAgent 2>&1 | Out-Null
}

# Remove legacy per-user Run value and Startup shortcut of the current user.
Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'NetPlusHostAgent' -ErrorAction SilentlyContinue
$startupShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'NetPlus Host Agent.lnk'
Remove-Item -LiteralPath $startupShortcut -Force -ErrorAction SilentlyContinue

# Migrate an existing NetPlusHostAgent scheduled task to the Manager binary.
$taskExists = $false
& schtasks.exe /Query /TN $taskName 2>&1 | Out-Null
if ($LASTEXITCODE -eq 0) { $taskExists = $true }
if ($taskExists) {
  if ($taskAction -ne '') {
    $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $taskArgs = '/Create /TN "' + $taskName + '" /TR "\"' + $managerExe + '\" --autostart" /SC ONLOGON /RL HIGHEST /RU "' + $user + '" /IT /F'
    $proc = Start-Process -FilePath 'schtasks.exe' -ArgumentList $taskArgs -Wait -PassThru -WindowStyle Hidden
  } else {
    & schtasks.exe /Delete /TN $taskName /F 2>&1 | Out-Null
  }
}

# Best-effort removal of stale old-MSI Start Menu shortcuts.
$oldPrograms = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\NetPlus Host Agent'
if (Test-Path -LiteralPath $oldPrograms) {
  Remove-Item -LiteralPath $oldPrograms -Recurse -Force -ErrorAction SilentlyContinue
}
$legacyShortcut = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\NetPlus Host Agent.lnk'
Remove-Item -LiteralPath $legacyShortcut -Force -ErrorAction SilentlyContinue
exit 0
