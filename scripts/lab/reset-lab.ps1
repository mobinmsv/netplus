#requires -Version 5.1
<#
.SYNOPSIS
Plan or destroy only NetPlus lab VMs/files under a dedicated LabRoot.

.DESCRIPTION
Read-only by default: with no -DeleteVMs/-DeleteFiles/-DeleteMedia it prints
the plan and exits. Destructive actions require -Confirm plus the specific
action switch. Running VMs are skipped unless -Force is also supplied. Only
VMs whose names start with NP-LAB- and whose paths are under LabRoot are
touched. The base VM is kept unless -IncludeBase is passed.

This script never touches non-lab VMs, the host's Windows features, firewall
rules, services or media outside LabRoot.

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\reset-lab.ps1

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\reset-lab.ps1 `
  -Confirm -DeleteVMs -DeleteFiles -IncludeBase -Force
#>
[CmdletBinding()]
param(
  [switch]$Confirm,
  [string]$LabRoot = 'D:\NetPlusLab',
  [string]$VmPrefix = 'NP-LAB-',
  [string]$BaseVmName = 'NP-LAB-BASE',
  [switch]$DeleteVMs,
  [switch]$DeleteFiles,
  [switch]$DeleteMedia,
  [switch]$IncludeBase,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptDir '_common.ps1')

$wantsDestructiveAction = ($DeleteVMs -or $DeleteFiles -or $DeleteMedia)
if ($wantsDestructiveAction -and -not $Confirm) {
  Write-Host 'REFUSED: reset-lab.ps1 was asked to delete lab resources without -Confirm.' -ForegroundColor Red
  Write-Host 'Run without action switches to see the plan, or re-run with -Confirm and the specific action switch.'
  exit 2
}

try {
  Assert-LabPathSafe -Path $LabRoot
  $labVms = @(Get-LabVMs -VmPrefix $VmPrefix)
  $targets = @($labVms | Where-Object { $IncludeBase -or $_.Name -ne $BaseVmName })
  $problems = New-Object System.Collections.Generic.List[string]

  Write-Host ''
  Write-Host ("NetPlus lab reset plan for {0}" -f $LabRoot) -ForegroundColor Cyan
  if ($labVms.Count -eq 0) {
    Write-Host 'No lab VMs found.'
  } else {
    foreach ($vm in $labVms) {
      $keep = -not $IncludeBase -and $vm.Name -eq $BaseVmName
      $action = if ($keep) { 'KEEP (base; use -IncludeBase to target)' } elseif ($DeleteVMs) { 'DELETE VM' } else { 'would delete VM' }
      Write-Host ("  {0}: state={1} path={2} -> {3}" -f $vm.Name, $vm.State, $vm.Path, $action)
    }
  }

  if (-not $wantsDestructiveAction) {
    Write-Host ''
    Write-Host 'Read-only plan only. Add -Confirm -DeleteVMs, -DeleteFiles and/or -DeleteMedia to act.' -ForegroundColor Yellow
    Write-Host 'Use -Force to stop running lab VMs; use -IncludeBase to include the base VM.'
    exit 0
  }

  if ($DeleteVMs) {
    foreach ($vm in $targets) {
      if (-not $vm.Name.StartsWith($VmPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        $problems.Add("Refusing non-lab VM '$($vm.Name)'.")
        continue
      }
      $paths = @($vm.Path) + @(Get-LabVMHardDiskPaths -Name $vm.Name)
      $outside = @($paths | Where-Object { $_ -and -not (Test-LabPathUnderRoot -Path $_ -Root $LabRoot) })
      if ($outside.Count -gt 0) {
        $problems.Add("VM '$($vm.Name)' has paths outside LabRoot: $($outside -join ', '). Skipped.")
        continue
      }
      if ($vm.State -ne 'Off' -and -not $Force) {
        $problems.Add("VM '$($vm.Name)' is '$($vm.State)'. Re-run with -Force to turn it off before deletion. Skipped.")
        continue
      }
      Write-Host ("Deleting VM '{0}'..." -f $vm.Name) -ForegroundColor Yellow
      if ($vm.State -ne 'Off') {
        Stop-VM -Name $vm.Name -TurnOff -Force -ErrorAction Stop
      }
      $snapshots = @(Get-VMSnapshot -VMName $vm.Name -ErrorAction SilentlyContinue)
      foreach ($snapshot in $snapshots) {
        Remove-VMSnapshot -VMName $vm.Name -Name $snapshot.Name -Confirm:$false -ErrorAction Stop
      }
      Remove-VM -Name $vm.Name -Force -ErrorAction Stop
      Write-Host ("Removed VM '{0}'." -f $vm.Name) -ForegroundColor Green
    }
  }

  $remaining = @(Get-LabVMs -VmPrefix $VmPrefix)
  if ($remaining.Count -gt 0) {
    if ($DeleteFiles) {
      $problems.Add("Lab VMs still exist ($(($remaining | ForEach-Object { $_.Name }) -join ', ')); refusing to delete lab files.")
    }
  }

  # Never delete files that a non-lab VM depends on, even if they sit under LabRoot.
  $foreignResources = $false
  $allVms = @(Get-VM -ErrorAction SilentlyContinue)
  foreach ($foreignVm in @($allVms | Where-Object { $_.Name -notlike "$VmPrefix*" })) {
    if ($foreignVm.Path -and (Test-LabPathUnderRoot -Path $foreignVm.Path -Root $LabRoot)) {
      $problems.Add("Non-lab VM '$($foreignVm.Name)' configuration is under LabRoot ($($foreignVm.Path)); refusing file/media deletion.")
      $foreignResources = $true
    }
    foreach ($disk in @(Get-LabVMHardDiskPaths -Name $foreignVm.Name)) {
      if (Test-LabPathUnderRoot -Path $disk -Root $LabRoot) {
        $problems.Add("Non-lab VM '$($foreignVm.Name)' uses disk '$disk' under LabRoot; refusing file/media deletion.")
        $foreignResources = $true
      }
    }
    foreach ($dvd in @(Get-VMDvdDrive -VMName $foreignVm.Name -ErrorAction SilentlyContinue)) {
      if ($dvd.Path -and (Test-LabPathUnderRoot -Path $dvd.Path -Root $LabRoot)) {
        $problems.Add("Non-lab VM '$($foreignVm.Name)' uses media '$($dvd.Path)' under LabRoot; refusing file/media deletion.")
        $foreignResources = $true
      }
    }
  }

  if ($DeleteFiles -and $remaining.Count -eq 0 -and -not $foreignResources) {
    foreach ($subdir in @('vms', 'vhdx', 'snapshots', 'exports', 'logs')) {
      $path = Join-Path $LabRoot $subdir
      if (Test-Path -LiteralPath $path) {
        if (-not (Test-LabPathUnderRoot -Path $path -Root $LabRoot) -or [IO.Path]::GetFullPath($path).TrimEnd('\') -eq [IO.Path]::GetFullPath($LabRoot).TrimEnd('\')) {
          $problems.Add("Refusing to remove unsafe path '$path'.")
          continue
        }
        Write-Host ("Removing {0}..." -f $path) -ForegroundColor Yellow
        Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Stop
      }
    }
    $statePath = Join-Path $LabRoot 'lab-state.json'
    if (Test-Path -LiteralPath $statePath) {
      Remove-Item -LiteralPath $statePath -Force -ErrorAction Stop
    }
  }

  if ($DeleteMedia) {
    if ($foreignResources) {
      $problems.Add('Non-lab VM resources are under LabRoot; refusing to delete installation media.')
    } elseif ($remaining.Count -gt 0) {
      $problems.Add("Lab VMs still exist ($(($remaining | ForEach-Object { $_.Name }) -join ', ')); refusing to delete installation media.")
    } else {
      $mediaPath = Join-Path $LabRoot 'media'
      if (Test-Path -LiteralPath $mediaPath) {
        if (Test-LabPathUnderRoot -Path $mediaPath -Root $LabRoot) {
          Write-Host ("Removing downloaded lab media at {0} (you will need to download it again)." -f $mediaPath) -ForegroundColor Yellow
          Remove-Item -LiteralPath $mediaPath -Recurse -Force -ErrorAction Stop
        } else {
          $problems.Add("Refusing to remove unsafe media path '$mediaPath'.")
        }
      }
    }
  }

  Write-Host ''
  if ($problems.Count -gt 0) {
    Write-Host ("RESULT: completed with {0} unresolved problem(s):" -f $problems.Count) -ForegroundColor Red
    foreach ($problem in $problems) { Write-Host ("  - " + $problem) -ForegroundColor Red }
    exit 2
  }
  Write-Host 'RESULT: requested lab reset actions completed.' -ForegroundColor Green
  exit 0
} catch {
  Write-Error ("reset-lab.ps1 failed: {0}" -f $_.Exception.Message)
  exit 1
}
