#requires -Version 5.1
<#
.SYNOPSIS
  Start, stop or inspect the NetPlus host agent in the current interactive
  Windows session.

.DESCRIPTION
  The beta host agent must run in the signed-in user's desktop session. A
  Windows service runs in Session 0 and cannot capture or control the user's
  interactive applications, so this launcher deliberately starts a normal
  per-user process. It never stores a Windows password and never enables
  automatic logon.

  Manual runs start a one-click browser pairing: the agent opens an admin
  approval link, archives any previous config and, once approved, replaces the
  host identity on the server. No enrollment token is typed. The -Autostart
  path reuses the existing config and never re-pairs.

  OS-level launch isolation is not complete in this beta. The launcher
  requires an explicit acknowledgement and starts the agent with
  --isolation off. Use this only on a dedicated, trusted evaluation machine.

.PARAMETER Autostart
  Used by the Startup shortcut. Exits quietly when the agent is not enrolled.

.PARAMETER Stop
  Stops the running per-user agent process tree.

.PARAMETER Status
  Shows enrollment, process and recent-log status.
#>
[CmdletBinding()]
param(
  [string]$ServerUrl = '',
  [string]$Name = '',
  [string]$ConfigPath = '',
  [switch]$AllowHttp,
  [switch]$IsolationOff,
  [switch]$NoPrompt,
  [switch]$NoAutostart,
  [switch]$Autostart,
  [switch]$Stop,
  [switch]$Status
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$InstallDir = Split-Path -Parent $PSScriptRoot
$Node = Join-Path $InstallDir 'runtime\node\node.exe'
$AgentDir = Join-Path $InstallDir 'host-agent'
$AgentEntry = Join-Path $AgentDir 'dist\index.js'
$LocalRoot = Join-Path $env:LOCALAPPDATA 'NetPlus'
$AgentStateDir = Join-Path $LocalRoot 'agent'
$LogDir = Join-Path $LocalRoot 'logs'
$PidPath = Join-Path $AgentStateDir 'agent.pid'
$IsolationAckPath = Join-Path $AgentStateDir 'isolation-off-ack.txt'
$ManifestPath = Join-Path $InstallDir 'install-manifest.json'
if ([string]::IsNullOrWhiteSpace($ConfigPath)) { $ConfigPath = Join-Path $AgentStateDir 'agent.json' }
$ConfigPath = [System.IO.Path]::GetFullPath($ConfigPath)

New-Item -ItemType Directory -Path $AgentStateDir, $LogDir -Force | Out-Null

function Get-AgentProcess {
  if (-not (Test-Path -LiteralPath $PidPath -PathType Leaf)) { return $null }
  $raw = (Get-Content -LiteralPath $PidPath -Raw).Trim()
  $agentPid = 0
  if (-not [int]::TryParse($raw, [ref]$agentPid)) { return $null }
  return Get-Process -Id $agentPid -ErrorAction SilentlyContinue
}

function Write-AgentLog {
  param([string]$Message)
  $line = ('[{0}] {1}' -f (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'), $Message)
  Add-Content -LiteralPath (Join-Path $LogDir 'agent-launcher.log') -Value $line -Encoding UTF8
}

function Quote-ProcessArgument {
  param([string]$Value)
  if ($Value -match '[\s"]') {
    return '"' + ($Value.Replace('"', '\"')) + '"'
  }
  return $Value
}

function Show-Status {
  Write-Host ''
  Write-Host 'NetPlus Host Agent status' -ForegroundColor Cyan
  if (Test-Path -LiteralPath $ConfigPath -PathType Leaf) {
    try {
      $cfg = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
      Write-Host ("  Config:  {0}" -f $ConfigPath)
      Write-Host ("  Server:  {0}" -f $cfg.server)
      Write-Host ("  Host ID: {0}" -f $cfg.hostId)
      Write-Host ("  Name:    {0}" -f $cfg.name)
    } catch {
      Write-Host '  Config exists but could not be read.' -ForegroundColor Yellow
    }
  } else {
    Write-Host '  Not enrolled (no agent.json for this Windows user).' -ForegroundColor Yellow
  }
  $proc = Get-AgentProcess
  if ($null -ne $proc) {
    Write-Host ("  Process: running (PID {0})" -f $proc.Id) -ForegroundColor Green
  } else {
    Write-Host '  Process: not running' -ForegroundColor Yellow
  }
  $latest = Get-ChildItem -LiteralPath $LogDir -Filter 'agent-*.out.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($latest) {
    Write-Host ("  Log:     {0}" -f $latest.FullName)
    Write-Host '  Last lines:'
    Get-Content -LiteralPath $latest.FullName -Tail 12 | ForEach-Object { Write-Host ('    ' + [string]$_) }
  }
  Write-Host ''
}

if ($Stop) {
  $proc = Get-AgentProcess
  if ($null -eq $proc) {
    Write-Host 'NetPlus Host Agent is not running.' -ForegroundColor Yellow
  } else {
    Write-Host ("Stopping NetPlus Host Agent and its process tree (PID {0})..." -f $proc.Id)
    & taskkill.exe /PID $proc.Id /T /F 2>&1 | ForEach-Object { Write-Host $_ }
    Write-AgentLog ("Stopped process tree PID " + $proc.Id)
  }
  Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue
  exit 0
}

if ($Status) {
  Show-Status
  exit 0
}

if (-not (Test-Path -LiteralPath $Node -PathType Leaf)) { throw "Node runtime not found: $Node" }
if (-not (Test-Path -LiteralPath $AgentEntry -PathType Leaf)) { throw "Host agent entry point not found: $AgentEntry" }

$proc = Get-AgentProcess
if ($null -ne $proc) {
  if ($Autostart) {
    Write-Host ("NetPlus Host Agent is already running (PID {0})." -f $proc.Id) -ForegroundColor Green
    exit 0
  }
  Write-Host ("Replacing the running NetPlus Host Agent (PID {0})..." -f $proc.Id)
  & taskkill.exe /PID $proc.Id /T /F 2>&1 | ForEach-Object { Write-Host $_ }
  Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue
  Write-AgentLog 'Stopped the running per-user agent before re-pairing.'
}

# Pairing replaces the previous host connection, so a stale Windows service
# must not keep presenting the old identity. This needs elevation; without it
# the service fails its handshake and the per-user agent still works.
if (-not $Autostart) {
  $svc = Get-Service -Name 'NetPlusHostAgent' -ErrorAction SilentlyContinue
  if ($svc -and $svc.Status -ne 'Stopped') {
    try {
      Stop-Service -Name 'NetPlusHostAgent' -Force
      Set-Service -Name 'NetPlusHostAgent' -StartupType Manual
      Write-AgentLog 'Stopped the NetPlusHostAgent service before per-user pairing.'
    } catch {
      Write-Host 'Could not stop the NetPlusHostAgent service (run as Administrator to replace it).' -ForegroundColor Yellow
    }
  }
}

$configExists = Test-Path -LiteralPath $ConfigPath -PathType Leaf
if ($Autostart -and -not $configExists) {
  Write-AgentLog 'Autostart skipped: the agent is not enrolled for this Windows user.'
  exit 0
}

$manifestOrigin = ''
# Resolve the default server from the installed manifest when available.
if (Test-Path -LiteralPath $ManifestPath -PathType Leaf) {
  try {
    $manifest = Get-Content -LiteralPath $ManifestPath -Raw | ConvertFrom-Json
    if ($manifest.publicOrigin) {
      $manifestOrigin = ([string]$manifest.publicOrigin).TrimEnd('/')
      if ([string]::IsNullOrWhiteSpace($ServerUrl)) { $ServerUrl = $manifestOrigin }
    }
  } catch { }
}
if ([string]::IsNullOrWhiteSpace($ServerUrl)) { $ServerUrl = 'http://127.0.0.1:8080' }

$serverUri = $null
try { $serverUri = [Uri]$ServerUrl } catch { throw "Invalid server URL: $ServerUrl" }
# LAN HTTP is an explicit installer mode. Autostart must not fail silently for it;
# log the downgrade and keep the same one-time enrollment/isolation consent.
if ($serverUri.Scheme -eq 'http') {
  $AllowHttp = $true
  Write-AgentLog 'Plain HTTP is allowed for the explicit LAN HTTP mode.'
}
if ($serverUri.Scheme -eq 'http' -and -not $AllowHttp) {
  $localNames = @('localhost', '127.0.0.1', '::1')
  if ($localNames -notcontains $serverUri.Host) {
    throw 'Plain HTTP to a non-local server requires -AllowHttp and should not be used.'
  }
}

# The beta agent runs without OS launch isolation. Require an explicit
# acknowledgement for every manual start; autostart is allowed only after that
# acknowledgement has been recorded for this Windows user.
if (-not $IsolationOff -and -not $Autostart -and -not (Test-Path -LiteralPath $IsolationAckPath -PathType Leaf)) {
  Write-Host ''
  Write-Host 'BETA SECURITY NOTICE' -ForegroundColor Yellow
  Write-Host 'OS-level launch isolation is not complete. This agent will run with --isolation off.' -ForegroundColor Yellow
  Write-Host 'Use it only on a dedicated, trusted internal evaluation machine.' -ForegroundColor Yellow
  $ack = Read-Host 'Type YES to acknowledge and continue'
  if ($ack -ne 'YES') { Write-Host 'Cancelled.' -ForegroundColor Yellow; exit 1 }
  $IsolationOff = $true
}
if ($Autostart -and -not (Test-Path -LiteralPath $IsolationAckPath -PathType Leaf)) {
  Write-AgentLog 'Autostart skipped: no interactive isolation acknowledgement exists.'
  exit 0
}

# The Caddy internal CA is generated by the server on first start. Node does
# not use the Windows store, so point it at the PEM when it exists.
$caddyRoot = Join-Path $env:ProgramData 'NetPlus\caddy-data\pki\authorities\local\root.crt'
if ($serverUri.Scheme -eq 'https' -and (Test-Path -LiteralPath $caddyRoot -PathType Leaf)) {
  $env:NODE_EXTRA_CA_CERTS = $caddyRoot
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$stdout = Join-Path $LogDir ('agent-' + $stamp + '.out.log')
$stderr = Join-Path $LogDir ('agent-' + $stamp + '.err.log')
# Manual launch always pairs and replaces the previous host identity.
$pairing = -not $Autostart
if ($pairing -and (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
  Move-Item -LiteralPath $ConfigPath -Destination ($ConfigPath + '.pre-pair-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) -Force
}
$arguments = @('dist/index.js', '--config', $ConfigPath, '--isolation', 'off')
if ($pairing) {
  $arguments += @('--pair', '--server', $ServerUrl)
  if ($Name) { $arguments += @('--name', $Name) }
}
if ($AllowHttp -or $serverUri.Scheme -eq 'http') { $arguments += '--allow-http' }

Write-AgentLog ("Starting agent against " + $ServerUrl + " (config " + $ConfigPath + ")")
$argumentLine = (($arguments | ForEach-Object { Quote-ProcessArgument ([string]$_) }) -join ' ')
$started = Start-Process -FilePath $Node -ArgumentList $argumentLine -WorkingDirectory $AgentDir -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
[System.IO.File]::WriteAllText($PidPath, [string]$started.Id, $Utf8NoBom)

if ($pairing) {
  Write-Host ''
  Write-Host 'One-click enrollment: approve this host in the browser window that opens.' -ForegroundColor Cyan
  Start-Sleep -Seconds 3
  $urlFile = "$ConfigPath.pairing-url"
  if (Test-Path -LiteralPath $urlFile -PathType Leaf) {
    Write-Host ('Approval link: ' + (Get-Content -LiteralPath $urlFile -Raw).Trim()) -ForegroundColor Green
  }
  $deadline = (Get-Date).AddMinutes(10)
  while ((Get-Date) -lt $deadline -and -not (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
    Start-Sleep -Seconds 2
    if ($started.HasExited) { break }
  }
  if (-not (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
    Write-Host 'Enrollment did not complete.' -ForegroundColor Red
    if (Test-Path -LiteralPath $stdout) { Get-Content -LiteralPath $stdout -Tail 25 | ForEach-Object { Write-Host $_ } }
    if (Test-Path -LiteralPath $stderr) { Get-Content -LiteralPath $stderr -Tail 25 | ForEach-Object { Write-Host $_ } }
    if (-not $started.HasExited) { & taskkill.exe /PID $started.Id /T /F 2>&1 | Out-Null }
    Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue
    Write-AgentLog 'Enrollment failed; see the agent log.'
    exit 1
  }
}

Start-Sleep -Seconds 2
$running = Get-Process -Id $started.Id -ErrorAction SilentlyContinue
if ($null -eq $running) {
  Write-Host 'The agent process exited immediately.' -ForegroundColor Red
  if (Test-Path -LiteralPath $stderr) { Get-Content -LiteralPath $stderr -Tail 25 | ForEach-Object { Write-Host $_ } }
  Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue
  exit 1
}
[System.IO.File]::WriteAllText($IsolationAckPath, ('isolation-off acknowledged at ' + [DateTime]::UtcNow.ToString('o') + [Environment]::NewLine), $Utf8NoBom)

if (-not $NoAutostart -and -not $Autostart) {
  $choice = Read-Host 'Start the NetPlus Host Agent automatically when you sign in? [Y/n]'
  if ($choice -eq '' -or $choice -match '^(?i)y') {
    try {
      $startup = [Environment]::GetFolderPath('Startup')
      $shell = New-Object -ComObject WScript.Shell
      $link = $shell.CreateShortcut((Join-Path $startup 'NetPlus Host Agent.lnk'))
      $link.TargetPath = (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe')
      $link.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $PSScriptRoot 'start-host-agent.ps1') + '" -Autostart -AllowHttp'
      $link.WorkingDirectory = $InstallDir
      $link.Description = 'NetPlus Host Agent (interactive session)'
      $link.Save()
      Write-Host 'Startup shortcut created.' -ForegroundColor Green
    } catch {
      Write-Host ('Could not create the startup shortcut: ' + $_.Exception.Message) -ForegroundColor Yellow
    }
  }
}

Write-Host ''
Write-Host 'NetPlus Host Agent started in this Windows session.' -ForegroundColor Green
Show-Status
if (-not $Autostart -and -not $NoPrompt) { Read-Host 'Press Enter to close' | Out-Null }
