#requires -Version 5.1
<#
.SYNOPSIS
  Plan/apply/rollback the NetPlus network configuration file.

.DESCRIPTION
  This is an installer/lab tool, not a runtime API. It edits only the managed
  keys (NETPLUS_BIND_MODE, HOST, PORT, NETPLUS_TLS_PORT, PUBLIC_ORIGIN,
  NETPLUS_FIREWALL_OPT_IN), preserves every other line and never reads or
  writes a secret. It never disables Windows Firewall or Defender and never
  creates a firewall rule; use netplus-firewall-policy.ps1 separately after
  reviewing the plan.

  Plan is read-only and safe for a normal user. Apply and Rollback require an
  elevated PowerShell and the explicit -Execute switch. The previous file is
  backed up to <ConfigPath>.bak, the new file is written atomically and is
  re-read/verified before success is reported. -TlsPort 0 clears TLS, -1 keeps.

.EXAMPLE
  .\configure-network.ps1 -Action Plan

.EXAMPLE
  .\configure-network.ps1 -Action Apply -BindMode lan -HttpPort 8443 `
    -PublicOrigin https://remote.example.com -FirewallOptIn -Execute

.EXAMPLE
  .\configure-network.ps1 -Action Rollback -Execute
#>
param(
  [ValidateSet('Plan', 'Apply', 'Rollback')]
  [string]$Action = 'Plan',
  [ValidateSet('loopback', 'lan')]
  [string]$BindMode,
  [int]$HttpPort = 0,
  [int]$TlsPort = -1,
  [string]$PublicOrigin = '',
  [switch]$FirewallOptIn,
  [string]$ConfigPath = (Join-Path $env:ProgramData 'NetPlus\network.env'),
  [switch]$Execute
)

$ErrorActionPreference = 'Stop'
$backupPath = "$ConfigPath.bak"

function Test-Elevated {
  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-ConfigMap {
  param([string]$Path)
  $map = @{}
  if (Test-Path -LiteralPath $Path) {
    foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
      if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$') {
        $map[$Matches[1]] = $Matches[2].Trim()
      }
    }
  }
  return $map
}

function Set-ManagedValue {
  param([string[]]$Lines, [string]$Key, [string]$Value)
  $found = $false
  $output = New-Object System.Collections.Generic.List[string]
  foreach ($line in $Lines) {
    if ($line -match ('^\s*' + [regex]::Escape($Key) + '\s*=')) {
      $output.Add("$Key=$Value")
      $found = $true
    } else {
      $output.Add($line)
    }
  }
  if (-not $found) { $output.Add("$Key=$Value") }
  return ,$output.ToArray()
}

function Test-LoopbackHost {
  param([string]$HostName)
  $name = $HostName.ToLowerInvariant().Trim('[', ']')
  if ($name -eq 'localhost' -or $name.EndsWith('.localhost')) { return $true }
  if ($name -eq '::1') { return $true }
  return $name -match '^127(\.\d{1,3}){3}$'
}

function Resolve-PublicOrigin {
  param([string]$Value, [string]$Mode)
  $uri = $null
  if (-not [System.Uri]::TryCreate($Value, [System.UriKind]::Absolute, [ref]$uri)) {
    throw 'PublicOrigin is not an absolute URI'
  }
  if ($uri.Scheme -ne 'http' -and $uri.Scheme -ne 'https') {
    throw 'PublicOrigin must be http or https'
  }
  if ($uri.UserInfo -ne '') {
    throw 'PublicOrigin must not contain credentials'
  }
  if ($uri.AbsolutePath -ne '/' -or $uri.Query -ne '' -or $uri.Fragment -ne '') {
    throw 'PublicOrigin must be an origin only, without a path, query or fragment'
  }
  $isLoopback = Test-LoopbackHost $uri.Host
  if ($Mode -eq 'loopback' -and -not $isLoopback) {
    throw 'loopback mode requires a localhost or 127.0.0.1 PublicOrigin'
  }
  if ($Mode -eq 'lan' -and ($isLoopback -or $uri.Host -eq '0.0.0.0' -or $uri.Host -eq '::')) {
    throw 'lan mode requires a real hostname or address, not localhost or a wildcard'
  }
  return $uri.GetLeftPart([System.UriPartial]::Authority)
}

function Write-Atomically {
  param([string]$Path, [string]$Content)
  $directory = Split-Path -Parent $Path
  if (-not (Test-Path -LiteralPath $directory)) {
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
  }
  $temp = Join-Path $directory ([System.IO.Path]::GetRandomFileName())
  $encoding = New-Object System.Text.UTF8Encoding($false)
  try {
    [System.IO.File]::WriteAllText($temp, $Content, $encoding)
    Move-Item -LiteralPath $temp -Destination $Path -Force
  } finally {
    if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
  }
}

function Restrict-ConfigAcl {
  param([string]$Path)
  # SIDs work on localized Windows. This removes inherited users and grants
  # Administrators plus SYSTEM; it never weakens the machine firewall.
  $result = & icacls.exe $Path /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' 2>&1
  if ($LASTEXITCODE -ne 0) {
    return "warning: icacls failed ($LASTEXITCODE): $result"
  }
  return $null
}

$current = Get-ConfigMap $ConfigPath
$currentBind = if ($current.ContainsKey('NETPLUS_BIND_MODE')) { $current['NETPLUS_BIND_MODE'] } elseif ($current.ContainsKey('HOST')) { if (Test-LoopbackHost $current['HOST']) { 'loopback' } else { 'lan' } } else { 'loopback' }
$currentHttp = if ($current.ContainsKey('PORT')) { [int]$current['PORT'] } else { 8080 }
$currentTls = if ($current.ContainsKey('NETPLUS_TLS_PORT') -and $current['NETPLUS_TLS_PORT'] -ne '') { [int]$current['NETPLUS_TLS_PORT'] } else { $null }
$currentOrigin = if ($current.ContainsKey('PUBLIC_ORIGIN')) { $current['PUBLIC_ORIGIN'] } else { "http://localhost:$currentHttp" }
$currentOptIn = $current.ContainsKey('NETPLUS_FIREWALL_OPT_IN') -and $current['NETPLUS_FIREWALL_OPT_IN'] -eq 'true'

$summary = [ordered]@{
  action = $Action
  configPath = $ConfigPath
  exists = (Test-Path -LiteralPath $ConfigPath)
  elevated = (Test-Elevated)
  execute = [bool]$Execute
  current = [ordered]@{
    bindMode = $currentBind
    httpPort = $currentHttp
    tlsPort = $currentTls
    publicOrigin = $currentOrigin
    firewallOptIn = $currentOptIn
  }
}

if ($Action -eq 'Plan') {
  $summary.note = 'Read-only plan. Apply/Rollback require an elevated PowerShell and -Execute. No firewall or Defender change is made.'
  $summary | ConvertTo-Json -Depth 6
  exit 0
}

if (-not (Test-Elevated)) {
  throw 'Apply/Rollback requires an elevated PowerShell; no change was made'
}
if (-not $Execute) {
  throw 'Refusing to change the network configuration without -Execute'
}

if ($Action -eq 'Rollback') {
  if (-not (Test-Path -LiteralPath $backupPath)) {
    throw "No backup exists at $backupPath; nothing was rolled back"
  }
  $backupHash = (Get-FileHash -LiteralPath $backupPath -Algorithm SHA256).Hash
  Write-Atomically -Path $ConfigPath -Content ([System.IO.File]::ReadAllText($backupPath))
  $restoredHash = (Get-FileHash -LiteralPath $ConfigPath -Algorithm SHA256).Hash
  if ($backupHash -ne $restoredHash) { throw 'Rollback verification failed' }
  $summary.restoredFrom = $backupPath
  $summary.configPath = $ConfigPath
  $summary | ConvertTo-Json -Depth 6
  exit 0
}

# Apply: merge the requested values over the current file.
$mode = if ($PSBoundParameters.ContainsKey('BindMode')) { $BindMode } else { $currentBind }
if ($mode -ne 'loopback' -and $mode -ne 'lan') { throw 'BindMode must be loopback or lan' }
$http = if ($HttpPort -ne 0) { $HttpPort } else { $currentHttp }
if ($http -lt 1 -or $http -gt 65535) { throw 'HttpPort must be between 1 and 65535' }
if ($TlsPort -lt -1 -or $TlsPort -gt 65535) { throw 'TlsPort must be -1 (keep), 0 (disable) or 1-65535' }
$tls = if ($TlsPort -eq -1) { $currentTls } elseif ($TlsPort -eq 0) { $null } else { $TlsPort }
if ($null -ne $tls -and $tls -eq $http) { throw 'HTTP and TLS ports must differ' }
$originInput = if ($PublicOrigin -ne '') { $PublicOrigin } else { $currentOrigin }
$origin = Resolve-PublicOrigin -Value $originInput -Mode $mode
$optIn = if ($PSBoundParameters.ContainsKey('FirewallOptIn')) { [bool]$FirewallOptIn } else { $currentOptIn }

$lines = @()
if (Test-Path -LiteralPath $ConfigPath) { $lines = [System.IO.File]::ReadAllLines($ConfigPath) }
$lines = Set-ManagedValue -Lines $lines -Key 'NETPLUS_BIND_MODE' -Value $mode
$lines = Set-ManagedValue -Lines $lines -Key 'HOST' -Value $(if ($mode -eq 'loopback') { '127.0.0.1' } else { '0.0.0.0' })
$lines = Set-ManagedValue -Lines $lines -Key 'PORT' -Value "$http"
$lines = Set-ManagedValue -Lines $lines -Key 'NETPLUS_TLS_PORT' -Value $(if ($null -eq $tls) { '' } else { "$tls" })
$lines = Set-ManagedValue -Lines $lines -Key 'PUBLIC_ORIGIN' -Value $origin
$lines = Set-ManagedValue -Lines $lines -Key 'NETPLUS_FIREWALL_OPT_IN' -Value $(if ($optIn) { 'true' } else { 'false' })
$content = ([string]::Join("`r`n", $lines)) + "`r`n"

$previous = $null
if (Test-Path -LiteralPath $ConfigPath) {
  $previous = [System.IO.File]::ReadAllText($ConfigPath)
  Copy-Item -LiteralPath $ConfigPath -Destination $backupPath -Force
}
try {
  Write-Atomically -Path $ConfigPath -Content $content
  $verify = Get-ConfigMap $ConfigPath
  if ($verify['NETPLUS_BIND_MODE'] -ne $mode -or $verify['PORT'] -ne "$http" -or $verify['PUBLIC_ORIGIN'] -ne $origin) {
    throw 'Written configuration did not verify'
  }
  $aclWarning = Restrict-ConfigAcl $ConfigPath
} catch {
  if ($null -ne $previous) {
    Write-Atomically -Path $ConfigPath -Content $previous
  } else {
    Remove-Item -LiteralPath $ConfigPath -Force -ErrorAction SilentlyContinue
  }
  throw
}

$summary.applied = [ordered]@{
  bindMode = $mode
  httpPort = $http
  tlsPort = $tls
  publicOrigin = $origin
  firewallOptIn = $optIn
}
$summary.backupPath = if ($null -ne $previous) { $backupPath } else { $null }
$summary.restartRequired = $true
$summary.note = 'Configuration file written. Restart the NetPlus service to apply it. Firewall/Defender were not changed; run netplus-firewall-policy.ps1 -Action Apply -Execute separately.'
if ($aclWarning) { $summary.aclWarning = $aclWarning }
$summary | ConvertTo-Json -Depth 6
