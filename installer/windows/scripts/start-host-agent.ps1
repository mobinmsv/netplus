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

  First run prompts for a one-time enrollment token created by an
  administrator. The agent stores its Ed25519 key with DPAPI in the current
  user's profile. Later runs reuse that config.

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
  [string]$Token = '',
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

function Get-ComparableOrigin {
  param([string]$Value)
  try {
    $uri = [Uri]$Value
    $hostName = $uri.Host.ToLowerInvariant()
    if ($hostName -eq 'localhost' -or $hostName -eq '::1' -or $hostName -eq '[::1]') { $hostName = '127.0.0.1' }
    return ('{0}://{1}:{2}' -f $uri.Scheme.ToLowerInvariant(), $hostName, $uri.Port)
  } catch {
    return $Value.TrimEnd('/').ToLowerInvariant()
  }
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
  Write-Host ("NetPlus Host Agent is already running (PID {0})." -f $proc.Id) -ForegroundColor Green
  Show-Status
  if (-not $Autostart -and -not $NoPrompt) { Read-Host 'Press Enter to close' | Out-Null }
  exit 0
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

# A config from an older installation may point at a different control plane.
# Reusing it silently leaves the agent reconnecting forever with no host online.
if ($configExists -and $manifestOrigin) {
  $existing = $null
  try { $existing = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json } catch { }
  $existingOrigin = if ($existing -and $existing.server) { ([string]$existing.server).TrimEnd('/') } else { '' }
  if ($existingOrigin -and ((Get-ComparableOrigin $existingOrigin) -ne (Get-ComparableOrigin $manifestOrigin))) {
    if ($Autostart -or $NoPrompt) {
      Write-AgentLog ("Agent config points to " + $existingOrigin + " but installed server is " + $manifestOrigin + "; re-enrollment is required")
      Write-Host 'The saved agent config points to a different NetPlus server. Delete the config or run the Start Menu launcher and re-enroll.' -ForegroundColor Yellow
      exit 2
    }
    Write-Host ''
    Write-Host 'The saved agent config points to a different NetPlus server:' -ForegroundColor Yellow
    Write-Host ('  saved:     ' + $existingOrigin)
    Write-Host ('  installed: ' + $manifestOrigin)
    $answer = Read-Host 'Re-enroll this agent against the installed server? [Y/n]'
    if ($answer -match '^(?i)n') { exit 1 }
    Move-Item -LiteralPath $ConfigPath -Destination ($ConfigPath + '.old-' + (Get-Date -Format 'yyyyMMdd-HHmmss')) -Force
    Remove-Item -LiteralPath $PidPath -Force -ErrorAction SilentlyContinue
    $configExists = $false
    $Token = ''
  }
}

if (-not $configExists -and -not $Token) {
  if ($Autostart -or $NoPrompt) {
    Write-AgentLog 'Agent is not enrolled and no token was supplied; not prompting in non-interactive mode.'
    Write-Host 'NetPlus Host Agent is not enrolled. Run "NetPlus Host Agent (this Windows session)" from the Start Menu and enter a one-time token.' -ForegroundColor Yellow
    exit 2
  }

  Write-Host ''
  Write-Host 'NetPlus Host Agent - first-time enrollment' -ForegroundColor Cyan
  Write-Host 'Create a one-time enrollment token in NetPlus Administration > Hosts.' -ForegroundColor Gray
  Write-Host 'This agent runs in your interactive Windows session. It is not a Windows service.' -ForegroundColor Gray
  Write-Host ''
  Write-Host 'BETA SECURITY NOTICE' -ForegroundColor Yellow
  Write-Host 'OS-level launch isolation is not complete. The agent will run with --isolation off.' -ForegroundColor Yellow
  Write-Host 'Use this only on a dedicated, trusted evaluation machine. Do not expose it to the public internet.' -ForegroundColor Yellow
  $ack = Read-Host 'Type YES to acknowledge and continue'
  if ($ack -ne 'YES') {
    Write-Host 'Cancelled.' -ForegroundColor Yellow
    exit 1
  }
  $IsolationOff = $true

  if ([string]::IsNullOrWhiteSpace($ServerUrl)) { $ServerUrl = Read-Host 'NetPlus server URL' }
  if ([string]::IsNullOrWhiteSpace($Name)) {
    $Name = Read-Host ('Host display name [' + $env:COMPUTERNAME + ']')
    if ([string]::IsNullOrWhiteSpace($Name)) { $Name = $env:COMPUTERNAME }
  }
  $secure = Read-Host 'One-time enrollment token (input hidden)' -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $Token = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  if ([string]::IsNullOrWhiteSpace($Token)) { throw 'An enrollment token is required.' }
} elseif (-not $configExists -and -not $IsolationOff) {
  # Non-interactive callers must state the beta isolation decision explicitly.
  Write-Host 'Refusing to start an unenrolled beta agent without -IsolationOff.' -ForegroundColor Yellow
  Write-Host 'Pass -IsolationOff only on a dedicated internal evaluation machine.' -ForegroundColor Yellow
  exit 2
}

$serverUri = $null
try { $serverUri = [Uri]$ServerUrl } catch { throw "Invalid server URL: $ServerUrl" }
# LAN HTTP is an explicit installer mode. Autostart must not fail silently for it;
# log the downgrade and keep the same one-time enrollment/isolation consent.
if ($serverUri.Scheme -eq 'http:' -and $Autostart -and -not $AllowHttp) {
  $AllowHttp = $true
  Write-AgentLog 'Autostart is using plain HTTP because the installed server is in LAN HTTP mode.'
}
if ($serverUri.Scheme -eq 'http:' -and -not $AllowHttp) {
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
if ($serverUri.Scheme -eq 'https:' -and (Test-Path -LiteralPath $caddyRoot -PathType Leaf)) {
  $env:NODE_EXTRA_CA_CERTS = $caddyRoot
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$stdout = Join-Path $LogDir ('agent-' + $stamp + '.out.log')
$stderr = Join-Path $LogDir ('agent-' + $stamp + '.err.log')
$arguments = @('dist/index.js', '--config', $ConfigPath, '--isolation', 'off')
if (-not $configExists) {
  $arguments += @('--server', $ServerUrl)
  $arguments += @('--token', $Token)
  if ($Name) { $arguments += @('--name', $Name) }
}
if ($AllowHttp -or $serverUri.Scheme -eq 'http:') { $arguments += '--allow-http' }

Write-AgentLog ("Starting agent against " + $ServerUrl + " (config " + $ConfigPath + ")")
$argumentLine = (($arguments | ForEach-Object { Quote-ProcessArgument ([string]$_) }) -join ' ')
$started = Start-Process -FilePath $Node -ArgumentList $argumentLine -WorkingDirectory $AgentDir -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
[System.IO.File]::WriteAllText($PidPath, [string]$started.Id, $Utf8NoBom)

if (-not $configExists) {
  $deadline = (Get-Date).AddSeconds(75)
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
      $link.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $PSScriptRoot 'start-host-agent.ps1') + '" -Autostart'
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
