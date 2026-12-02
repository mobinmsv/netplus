#requires -Version 5.1
<#
.SYNOPSIS
Prepare an isolated Windows lab VM for OS-level application-isolation tests
(B-05). Idempotent and fail-closed.

.DESCRIPTION
Requires an existing, powered-off NP-LAB-BASE VM with Windows already
installed and a clean-os checkpoint. Creates a differencing-disk clone named
NP-LAB-ISOLATION, a pre-isolation-tests checkpoint, and a written test plan
under the lab root.

It does not execute any isolation test, install software, create users,
configure AppLocker/WDAC, change NTFS ACLs, change host firewall/features, or
claim that OS isolation works. The test plan only lists what a human must run
inside the guest. Multi-user isolation still requires Microsoft RDS licensing
or per-user VMs; no licensing/session-limit bypass is used.

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\prepare-isolation-tests.ps1 -Confirm

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\prepare-isolation-tests.ps1 `
  -Confirm -Start
#>
[CmdletBinding()]
param(
  [switch]$Confirm,
  [string]$LabRoot = 'D:\NetPlusLab',
  [string]$BaseVmName = 'NP-LAB-BASE',
  [string]$VmName = 'NP-LAB-ISOLATION',
  [string]$VmPrefix = 'NP-LAB-',
  [string]$SwitchName = 'Default Switch',
  [int]$MemoryStartupGB = 3,
  [int]$MemoryMinimumGB = 2,
  [int]$MemoryMaximumGB = 4,
  [int]$Vcpu = 2,
  [switch]$Force,
  [switch]$Start
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptDir '_common.ps1')

if (-not $Confirm) {
  Write-Host 'REFUSED: prepare-isolation-tests.ps1 can create a differencing VHDX, a Hyper-V VM and a checkpoint.' -ForegroundColor Red
  Write-Host 'Re-run with -Confirm after the base VM has Windows installed and is shut down. No changes were made.'
  exit 2
}

try {
  Assert-LabPathSafe -Path $LabRoot
  if ([string]::IsNullOrWhiteSpace($VmName) -or -not $VmName.StartsWith($VmPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "VM name '$VmName' is outside the lab prefix '$VmPrefix'."
  }
  if ($VmName -eq $BaseVmName) { throw 'Isolation VM name must differ from the base VM name.' }
  if (-not $BaseVmName.StartsWith($VmPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Base VM name '$BaseVmName' is outside the lab prefix '$VmPrefix'."
  }

  $baseVm = Get-LabVM -Name $BaseVmName
  if (-not $baseVm) {
    Write-Host ("REFUSED: base VM '{0}' was not found." -f $BaseVmName) -ForegroundColor Red
    Write-Host 'Run provision-windows-lab.ps1 -Confirm, install Windows Server evaluation, take clean-os, and shut the base VM down first.'
    exit 2
  }
  if ($baseVm.State -ne 'Off') {
    Write-Host ("REFUSED: base VM '{0}' is '{1}'. Shut it down cleanly before cloning." -f $BaseVmName, $baseVm.State) -ForegroundColor Red
    exit 2
  }
  $cleanOs = Get-VMSnapshot -VMName $BaseVmName -Name 'clean-os' -ErrorAction SilentlyContinue
  if (-not $cleanOs) {
    Write-Host ("REFUSED: base VM '{0}' has no 'clean-os' checkpoint." -f $BaseVmName) -ForegroundColor Red
    Write-Host 'Install Windows Server evaluation, update it, shut down, and create the clean-os checkpoint before preparing isolation tests.'
    exit 2
  }
  $baseDisks = @(Get-LabVMHardDiskPaths -Name $BaseVmName)
  if ($baseDisks.Count -eq 0) { throw "Base VM '$BaseVmName' has no virtual hard disk." }
  $baseVhd = $baseDisks[0]
  if (-not (Test-LabPathUnderRoot -Path $baseVhd -Root $LabRoot)) {
    throw "Base VHD '$baseVhd' is outside LabRoot '$LabRoot'. Refusing to clone an untracked disk."
  }
  if (-not (Test-Path -LiteralPath $baseVhd -PathType Leaf)) {
    throw "Base VHD '$baseVhd' does not exist."
  }

  # The VM is only prepared, not necessarily started, so a lower memory floor is
  # used unless -Start is requested.
  $minimumMemoryGB = if ($Start) { 2.5 } else { 1.0 }
  $report = Get-LabPrereqReport `
    -LabRoot $LabRoot `
    -SwitchName $SwitchName `
    -MinimumFreeDiskGB 15 `
    -MinimumFreeMemoryGB $minimumMemoryGB `
    -RequireWindowsIso:$false
  if (-not $report.Ready) {
    Write-LabReport -Report $report
    Write-Host 'REFUSED: fix the blockers above. No isolation VM was created.' -ForegroundColor Red
    exit 2
  }
  Assert-LabVmSettings -MemoryStartupGB $MemoryStartupGB -MemoryMinimumGB $MemoryMinimumGB -MemoryMaximumGB $MemoryMaximumGB -Vcpu $Vcpu

  $vmPath = Join-Path $LabRoot 'vms'
  $diffPath = Join-Path $LabRoot (Join-Path 'vhdx' ($VmName + '.vhdx'))
  $planDir = Join-Path $LabRoot 'isolation'
  $planPath = Join-Path $planDir 'isolation-test-plan.md'

  $existing = Get-LabVM -Name $VmName
  if ($existing) {
    Write-Host ("Isolation VM '{0}' already exists (state={1})." -f $VmName, $existing.State) -ForegroundColor Yellow
    if (-not $Force) {
      Write-Host 'No changes requested. Use -Force to re-apply memory/CPU settings (VM must be Off) and refresh the plan.'
      Write-Host ("Test plan: {0}" -f $planPath)
      exit 0
    }
    if ($existing.State -ne 'Off') {
      throw "Isolation VM '$VmName' is '$($existing.State)'. Stop it before applying -Force changes."
    }
    Set-VM -Name $VmName -ProcessorCount $Vcpu -DynamicMemory `
      -MemoryMinimumBytes ([int64]$MemoryMinimumGB * 1GB) `
      -MemoryMaximumBytes ([int64]$MemoryMaximumGB * 1GB) `
      -MemoryStartupBytes ([int64]$MemoryStartupGB * 1GB) `
      -AutomaticStartAction Nothing -AutomaticStopAction ShutDown | Out-Null
    $snapshot = Get-VMSnapshot -VMName $VmName -Name 'pre-isolation-tests' -ErrorAction SilentlyContinue
    if (-not $snapshot) {
      Checkpoint-VM -VMName $VmName -SnapshotName 'pre-isolation-tests' | Out-Null
      Write-Host "Created checkpoint 'pre-isolation-tests'."
    }
    Write-Host 'Existing isolation VM settings re-applied. It was not started.' -ForegroundColor Green
  } else {
    if (Test-Path -LiteralPath $diffPath) {
      throw "Orphaned differencing VHDX exists at '$diffPath' but VM '$VmName' does not. Inspect it manually; refusing to overwrite it."
    }

    Write-Host ("Cloning base '{0}' to isolation VM '{1}'..." -f $BaseVmName, $VmName)
    New-VHD -Path $diffPath -ParentPath $baseVhd -Differencing | Out-Null
    New-VM -Name $VmName -Path $vmPath -VHDPath $diffPath -Generation 2 `
      -MemoryStartupBytes ([int64]$MemoryStartupGB * 1GB) -SwitchName $SwitchName | Out-Null
    Set-VM -Name $VmName -ProcessorCount $Vcpu -DynamicMemory `
      -MemoryMinimumBytes ([int64]$MemoryMinimumGB * 1GB) `
      -MemoryMaximumBytes ([int64]$MemoryMaximumGB * 1GB) `
      -MemoryStartupBytes ([int64]$MemoryStartupGB * 1GB) `
      -AutomaticStartAction Nothing -AutomaticStopAction ShutDown | Out-Null

    try {
      $baseFirmware = Get-VMFirmware -VMName $BaseVmName -ErrorAction Stop
      if ([string]$baseFirmware.SecureBoot -eq 'On') {
        Set-VMFirmware -VMName $VmName -EnableSecureBoot On -SecureBootTemplate ([string]$baseFirmware.SecureBootTemplate) -ErrorAction Stop | Out-Null
      } else {
        Set-VMFirmware -VMName $VmName -EnableSecureBoot Off -ErrorAction Stop | Out-Null
      }
    } catch {
      Set-VMFirmware -VMName $VmName -EnableSecureBoot On -SecureBootTemplate MicrosoftWindows -ErrorAction Stop | Out-Null
    }

    Checkpoint-VM -VMName $VmName -SnapshotName 'pre-isolation-tests' | Out-Null
    Set-VM -Name $VmName -Notes ('NetPlus application-isolation test VM. Base: ' + $BaseVmName + ' VHD: ' + $baseVhd) | Out-Null
    Set-LabStateEntry -LabRoot $LabRoot -Name $VmName -Entry @{
      name = $VmName; role = 'isolation-tests'; parentVhd = $baseVhd; vhd = $diffPath; switch = $SwitchName
      memoryStartupGB = $MemoryStartupGB; vcpu = $Vcpu; createdAt = (Get-Date).ToString('o')
    }
    Write-Host ("CREATED: {0}" -f $VmName) -ForegroundColor Green
    Write-Host ("Differencing VHDX: {0}" -f $diffPath)
  }

  if (-not (Test-Path -LiteralPath $planDir -PathType Container)) {
    New-Item -ItemType Directory -Force -Path $planDir | Out-Null
  }
  if ((Test-Path -LiteralPath $planPath -PathType Leaf) -and -not $Force) {
    Write-Host ("Test plan already exists; not overwriting: {0}" -f $planPath)
  } else {
    $plan = @'
# NetPlus OS isolation test plan (B-05)

Status: **NOT EXECUTED**. This file is a preparation artifact, not evidence that
isolation works. Do not mark B-05 complete until every scenario below is run in
this VM and the results are recorded.

## Scope and safety

- Run only inside `NP-LAB-ISOLATION`, never on the physical host.
- Do not change host firewall, UAC, AppLocker/WDAC, services or features.
- Do not bypass Windows licensing, RDS CALs or session limits.
- Multi-user isolation requires Microsoft RDS licensing or per-user VMs.
- The current agent's application-only window capture is a privacy/presentation
  control, not an OS security boundary.

## Preconditions

- Base VM has Windows Server 2022 Evaluation (Desktop Experience) installed,
  activated under the official evaluation terms, updated, and a `clean-os`
  checkpoint.
- A standard (non-administrator) local test user exists in the guest.
- The NetPlus host agent build to test is copied through an approved channel.
- A baseline checkpoint `pre-isolation-tests` exists.

## Test matrix

| ID | Test | Expected secure behavior | Evidence to record |
|---|---|---|---|
| ISO-01 | Launch an authorized app as the standard user | App runs in the intended session | Process ID, user, desktop/window station |
| ISO-02 | Attempt Win+R, Explorer, Task Manager, PowerShell from the app | Blocked or runs in a restricted context; no host/other-user access | Exact attempt, result, screenshot |
| ISO-03 | Open a file dialog and browse other users' profiles / system paths | Access denied by NTFS ACL/token | Path, error, ACL evidence |
| ISO-04 | Spawn a non-allowlisted child process | Blocked by policy or contained; no arbitrary execution | Process tree, policy event |
| ISO-05 | Consume CPU/memory/handles beyond policy | Contained by Job Object limits; agent stays healthy | Metrics before/after |
| ISO-06 | Kill the app / agent crash | Process tree cleaned up; no orphaned privileged process | Process list, event log |
| ISO-07 | Clipboard and input isolation | No unintended cross-user clipboard/desktop access | Clipboard content, input target |
| ISO-08 | Reconnect and session revocation | Revoked session cannot resume; ticket replay rejected | Server/agent logs |
| ISO-09 | Multi-user concurrency | Either RDS-licensed isolation or separate VMs; no termsrv patch | Licensing mode, session list |
| ISO-10 | Malicious authorized app | Contained by token/desktop/ACL/policy, not only Job Object | Containment evidence |

## Required implementation evidence

Restricted access token, private window station/desktop, Job Object as resource
control (not the sole boundary), NTFS ACLs, AppLocker/WDAC policy, a dedicated
Windows service + per-user session worker, and correct Microsoft licensing.

## Result

- Date:
- Tester:
- VM:
- Pass/fail per row:
- Unresolved gaps:
'@
    Set-Content -LiteralPath $planPath -Value $plan -Encoding UTF8
    Write-Host ("Wrote test plan: {0}" -f $planPath) -ForegroundColor Green
  }

  Write-Host ''
  Write-Host 'STATUS: isolation test VM prepared; NO TESTS WERE EXECUTED.' -ForegroundColor Yellow
  Write-Host 'This is not evidence of OS-level isolation. B-05 remains open.'
  Write-Host ''
  Write-Host 'Manual next steps:' -ForegroundColor Cyan
  Write-Host '  1. Start the VM and log in with the lab-only administrator account.'
  Write-Host '  2. Create a standard local test user and install the agent build under test.'
  Write-Host '  3. Execute the matrix in the plan and capture exact results/screenshots.'
  Write-Host '  4. Do not change host security settings or bypass licensing; use RDS CALs or per-user VMs for multi-user tests.'
  Write-Host '  5. Record evidence and only then update B-05; until then it stays BLOCKED/IN_PROGRESS.'
  if ($Start) {
    if ((Get-LabVM -Name $VmName).State -ne 'Running') {
      Start-VM -Name $VmName | Out-Null
      Write-Host ("Started '{0}'." -f $VmName)
    } else {
      Write-Host ("'{0}' is already running." -f $VmName)
    }
  } else {
    Write-Host 'The isolation VM was not started.'
  }
  exit 0
} catch {
  Write-Error ("prepare-isolation-tests.ps1 failed: {0}" -f $_.Exception.Message)
  exit 1
}
