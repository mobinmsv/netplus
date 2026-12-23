#requires -Version 5.1
<#
.SYNOPSIS
  Enroll and configure the NetPlus Host Agent on this Windows machine.

.DESCRIPTION
  The agent's Ed25519 private key is protected with DPAPI for the account that
  runs the service. This script therefore performs the one-time enrollment
  through the WinSW service itself (running as LocalSystem), waits for the
  protected config to appear, then rewrites the service XML without the
  one-time token and restarts the service.

  The token is never written to a log. It exists briefly in the service XML,
  which is ACL-restricted to SYSTEM and Administrators.

  Automation can hand the one-time token over in NETPLUS_ENROLL_TOKEN so it
  never appears in a process command line; interactive runs still prompt.
#>
[CmdletBinding()]
param(
  [string]$ServerUrl = '',
  [string]$Name = '',
  [switch]$AllowHttp,
  [string]$ConfigPath = '',
  [string]$InstallDir = '',
  [switch]$ForceReenroll,
  [switch]$SkipRdpWrapper,
  [switch]$NoPause
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

if ([string]::IsNullOrWhiteSpace($InstallDir)) { $InstallDir = Split-Path -Parent $PSScriptRoot }
$InstallDir = [System.IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
$AppDir = Join-Path $InstallDir 'host-agent'
$Node = Join-Path $InstallDir 'runtime\node\node.exe'
$EnrollHelper = Join-Path $AppDir 'enroll-agent.js'
$AgentEntry = Join-Path $AppDir 'dist\index.js'
$ServiceDir = Join-Path $InstallDir 'service'
$ServiceExe = Join-Path $ServiceDir 'NetPlusHostAgent.exe'
$ServiceXml = Join-Path $ServiceDir 'NetPlusHostAgent.xml'
$DataDir = Join-Path $env:ProgramData 'NetPlusHostAgent'
$AgentConfig = Join-Path $DataDir 'agent.json'
$LogDir = Join-Path $DataDir 'logs'
$ManifestPath = Join-Path $DataDir 'agent-manifest.json'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Host 'Requesting administrator privileges...'
  $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'))
  if ($ServerUrl) { $arguments += @('-ServerUrl', ('"' + $ServerUrl + '"')) }
  if ($Name) { $arguments += @('-Name', ('"' + $Name + '"')) }
  if ($ConfigPath) { $arguments += @('-ConfigPath', ('"' + $ConfigPath + '"')) }
  if ($AllowHttp) { $arguments += '-AllowHttp' }
  if ($SkipRdpWrapper) { $arguments += '-SkipRdpWrapper' }
  Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -Verb RunAs | Out-Null
  exit 0
}

# Create and lock the data tree only after elevation, so a standard user cannot
# create/own it first. The service runs as LocalSystem and stores its DPAPI
# config/private key here; Users must not be able to replace it.
New-Item -ItemType Directory -Path $DataDir, $LogDir -Force | Out-Null
if (((Get-Item -LiteralPath $DataDir).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
  throw "Refusing a reparse-point config directory: $DataDir"
}
& icacls.exe $DataDir /setowner "*S-1-5-32-544" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Could not set the owner of $DataDir" }
& icacls.exe $DataDir /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Could not restrict the ACL of $DataDir" }
& icacls.exe $LogDir /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Could not restrict the ACL of $LogDir" }

$settings = $null
if ($ConfigPath -and (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
  $settings = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
  if (-not $ServerUrl -and $settings.serverUrl) { $ServerUrl = [string]$settings.serverUrl }
  if (-not $Name -and $settings.name) { $Name = [string]$settings.name }
  if ($settings.allowHttp -eq $true) { $AllowHttp = $true }
}

if (-not (Test-Path -LiteralPath $Node -PathType Leaf)) { throw "Node runtime not found at $Node" }
if (-not (Test-Path -LiteralPath $EnrollHelper -PathType Leaf)) { throw "Enrollment helper not found at $EnrollHelper" }
if (-not (Test-Path -LiteralPath $ServiceExe -PathType Leaf)) { throw "WinSW service wrapper not found at $ServiceExe" }

# Enable concurrent Remote Desktop sessions on Windows client editions. On a
# server OS the RDS role governs capacity instead; failures never block agent
# enrollment or keep the host from reporting its real single-session state.
$rdpWrapperScript = Join-Path $PSScriptRoot 'install-rdpwrap.ps1'
if (-not $SkipRdpWrapper -and (Test-Path -LiteralPath $rdpWrapperScript -PathType Leaf)) {
  $productType = (Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\ProductOptions' -Name ProductType -ErrorAction SilentlyContinue).ProductType
  if ($productType -eq 'WinNT') {
    Write-Host 'Enabling multi-session RDP (RDP Wrapper)...'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $rdpWrapperScript
    if ($LASTEXITCODE -ne 0) {
      Write-Host ('RDP Wrapper was not enabled (exit ' + $LASTEXITCODE + '); the host stays single-session.') -ForegroundColor Yellow
    }
  }
}

function Write-Xml {
  param([string]$Token)
  $arguments = 'dist/index.js --config "' + $AgentConfig + '"'
  if ($Token) {
    $arguments = 'dist/index.js --server "' + $ServerUrl + '" --token "' + $Token + '" --name "' + $Name + '" --config "' + $AgentConfig + '"'
    if ($AllowHttp) { $arguments += ' --allow-http' }
  }
  $xml = @"
<?xml version="1.0" encoding="utf-8"?>
<service>
  <id>NetPlusHostAgent</id>
  <name>NetPlus Host Agent</name>
  <description>NetPlus Windows host agent (capture, input, application launch)</description>
  <executable>$( [System.Security.SecurityElement]::Escape($Node) )</executable>
  <arguments>$( [System.Security.SecurityElement]::Escape($arguments) )</arguments>
  <workingdirectory>$( [System.Security.SecurityElement]::Escape($AppDir) )</workingdirectory>
  <logpath>$( [System.Security.SecurityElement]::Escape($LogDir) )</logpath>
  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>8</keepFiles></log>
  <stoptimeout>20sec</stoptimeout>
  <onfailure action="restart" delay="10 sec"/>
  <resetfailure>1 hour</resetfailure>
</service>
"@
  [System.IO.File]::WriteAllText($ServiceXml, $xml, $Utf8NoBom)
  & icacls.exe $ServiceXml /inheritance:r /grant:r "*S-1-5-18:F" "*S-1-5-32-544:F" | Out-Null
}

$service = Get-Service -Name 'NetPlusHostAgent' -ErrorAction SilentlyContinue
if ($null -eq $service) {
  Write-Host 'Installing NetPlusHostAgent service...'
  Write-Xml ''
  & $ServiceExe install 2>&1 | ForEach-Object { Write-Host $_ }
  if ($LASTEXITCODE -ne 0) { throw 'WinSW service install failed' }
  & sc.exe config NetPlusHostAgent start= demand | Out-Null
}

if ($ForceReenroll -and (Test-Path -LiteralPath $AgentConfig -PathType Leaf)) {
  & $ServiceExe stop 2>&1 | Out-Null
  $stamp = Get-Date -Format 'yyyyMMddTHHmmssZ'
  Move-Item -LiteralPath $AgentConfig -Destination "$AgentConfig.bak-$stamp"
  if (Test-Path -LiteralPath "$AgentConfig.jti.json") {
    Move-Item -LiteralPath "$AgentConfig.jti.json" -Destination "$AgentConfig.jti.json.bak-$stamp"
  }
  Write-Host "Previous enrollment moved to $AgentConfig.bak-$stamp"
}

if (Test-Path -LiteralPath $AgentConfig -PathType Leaf) {
  Write-Host "Agent is already enrolled: $AgentConfig"
  Write-Host 'If the server reports unknown_host, re-enroll with a new one-time token:'
  Write-Host '  .\configure-host-agent.ps1 -ForceReenroll'
  Write-Xml ''
  & sc.exe config NetPlusHostAgent start= auto | Out-Null
  & $ServiceExe restart 2>&1 | ForEach-Object { Write-Host $_ }
  Write-Host 'NetPlus Host Agent service restarted.'
  if (-not $NoPause) { Read-Host 'Press Enter to close' | Out-Null }
  exit 0
}

if (-not $ServerUrl) { $ServerUrl = Read-Host 'NetPlus server URL (for example https://netplus.example.com)' }
if (-not $Name) { $Name = Read-Host ('Host display name [' + $env:COMPUTERNAME + ']') ; if (-not $Name) { $Name = $env:COMPUTERNAME } }
# Automation supplies the one-time token through NETPLUS_ENROLL_TOKEN so it
# never appears in a process command line. Interactive runs still prompt.
$token = [string]$env:NETPLUS_ENROLL_TOKEN
if ([string]::IsNullOrWhiteSpace($token)) {
  $secure = Read-Host 'One-time enrollment token (input hidden)' -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $token = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}
if ([string]::IsNullOrWhiteSpace($token)) { throw 'An enrollment token is required' }

Write-Host 'Enrolling through the service account (LocalSystem)...'
Write-Xml $token
try {
  & sc.exe config NetPlusHostAgent start= demand | Out-Null
  & $ServiceExe stop 2>&1 | Out-Null
  & $ServiceExe start 2>&1 | Out-Null

  $deadline = (Get-Date).AddSeconds(75)
  while ((Get-Date) -lt $deadline -and -not (Test-Path -LiteralPath $AgentConfig -PathType Leaf)) {
    Start-Sleep -Seconds 2
  }

  if (-not (Test-Path -LiteralPath $AgentConfig -PathType Leaf)) {
    & $ServiceExe stop 2>&1 | Out-Null
    $tail = Get-ChildItem -LiteralPath $LogDir -Filter '*.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($tail) { Get-Content -LiteralPath $tail.FullName -Tail 25 | ForEach-Object { Write-Host $_ } }
    throw 'Enrollment did not produce an agent config. Check the server URL, token and log above.'
  }

  # Remove the one-time token from the service XML and restart in normal mode.
  Write-Xml ''
  & sc.exe config NetPlusHostAgent start= auto | Out-Null
  & $ServiceExe restart 2>&1 | Out-Null
} finally {
  # Never leave the one-time token in the generated service XML after a failure.
  $serviceXmlText = Get-Content -LiteralPath $ServiceXml -Raw -ErrorAction SilentlyContinue
  if ($serviceXmlText -and $serviceXmlText -match '--token') {
    Write-Xml ''
    & $ServiceExe stop 2>&1 | Out-Null
  }
  $token = $null
}

$agent = Get-Content -LiteralPath $AgentConfig -Raw | ConvertFrom-Json
$manifest = [ordered]@{
  product        = 'NetPlus Host Agent'
  buildOnly      = $true
  unsigned       = $true
  configuredAtUtc = [DateTime]::UtcNow.ToString('o')
  hostId         = [string]$agent.hostId
  name           = [string]$agent.name
  server         = [string]$agent.server
  configPath     = $AgentConfig
  service        = 'NetPlusHostAgent'
}
[System.IO.File]::WriteAllText($ManifestPath, (($manifest | ConvertTo-Json -Depth 5) + [Environment]::NewLine), $Utf8NoBom)
if ($ConfigPath -and (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) { Remove-Item -LiteralPath $ConfigPath -Force -ErrorAction SilentlyContinue }

Write-Host ''
Write-Host ('NetPlus Host Agent enrolled as host ' + $agent.hostId) -ForegroundColor Green
Write-Host 'Service NetPlusHostAgent is set to start automatically.'
if (-not $NoPause) { Read-Host 'Press Enter to close' | Out-Null }
