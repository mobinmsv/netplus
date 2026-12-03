#requires -Version 5.1
<#
.SYNOPSIS
  Collect NetPlus Beta diagnostics without reading secrets.

.DESCRIPTION
  Writes a text report under C:\ProgramData\NetPlus\logs and prints a short
  summary. The report covers services, ports, embedded PostgreSQL readiness,
  API/portal health, versions, disk space and the newest log lines. It never
  reads server/api/.env or the database credentials file.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  $argLine = '-NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '"'
  Start-Process -FilePath 'powershell.exe' -ArgumentList $argLine -Verb RunAs | Out-Null
  exit 0
}

$InstallDir = Split-Path -Parent $PSScriptRoot
$ManifestPath = Join-Path $InstallDir 'install-manifest.json'
$DataDir = Join-Path $env:ProgramData 'NetPlus'
$LogDir = Join-Path $DataDir 'logs'
New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
$ReportPath = Join-Path $LogDir ('diagnostics-' + (Get-Date).ToString('yyyyMMdd-HHmmss') + '.txt')

$manifest = $null
if (Test-Path -LiteralPath $ManifestPath -PathType Leaf) {
  try { $manifest = Get-Content -LiteralPath $ManifestPath -Raw | ConvertFrom-Json } catch { }
}

$lines = New-Object System.Collections.Generic.List[string]
function Add-Line { param([string]$Text = '') $lines.Add($Text) }
function Add-Section { param([string]$Title) Add-Line ''; Add-Line ('=== ' + $Title + ' ===') }

Add-Line 'NetPlus Beta diagnostics'
Add-Line ('Generated: ' + (Get-Date).ToString('o'))
Add-Line ('Computer:  ' + $env:COMPUTERNAME)
Add-Line ('User:      ' + [Environment]::UserName)
Add-Line ('Install:   ' + $InstallDir)
Add-Line ('Data:      ' + $DataDir)

Add-Section 'Install manifest'
if ($null -eq $manifest) {
  Add-Line 'install-manifest.json not found or unreadable.'
} else {
  Add-Line ('Version:       ' + $manifest.version)
  Add-Line ('Release type:  ' + $manifest.releaseType)
  Add-Line ('Public origin: ' + $manifest.publicOrigin)
  Add-Line ('Database:      ' + $manifest.databaseMode + ' port ' + $manifest.databasePort)
  Add-Line ('HTTPS:         ' + $manifest.useHttps)
  Add-Line ('Health:        ' + $manifest.healthCheck)
}

Add-Section 'Windows services'
foreach ($name in @('NetPlusPostgres', 'NetPlusAPI', 'NetPlusTLS', 'NetPlusHostAgent')) {
  $service = Get-Service -Name $name -ErrorAction SilentlyContinue
  if ($null -eq $service) {
    Add-Line ("{0,-18} NOT INSTALLED" -f $name)
  } else {
    $startType = (Get-CimInstance Win32_Service -Filter ("Name='" + $name + "'") -ErrorAction SilentlyContinue).StartMode
    Add-Line ("{0,-18} {1,-10} StartType={2}" -f $name, $service.Status, $startType)
  }
}

Add-Section 'Embedded PostgreSQL'
$pgIsReady = Join-Path $InstallDir 'postgres\bin\pg_isready.exe'
$dbPort = 55432
if ($null -ne $manifest -and $manifest.databasePort) { $dbPort = [int]$manifest.databasePort }
if (Test-Path -LiteralPath $pgIsReady -PathType Leaf) {
  $ready = & $pgIsReady -h 127.0.0.1 -p $dbPort -d postgres 2>&1
  Add-Line ('pg_isready: ' + (($ready | ForEach-Object { [string]$_ }) -join ' ') + ' (exit ' + $LASTEXITCODE + ')')
  $pgVersion = & (Join-Path $InstallDir 'postgres\bin\postgres.exe') --version 2>&1
  Add-Line ('postgres: ' + (($pgVersion | ForEach-Object { [string]$_ }) -join ' '))
} else {
  Add-Line 'pg_isready.exe not found.'
}

Add-Section 'HTTP health'
$apiPort = 8080
if ($null -ne $manifest -and $manifest.httpPort) { $apiPort = [int]$manifest.httpPort }
try {
  $health = Invoke-WebRequest -UseBasicParsing -Uri ('http://127.0.0.1:' + $apiPort + '/health') -TimeoutSec 10
  Add-Line ('API /health: HTTP ' + $health.StatusCode + ' ' + $health.Content)
} catch {
  Add-Line ('API /health failed: ' + $_.Exception.Message)
}
if ($null -ne $manifest -and $manifest.publicOrigin) {
  $oldCallback = [System.Net.ServicePointManager]::ServerCertificateValidationCallback
  [System.Net.ServicePointManager]::ServerCertificateValidationCallback = { param($s, $c, $ch, $e) return $true }
  try {
    $portal = Invoke-WebRequest -UseBasicParsing -Uri ([string]$manifest.publicOrigin) -TimeoutSec 15
    Add-Line ('Portal: HTTP ' + $portal.StatusCode + ' (' + $portal.RawContentLength + ' bytes)')
  } catch {
    Add-Line ('Portal failed: ' + $_.Exception.Message)
  } finally {
    [System.Net.ServicePointManager]::ServerCertificateValidationCallback = $oldCallback
  }
}

Add-Section 'Listening ports'
$ports = @($apiPort, $dbPort)
if ($null -ne $manifest -and $manifest.useHttps) { $ports += [int]$manifest.tlsPort }
$netstat = & netstat.exe -ano 2>$null
foreach ($port in ($ports | Select-Object -Unique)) {
  $rows = @($netstat | Where-Object { $_ -match (':' + $port + '\s') })
  if ($rows.Count -eq 0) {
    Add-Line ("TCP {0}: not listening" -f $port)
  } else {
    foreach ($m in $rows) { Add-Line ('  ' + $m.Trim()) }
  }
}

Add-Section 'Disk and memory'
Get-PSDrive -Name C -ErrorAction SilentlyContinue | ForEach-Object {
  Add-Line ('C: used ' + [math]::Round($_.Used / 1GB, 2) + ' GB; free ' + [math]::Round($_.Free / 1GB, 2) + ' GB')
}
Get-CimInstance Win32_OperatingSystem | ForEach-Object {
  Add-Line ('RAM free ' + [math]::Round($_.FreePhysicalMemory / 1MB, 2) + ' GB of ' + [math]::Round($_.TotalVisibleMemorySize / 1MB, 2) + ' GB')
}

Add-Section 'Host agent (current user)'
$agentConfig = Join-Path $env:LOCALAPPDATA 'NetPlus\agent\agent.json'
if (Test-Path -LiteralPath $agentConfig -PathType Leaf) {
  try {
    $agent = Get-Content -LiteralPath $agentConfig -Raw | ConvertFrom-Json
    Add-Line ('Enrolled: yes; host ' + $agent.hostId + ' (' + $agent.name + ') against ' + $agent.server)
  } catch {
    Add-Line 'Agent config exists but is unreadable (DPAPI is per-user).'
  }
} else {
  Add-Line 'Not enrolled for this Windows user.'
}
$agentLog = Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'NetPlus\logs') -Filter 'agent-*.out.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($agentLog) {
  Add-Line ('Agent log: ' + $agentLog.FullName)
}

Add-Section 'Newest installer and service logs'
foreach ($pattern in @('install-*.log', 'NetPlusAPI.*.log', 'NetPlusTLS.*.log', 'postgresql-*.log')) {
  $log = Get-ChildItem -LiteralPath $LogDir -Filter $pattern -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($log) {
    Add-Line ''
    Add-Line ('--- ' + $log.Name + ' (last 25 lines) ---')
    Get-Content -LiteralPath $log.FullName -Tail 25 | ForEach-Object { Add-Line ([string]$_) }
  }
}

[System.IO.File]::WriteAllLines($ReportPath, [string[]]$lines, (New-Object System.Text.UTF8Encoding($false)))
Write-Host ''
Write-Host 'NetPlus diagnostics written to:' -ForegroundColor Green
Write-Host ('  ' + $ReportPath)
Write-Host ''
$lines | Select-Object -First 45 | ForEach-Object { Write-Host $_ }
Write-Host ''
Read-Host 'Press Enter to open the log folder' | Out-Null
Start-Process explorer.exe $LogDir
