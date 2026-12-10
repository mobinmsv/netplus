#requires -Version 5.1
param([Parameter(Mandatory=$true)][string]$WinSWExe,[Parameter(Mandatory=$true)][string]$Config)
$ErrorActionPreference = "Stop"
$p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw "Run elevated (Administrator)." }
$svc = Get-CimInstance Win32_Service -Filter "Name='NetPlusSessionSupervisor'" -ErrorAction SilentlyContinue
if (-not $svc) { Write-Host "Service not installed"; exit 1 }
"name=$($svc.Name) state=$($svc.State) start=$($svc.StartMode) account=$($svc.StartName)"
qwinsta
$proc = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*supervisor.js*" }
$proc | Select-Object ProcessId,Name,CommandLine | Format-List
