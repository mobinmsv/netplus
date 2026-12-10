#requires -Version 5.1
<#
.SYNOPSIS
  Administrative validation for the NetPlus per-session supervisor (SYSTEM).
  Does NOT install a persistent service and does NOT weaken security.
.DESCRIPTION
  Requires an elevated PowerShell. Creates a temporary scheduled task that runs
  the supervisor as SYSTEM for a bounded diagnostic, captures --print-sessions,
  then removes the task. A production service still needs a WinSW/NSSM wrapper.
#>
[CmdletBinding()]
param(
  [string]$Config = "$PSScriptRoot\..\..\.data\agent-demo.json",
  [string]$Node = "C:\Program Files\nodejs\node.exe",
  [string]$OutDir = "$PSScriptRoot\..\..\.data\supervisor-admin",
  [int]$Seconds = 20
)
$ErrorActionPreference = "Stop"
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Run this script from an elevated PowerShell (Administrator)."
}
$supervisor = Resolve-Path "$PSScriptRoot\..\..\apps\host-agent\dist\supervisor.js"
$configPath = Resolve-Path $Config
New-Item -ItemType Directory -Force $OutDir | Out-Null
$taskName = "NetPlusSupervisorDiag"
$log = Join-Path $OutDir "supervisor-system.log"
$sessions = Join-Path $OutDir "sessions-system.json"
schtasks /Delete /TN $taskName /F 2>$null | Out-Null
try {
  $cmd = "`"$Node`" `"$supervisor`" --config `"$configPath`" --print-sessions > `"$sessions`" 2>&1"
  schtasks /Create /TN $taskName /TR "cmd.exe /c $cmd" /SC ONCE /ST 00:00 /RU SYSTEM /RL HIGHEST /F | Out-Null
  schtasks /Run /TN $taskName | Out-Null
  Start-Sleep -Seconds 3
  Get-Content $sessions -ErrorAction SilentlyContinue
  schtasks /Delete /TN $taskName /F | Out-Null

  $cmd2 = "`"$Node`" `"$supervisor`" --config `"$configPath`" --session 1 --state-dir `"$OutDir\state`" --max-restarts 1 --allow-capture --allow-input"
  schtasks /Create /TN $taskName /TR "cmd.exe /c $cmd2 > `"$log`" 2>&1" /SC ONCE /ST 00:00 /RU SYSTEM /RL HIGHEST /F | Out-Null
  schtasks /Run /TN $taskName | Out-Null
  Start-Sleep -Seconds $Seconds
  Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*supervisor.js*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  schtasks /Delete /TN $taskName /F | Out-Null
  Write-Host "SYSTEM supervisor log: $log"
  Get-Content $log -ErrorAction SilentlyContinue | Select-Object -First 20
} finally {
  schtasks /Delete /TN $taskName /F 2>$null | Out-Null
}
Write-Host "Rollback: ensure no scheduled task '$taskName' remains and no worker processes are left."
