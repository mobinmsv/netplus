#requires -Version 5.1
<#
.SYNOPSIS
Read-only preflight for the NetPlus Windows Hyper-V lab.

.DESCRIPTION
Checks Hyper-V feature/service/access, the current token, RAM, disk, existing
VMs/switches, Windows media, Windows Sandbox state and control-plane
reachability. It does not create, start, stop or delete anything, and it does
not enable features, install software or change firewall rules.

Exit codes:
  0  READY (no blocking checks)
  2  BLOCKED (at least one blocking prerequisite)
  1  Unexpected script/query failure

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1 `
  -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso `
  -IsoSha256 <official-or-recorded-sha256> -HashMedia
#>
[CmdletBinding()]
param(
  [string]$LabRoot = 'D:\NetPlusLab',
  [string]$IsoPath = '',
  [string]$IsoSha256 = '',
  [string]$SwitchName = 'Default Switch',
  [int]$MinimumFreeDiskGB = 58,
  [double]$MinimumFreeMemoryGB = 2.5,
  [switch]$RequireElevation,
  [switch]$OfflineImagePrep,
  [switch]$HashMedia,
  [switch]$Json,
  # Accepted for symmetry with the mutating scripts. Preflight is read-only,
  # so -Confirm is not required and does not change behavior.
  [switch]$Confirm
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptDir '_common.ps1')

try {
  if ($OfflineImagePrep) {
    # Preparing an existing dynamic VHDX needs far less headroom than creating
    # a new 50 GB VM, but it still needs an elevated token.
    if ($MinimumFreeDiskGB -eq 58) { $MinimumFreeDiskGB = 20 }
    $RequireElevation = $true
  }
  $report = Get-LabPrereqReport `
    -LabRoot $LabRoot `
    -IsoPath $IsoPath `
    -IsoSha256 $IsoSha256 `
    -SwitchName $SwitchName `
    -MinimumFreeDiskGB $MinimumFreeDiskGB `
    -MinimumFreeMemoryGB $MinimumFreeMemoryGB `
    -RequireWindowsIso `
    -RequireElevation:$RequireElevation `
    -HashMedia:$HashMedia

  if ($Json) {
    Write-Output (Write-LabReport -Report $report -Json)
  } else {
    Write-LabReport -Report $report
  }

  if ($report.Ready) { exit 0 }
  exit 2
} catch {
  Write-Error ("Preflight failed unexpectedly: {0}" -f $_.Exception.Message)
  exit 1
}
