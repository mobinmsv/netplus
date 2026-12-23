#requires -Version 5.1
<#
.SYNOPSIS
  Uninstall NetPlus installed by the custom installer. Keeps data by default.
  Pass -RemoveData to also delete C:\ProgramData\NetPlus.
#>
[CmdletBinding()]
param(
  [string]$InstallDir = '',
  [string]$DataDir = '',
  [switch]$RemoveData
)

$ErrorActionPreference = 'Continue'
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  $argsList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'))
  if ($InstallDir) { $argsList += @('-InstallDir', ('"' + $InstallDir + '"')) }
  if ($DataDir) { $argsList += @('-DataDir', ('"' + $DataDir + '"')) }
  if ($RemoveData) { $argsList += '-RemoveData' }
  $elevated = Start-Process -FilePath 'powershell.exe' -ArgumentList $argsList -Verb RunAs -Wait -PassThru
  exit $elevated.ExitCode
}

if ([string]::IsNullOrWhiteSpace($InstallDir)) {
  $InstallDir = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
}
$InstallDir = [System.IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
if ([string]::IsNullOrWhiteSpace($DataDir)) { $DataDir = Join-Path $env:ProgramData 'NetPlus' }
$manifestPath = Join-Path $InstallDir 'install-manifest.json'
if (Test-Path -LiteralPath $manifestPath -PathType Leaf) {
  try {
    $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    if ($manifest.dataDir) { $DataDir = [string]$manifest.dataDir }
  } catch { }
}

Get-Process -Name 'NetPlusManager', 'NetPlusHostAgent' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
$uninstallServer = Join-Path $InstallDir 'scripts\uninstall-server.ps1'
if (Test-Path -LiteralPath $uninstallServer -PathType Leaf) {
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $uninstallServer -InstallDir $InstallDir -DataDir $DataDir 2>&1 | ForEach-Object { Write-Output $_ }
} else {
  foreach ($svc in @('NetPlusTLS', 'NetPlusAPI', 'NetPlusPostgres')) {
    & sc.exe stop $svc 2>&1 | Out-Null
    & sc.exe delete $svc 2>&1 | Out-Null
  }
}
& schtasks.exe /Delete /TN 'NetPlusHostAgent' /F 2>&1 | Out-Null

# Remove shortcuts and uninstall registration.
$programs = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\NetPlus'
if (Test-Path -LiteralPath $programs) { Remove-Item -LiteralPath $programs -Recurse -Force -ErrorAction SilentlyContinue }
Remove-Item -Path 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\NetPlus' -Recurse -Force -ErrorAction SilentlyContinue

if ($RemoveData -or (Test-Path -LiteralPath (Join-Path $InstallDir 'remove-data.flag') -PathType Leaf)) {
  $resolvedData = [System.IO.Path]::GetFullPath($DataDir).TrimEnd('\')
  $expected = [System.IO.Path]::GetFullPath((Join-Path $env:ProgramData 'NetPlus')).TrimEnd('\')
  if ($resolvedData -eq $expected -and (Test-Path -LiteralPath $resolvedData)) {
    Remove-Item -LiteralPath $resolvedData -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# Delete the install directory after this process exits (the running script file lives inside it).
$cmd = 'ping -n 3 127.0.0.1 >nul & rmdir /s /q "' + $InstallDir + '"'
Start-Process -FilePath 'cmd.exe' -ArgumentList @('/d', '/s', '/c', $cmd) -WindowStyle Hidden | Out-Null
Write-Output 'NetPlus uninstalled. Data kept at C:\ProgramData\NetPlus unless -RemoveData was passed.'
exit 0
