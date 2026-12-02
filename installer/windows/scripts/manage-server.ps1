#requires -Version 5.1
<#
.SYNOPSIS
  Small NetPlus Server console: status, start, stop, restart, logs and portal.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Continue'
$installDir = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $installDir 'install-manifest.json'
$manifest = $null
if (Test-Path -LiteralPath $manifestPath -PathType Leaf) {
  try { $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json } catch { }
}

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Host 'Requesting administrator privileges for service control...'
  $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'))
  Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -Verb RunAs | Out-Null
  exit 0
}

$serviceNames = @('NetPlusAPI')
if ($null -ne $manifest -and $manifest.useHttps) { $serviceNames += 'NetPlusTLS' }

function Show-Status {
  Write-Host ''
  Write-Host 'NetPlus Server status' -ForegroundColor Cyan
  foreach ($name in $serviceNames) {
    $service = Get-Service -Name $name -ErrorAction SilentlyContinue
    if ($null -eq $service) {
      Write-Host ("  {0,-14} NOT INSTALLED" -f $name) -ForegroundColor Yellow
    } else {
      Write-Host ("  {0,-14} {1}" -f $name, $service.Status)
    }
  }
  if ($null -ne $manifest) {
    Write-Host ''
    Write-Host ("  Portal:  {0}" -f $manifest.publicOrigin)
    Write-Host ("  Logs:    {0}" -f (Join-Path $manifest.dataDir 'logs'))
  }
  Write-Host ''
}

function Invoke-ServiceAction {
  param([string]$Action)
  foreach ($name in $serviceNames) {
    $service = Get-Service -Name $name -ErrorAction SilentlyContinue
    if ($null -ne $service) {
      Write-Host ("{0} {1}..." -f $Action, $name)
      & sc.exe $Action $name | Out-Null
    }
  }
  Start-Sleep -Seconds 2
  Show-Status
}

Show-Status
while ($true) {
  Write-Host '1) Refresh status   2) Start   3) Stop   4) Restart   5) Open portal   6) Open logs   0) Exit'
  $choice = Read-Host 'Select'
  switch ($choice) {
    '1' { Show-Status }
    '2' { Invoke-ServiceAction 'start' }
    '3' { Invoke-ServiceAction 'stop' }
    '4' { Invoke-ServiceAction 'stop'; Invoke-ServiceAction 'start' }
    '5' { if ($null -ne $manifest) { Start-Process ([string]$manifest.publicOrigin) } }
    '6' { if ($null -ne $manifest) { Start-Process explorer.exe (Join-Path $manifest.dataDir 'logs') } }
    '0' { exit 0 }
    default { Write-Host 'Unknown option.' }
  }
}
