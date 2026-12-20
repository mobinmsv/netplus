#requires -Version 5.1
param(
  [Parameter(Mandatory=$true)][string]$InstallDir,
  [Parameter(Mandatory=$true)][string]$AgentConfig,
  [Parameter(Mandatory=$true)][string]$WinSWExe,
  [string]$NodeExe = "C:\Program Files\nodejs\node.exe",
  [string]$StateDir = "C:\ProgramData\NetPlusHostAgent\supervisor",
  [string]$BridgeFile = "C:\ProgramData\NetPlusHostAgent\supervisor-bridge.json",
  [Parameter(Mandatory=$true)][string]$BridgeOwnerSid
)
$ErrorActionPreference = "Stop"
$p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw "Run elevated (Administrator)." }
$InstallDir = (Resolve-Path $InstallDir).Path
$AgentConfig = (Resolve-Path $AgentConfig).Path
$WinSWExe = (Resolve-Path $WinSWExe).Path
$supervisor = Join-Path $InstallDir "apps\host-agent\dist\supervisor.js"
if (-not (Test-Path $supervisor)) { throw "supervisor.js not found at $supervisor" }
if (-not (Test-Path $NodeExe)) { throw "node.exe not found at $NodeExe" }
New-Item -ItemType Directory -Force $StateDir,"$StateDir\logs" | Out-Null
if ($BridgeOwnerSid -notmatch '^S-1-\d+(-\d+)*$') { throw "BridgeOwnerSid must be a Windows SID (for example S-1-5-21-...)." }
$template = Join-Path $InstallDir "apps\host-agent\service\netplus-session-supervisor.xml"
if (-not (Test-Path $template)) { throw "service template missing: $template" }
$xml = Get-Content $template -Raw
$xml = $xml.Replace("__NODE_EXE__",$NodeExe).Replace("__SUPERVISOR_JS__",$supervisor).
  Replace("__AGENT_CONFIG__",$AgentConfig).Replace("__STATE_DIR__",$StateDir).
  Replace("__LOG_DIR__","$StateDir\logs").Replace("__INSTALL_DIR__",$InstallDir).
  Replace("__BRIDGE_FILE__",$BridgeFile).Replace("__BRIDGE_OWNER_SID__",$BridgeOwnerSid)
$config = Join-Path $StateDir "netplus-session-supervisor.xml"
Set-Content -Path $config -Value $xml -Encoding UTF8
& $WinSWExe install $config
& $WinSWExe status $config
Write-Host "Installed. Start with: & '$WinSWExe' start '$config'"
Write-Host "Verify: scripts\windows\test-session-service.ps1 -WinSWExe '$WinSWExe' -Config '$config'"
