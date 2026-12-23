#requires -Version 5.1
<#
.SYNOPSIS
  NetPlus Beta service manager: status, start, stop, restart, health, logs,
  diagnostics, backup and portal.
#>
[CmdletBinding()]
param([switch]$NoPause)

$ErrorActionPreference = 'Continue'
$InstallDir = Split-Path -Parent $PSScriptRoot
$ManifestPath = Join-Path $InstallDir 'install-manifest.json'
$Manifest = $null
if (Test-Path -LiteralPath $ManifestPath -PathType Leaf) {
  try { $Manifest = Get-Content -LiteralPath $ManifestPath -Raw | ConvertFrom-Json } catch { }
}
$DataDir = Join-Path $env:ProgramData 'NetPlus'
$LogDir = Join-Path $DataDir 'logs'
$ServiceNames = @('NetPlusPostgres', 'NetPlusAPI')
if ($null -ne $Manifest -and $Manifest.useHttps) { $ServiceNames += 'NetPlusTLS' }

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Host 'Requesting administrator privileges for service control...'
  $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'))
  if ($NoPause) { $arguments += '-NoPause' }
  Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -Verb RunAs | Out-Null
  exit 0
}

function Test-Health {
  $port = 8080
  if ($null -ne $Manifest -and $Manifest.httpPort) { $port = [int]$Manifest.httpPort }
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri ('http://127.0.0.1:' + $port + '/health') -TimeoutSec 5
    return ('HTTP ' + $r.StatusCode + ' ' + $r.Content)
  } catch {
    return ('FAILED: ' + $_.Exception.Message)
  }
}

function Show-Status {
  Write-Host ''
  Write-Host 'NetPlus Beta status' -ForegroundColor Cyan
  foreach ($name in $ServiceNames) {
    $service = Get-Service -Name $name -ErrorAction SilentlyContinue
    if ($null -eq $service) {
      Write-Host ("  {0,-18} NOT INSTALLED" -f $name) -ForegroundColor Yellow
    } elseif ($service.Status -eq 'Running') {
      Write-Host ("  {0,-18} {1}" -f $name, $service.Status) -ForegroundColor Green
    } else {
      Write-Host ("  {0,-18} {1}" -f $name, $service.Status) -ForegroundColor Yellow
    }
  }
  Write-Host ('  API health:        ' + (Test-Health))
  if ($null -ne $Manifest) {
    Write-Host ('  Portal:            ' + $Manifest.publicOrigin)
    Write-Host ('  Version:           ' + $Manifest.version + ' (' + $Manifest.releaseType + ')')
    Write-Host ('  Database:          ' + $Manifest.databaseMode + ' on port ' + $Manifest.databasePort)
    Write-Host ('  Logs:              ' + $LogDir)
    Write-Host ('  Admin username:    ' + $Manifest.adminUsername)
  }
  Write-Host ''
}

function Invoke-ServiceAction {
  param([string]$Action)
  $ordered = @($ServiceNames)
  [array]::Reverse($ordered)
  if ($Action -eq 'start') { $ordered = @($ServiceNames) }
  foreach ($name in $ordered) {
    $service = Get-Service -Name $name -ErrorAction SilentlyContinue
    if ($null -ne $service) {
      Write-Host ("{0} {1}..." -f $Action, $name)
      if ($Action -eq 'stop') { & sc.exe stop $name | Out-Null }
      else { & sc.exe start $name | Out-Null }
    }
  }
  Start-Sleep -Seconds 3
  Show-Status
}

function Invoke-Backup {
  $backupRoot = Join-Path $DataDir 'backups'
  New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $zip = Join-Path $backupRoot ('netplus-data-' + $stamp + '.zip')
  $pgDump = Join-Path $InstallDir 'postgres\bin\pg_dump.exe'
  $dbDump = Join-Path $backupRoot ('netplus-' + $stamp + '.sql')
  $dbPort = 55432
  if ($null -ne $Manifest -and $Manifest.databasePort) { $dbPort = [int]$Manifest.databasePort }
  $credPath = Join-Path $DataDir 'database\netplus-credentials.json'
  if ((Test-Path -LiteralPath $pgDump -PathType Leaf) -and (Test-Path -LiteralPath $credPath -PathType Leaf)) {
    $cred = Get-Content -LiteralPath $credPath -Raw | ConvertFrom-Json
    $env:PGPASSWORD = [string]$cred.password
    try {
      & $pgDump -h 127.0.0.1 -p $dbPort -U ([string]$cred.username) -d ([string]$cred.database) -f $dbDump
      if ($LASTEXITCODE -eq 0) { Write-Host ('Database dump: ' + $dbDump) -ForegroundColor Green }
      else { Write-Host 'Database dump failed.' -ForegroundColor Red }
    } finally {
      Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
    }
  }
  $include = @()
  foreach ($name in @('keys', 'recordings', 'transfers', 'Caddyfile')) {
    $p = Join-Path $DataDir $name
    if (Test-Path -LiteralPath $p) { $include += $p }
  }
  if ($include.Count -gt 0) {
    Compress-Archive -Path $include -DestinationPath $zip -Force
    Write-Host ('Data archive: ' + $zip) -ForegroundColor Green
  }
  Write-Host 'Backup copies are sensitive: they contain private keys and user data.' -ForegroundColor Yellow
}

Show-Status
if ($NoPause) { exit 0 }
while ($true) {
  Write-Host '1) Refresh   2) Start   3) Stop   4) Restart   5) Open portal   6) Open logs'
  Write-Host '7) Diagnostics   8) Backup   9) Open admin guide   0) Exit'
  $choice = Read-Host 'Select'
  switch ($choice) {
    '1' { Show-Status }
    '2' { Invoke-ServiceAction 'start' }
    '3' { Invoke-ServiceAction 'stop' }
    '4' { Invoke-ServiceAction 'stop'; Invoke-ServiceAction 'start' }
    '5' { if ($null -ne $Manifest) { Start-Process ([string]$Manifest.publicOrigin) } }
    '6' { Start-Process explorer.exe $LogDir }
    '7' { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $InstallDir 'scripts\diagnostics.ps1') }
    '8' { Invoke-Backup }
    '9' { Start-Process (Join-Path $InstallDir 'docs\QUICK_START_FA.md') }
    '0' { exit 0 }
    default { Write-Host 'Unknown option.' }
  }
}
