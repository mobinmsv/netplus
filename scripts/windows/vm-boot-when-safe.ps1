<#
.SYNOPSIS
  Boot the NetPlus lab VM only when the host has enough free RAM, then wait for
  the guest heartbeat. This prevents a 2.5 GB guest from freezing a 8 GB host.

.DESCRIPTION
  Polls free physical memory. When it is at or above -ThresholdGB and the VM is
  Off, it starts the VM and waits for the Hyper-V heartbeat integration service.
  It never stops the VM automatically: an unexpected stop during first logon can
  corrupt the RDS setup step. The VM is configured with
  AutomaticStopAction=ShutDown, so a host shutdown is safe.

  Run elevated only if the current account is not a Hyper-V Administrator.
#>
param(
  [string]$VMName = "NP-LAB-BASE",
  [double]$ThresholdGB = 3.0,
  [int]$TimeoutHours = 12,
  [string]$LogPath = "D:\NetPlusLab\logs\vm-boot.log"
)

$ErrorActionPreference = "Stop"
$dir = Split-Path -Parent $LogPath
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }

function Write-Log([string]$message) {
  $line = "{0} {1}" -f (Get-Date).ToString("s"), $message
  Add-Content -Path $LogPath -Value $line
  Write-Output $line
}

function Get-FreeGB {
  $os = Get-CimInstance Win32_OperatingSystem
  return [math]::Round($os.FreePhysicalMemory / 1MB, 2)
}

$deadline = (Get-Date).AddHours($TimeoutHours)
Write-Log "armed: vm=$VMName threshold=${ThresholdGB}GB timeout=${TimeoutHours}h free=$(Get-FreeGB)GB"

while ((Get-Date) -lt $deadline) {
  $vm = Get-VM -Name $VMName
  if ($vm.State -ne "Off") {
    Write-Log "vm state is $($vm.State); nothing to do"
    break
  }
  $free = Get-FreeGB
  if ($free -ge $ThresholdGB) {
    Write-Log "free=${free}GB >= ${ThresholdGB}GB; starting $VMName"
    Start-VM -Name $VMName
    Start-Sleep -Seconds 15
    $deadlineHeartbeat = (Get-Date).AddMinutes(20)
    while ((Get-Date) -lt $deadlineHeartbeat) {
      $state = (Get-VM -Name $VMName).State
      $hb = Get-VMIntegrationService -VMName $VMName -Name "Heartbeat" -ErrorAction SilentlyContinue
      Write-Log "state=$state heartbeat=$($hb.PrimaryStatusDescription) free=$(Get-FreeGB)GB"
      if ($state -eq "Running" -and $hb -and $hb.PrimaryStatusDescription -eq "OK") {
        Write-Log "guest heartbeat OK; first logon may still be installing RDS"
        exit 0
      }
      Start-Sleep -Seconds 30
    }
    Write-Log "timed out waiting for guest heartbeat"
    exit 2
  }
  Start-Sleep -Seconds 60
}

Write-Log "timeout reached without a safe RAM window; VM left Off"
exit 1
