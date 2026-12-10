#requires -Version 5.1
param([Parameter(Mandatory=$true)][string]$WinSWExe,[Parameter(Mandatory=$true)][string]$Config)
$ErrorActionPreference = "Stop"
$p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw "Run elevated (Administrator)." }
$WinSWExe = (Resolve-Path $WinSWExe).Path
if (Test-Path $Config) { & $WinSWExe stop $Config 2>$null; & $WinSWExe uninstall $Config }
Write-Host "Uninstalled; logs preserved under the state dir."
