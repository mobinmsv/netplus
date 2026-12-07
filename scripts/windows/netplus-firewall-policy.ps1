#requires -Version 5.1
<#
.SYNOPSIS
  Plan/apply/rollback the single managed NetPlus inbound firewall rule.

.DESCRIPTION
  This is an installer/lab tool, not a runtime API. It never disables Windows
  Firewall and never opens a port implicitly. Apply/Rollback require an elevated
  PowerShell and the explicit -Execute switch. The rule is scoped to Domain and
  Private profiles and to LocalSubnet by default. It edits only the local
  PersistentStore; it never edits a Group Policy rule.

  Plan mode is read-only and safe for a normal user.
#>
param(
  [ValidateSet('Plan', 'Apply', 'Rollback')]
  [string]$Action = 'Plan',
  [int]$Port = 18020,
  [string]$RemoteAddress = 'LocalSubnet',
  [switch]$Execute
)

$ErrorActionPreference = 'Stop'
if ($Port -lt 1 -or $Port -gt 65535) { throw 'Port must be between 1 and 65535' }
if ($RemoteAddress -in @('Any', '*', '0.0.0.0/0', '::/0')) {
  throw 'RemoteAddress must not be Any or the whole internet'
}
if ($RemoteAddress -ne 'LocalSubnet') {
  if ($RemoteAddress -notmatch '^([0-9]{1,3}\.){3}[0-9]{1,3}(/[0-9]{1,2})?$') {
    throw 'RemoteAddress must be LocalSubnet or an IPv4 address/CIDR'
  }
  $octets = $RemoteAddress.Split('/')[0].Split('.')
  if (($octets | Where-Object { [int]$_ -gt 255 }).Count -gt 0) { throw 'RemoteAddress has an invalid IPv4 octet' }
  if ($RemoteAddress.Contains('/')) {
    $prefix = [int]$RemoteAddress.Split('/')[1]
    if ($prefix -lt 8 -or $prefix -gt 32) { throw 'RemoteAddress prefix must be between /8 and /32' }
  }
}

$ruleName = "NetPlus Managed (TCP $Port)"
$profiles = @('Domain', 'Private')
$existing = @(Get-NetFirewallRule -PolicyStore PersistentStore -DisplayName $ruleName -ErrorAction SilentlyContinue)
if ($existing.Count -gt 1) { throw "Refusing to touch $($existing.Count) rules named '$ruleName'" }
$plan = [ordered]@{
  action = $Action
  policyStore = 'PersistentStore'
  ruleName = $ruleName
  port = $Port
  remoteAddress = $RemoteAddress
  profiles = $profiles
  existing = @($existing | Select-Object DisplayName, Enabled, Direction, Action, Profile)
}

if ($Action -eq 'Plan') {
  $plan.execute = $false
  $plan.note = 'Read-only plan. Use -Action Apply -Execute from an elevated shell to create/update the rule.'
  $plan | ConvertTo-Json -Depth 5
  exit 0
}

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Apply/Rollback requires an elevated PowerShell; no change was made'
}
if (-not $Execute) {
  throw 'Refusing to change the firewall without -Execute'
}

if ($Action -eq 'Rollback') {
  if ($existing.Count -gt 0) {
    Remove-NetFirewallRule -PolicyStore PersistentStore -DisplayName $ruleName
  }
  $plan.removed = $existing.Count
  $plan | ConvertTo-Json -Depth 5
  exit 0
}

if ($existing.Count -gt 0) {
  Set-NetFirewallRule -PolicyStore PersistentStore -DisplayName $ruleName `
    -Enabled True -Profile $profiles -Action Allow -Direction Inbound `
    -Protocol TCP -LocalPort $Port -RemoteAddress $RemoteAddress -EdgeTraversalPolicy Block
} else {
  New-NetFirewallRule -PolicyStore PersistentStore -DisplayName $ruleName `
    -Description 'NetPlus managed inbound rule (installer/lab)' `
    -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port `
    -Profile $profiles -RemoteAddress $RemoteAddress -EdgeTraversalPolicy Block | Out-Null
}
$plan.createdOrUpdated = $true
$plan | ConvertTo-Json -Depth 5
