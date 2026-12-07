#requires -Version 5.1
<#
.SYNOPSIS
  Read-only NetPlus security posture audit (Defender + Windows Firewall).

.DESCRIPTION
  Emits JSON only. It never changes Defender, Firewall, services or policy.
  Useful for Phase 6 evidence and for pre/post-install comparisons.
#>
param([string]$OutFile = '')

$ErrorActionPreference = 'SilentlyContinue'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
$defender = $null
$preferences = $null
try {
  $defender = Get-MpComputerStatus | Select-Object AMServiceEnabled, AntivirusEnabled, AntispywareEnabled, RealTimeProtectionEnabled, BehaviorMonitorEnabled, IoavProtectionEnabled, OnAccessProtectionEnabled, IsTamperProtected, AntivirusSignatureVersion, AntivirusSignatureAge, NISEnabled
} catch { }
try {
  $preferences = Get-MpPreference | Select-Object DisableRealtimeMonitoring, EnableControlledFolderAccess, EnableNetworkProtection, AttackSurfaceReductionRules_Ids, AttackSurfaceReductionRules_Actions, ExclusionPath
} catch { }
$profiles = @(Get-NetFirewallProfile | Select-Object Name, Enabled, DefaultInboundAction, DefaultOutboundAction, LogBlocked, LogAllowed)
$rules = @(Get-NetFirewallRule -DisplayName 'NetPlus*' | ForEach-Object {
  $port = $_ | Get-NetFirewallPortFilter
  [ordered]@{
    name = [string]$_.DisplayName
    direction = [string]$_.Direction
    action = [string]$_.Action
    enabled = [bool]$_.Enabled
    profile = [string]$_.Profile
    protocol = [string]$port.Protocol
    localPort = [string]$port.LocalPort
  }
})
$result = [ordered]@{
  capturedAt = (Get-Date).ToUniversalTime().ToString('o')
  host = $env:COMPUTERNAME
  os = [string](Get-CimInstance Win32_OperatingSystem).Caption
  build = [string](Get-CimInstance Win32_OperatingSystem).BuildNumber
  elevated = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  user = $identity.Name
  defenderServices = @(Get-Service WinDefend, mpssvc, Sense, MsSense, SecurityHealthService | Select-Object Name, Status, StartType)
  defender = $defender
  defenderPreferences = $preferences
  firewallProfiles = $profiles
  netplusFirewallRules = $rules
  defenderOperationalLog = @(Get-WinEvent -ListLog 'Microsoft-Windows-Windows Defender/Operational' | Select-Object LogName, IsEnabled, RecordCount)
  note = 'Read-only. This is not an EDR integration or a ransomware guarantee.'
}
$json = $result | ConvertTo-Json -Depth 8
if ($OutFile) { Set-Content -LiteralPath $OutFile -Value $json -Encoding UTF8 } else { $json }
