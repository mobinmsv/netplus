#requires -Version 5.1
<#
.SYNOPSIS
Clone the base lab VM into an isolated TSplus reference VM (idempotent).

.DESCRIPTION
Requires an existing, powered-off NP-LAB-BASE VM with Windows already
installed. Verifies the local signed TSplus Remote Access bootstrapper by
SHA-256 and Authenticode, creates a differencing-disk clone, and takes a
pre-tsplus checkpoint. It does NOT execute the installer, activate a trial or
bypass any TSplus restriction. Install TSplus manually inside the guest and
comply with the official trial terms (15 days, max 5 users).

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision-reference.ps1 -Confirm
#>
[CmdletBinding()]
param(
  [switch]$Confirm,
  [string]$LabRoot = 'D:\NetPlusLab',
  [string]$BaseVmName = 'NP-LAB-BASE',
  [string]$VmName = 'NP-LAB-REFERENCE',
  [string]$VmPrefix = 'NP-LAB-',
  [string]$SwitchName = 'Default Switch',
  [int]$MemoryStartupGB = 3,
  [int]$MemoryMinimumGB = 2,
  [int]$MemoryMaximumGB = 4,
  [int]$Vcpu = 2,
  [string]$TsplusInstaller = '',
  [string]$ExpectedSha256 = '',
  [switch]$Force,
  [switch]$Start
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptDir '_common.ps1')

if (-not $Confirm) {
  Write-Host 'REFUSED: provision-reference.ps1 can create a differencing VHDX and a Hyper-V VM.' -ForegroundColor Red
  Write-Host 'Re-run with -Confirm after reviewing preflight.ps1. No changes were made.'
  exit 2
}

try {
  Assert-LabPathSafe -Path $LabRoot
  if (-not $VmName.StartsWith($VmPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "VM name '$VmName' is outside the lab prefix '$VmPrefix'."
  }
  if ($VmName -eq $BaseVmName) { throw 'Reference VM name must differ from the base VM name.' }
  if (-not $BaseVmName.StartsWith($VmPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Base VM name '$BaseVmName' is outside the lab prefix '$VmPrefix'."
  }

  $minimumMemoryGB = if ($Start) { 2.5 } else { 1.0 }
  $report = Get-LabPrereqReport `
    -LabRoot $LabRoot `
    -SwitchName $SwitchName `
    -MinimumFreeDiskGB 15 `
    -MinimumFreeMemoryGB $minimumMemoryGB `
    -RequireWindowsIso:$false
  if (-not $report.Ready) {
    Write-LabReport -Report $report
    Write-Host 'REFUSED: fix the blockers above. No reference VM was created.' -ForegroundColor Red
    exit 2
  }
  Assert-LabVmSettings -MemoryStartupGB $MemoryStartupGB -MemoryMinimumGB $MemoryMinimumGB -MemoryMaximumGB $MemoryMaximumGB -Vcpu $Vcpu

  $baseVm = Get-LabVM -Name $BaseVmName
  if (-not $baseVm) {
    throw "Base VM '$BaseVmName' not found. Run provision.ps1, install Windows Server evaluation with Desktop Experience, then shut the base VM down."
  }
  if ($baseVm.State -ne 'Off') {
    throw "Base VM '$BaseVmName' is '$($baseVm.State)'. Shut it down cleanly before cloning."
  }
  $cleanOs = Get-VMSnapshot -VMName $BaseVmName -Name 'clean-os' -ErrorAction SilentlyContinue
  if (-not $cleanOs) {
    throw "Base VM '$BaseVmName' has no 'clean-os' checkpoint. Install Windows Server evaluation, update it, shut down, and create the clean-os checkpoint first."
  }
  $baseDisks = @(Get-LabVMHardDiskPaths -Name $BaseVmName)
  if ($baseDisks.Count -eq 0) { throw "Base VM '$BaseVmName' has no virtual hard disk." }
  $baseVhd = $baseDisks[0]
  if (-not (Test-LabPathUnderRoot -Path $baseVhd -Root $LabRoot)) {
    throw "Base VHD '$baseVhd' is outside LabRoot '$LabRoot'. Refusing to build a clone from an untracked disk."
  }
  if (-not (Test-Path -LiteralPath $baseVhd -PathType Leaf)) {
    throw "Base VHD '$baseVhd' does not exist."
  }

  $installer = $TsplusInstaller
  if (-not $installer) {
    $installer = Join-Path $scriptDir (Join-Path '..\..' 'research\reference-products\Setup-TSplus.exe')
  }
  if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) {
    throw "TSplus installer not found at '$installer'. Supply -TsplusInstaller with the official signed Setup-TSplus.exe."
  }
  $installer = (Resolve-Path -LiteralPath $installer).Path
  $installerItem = Get-Item -LiteralPath $installer
  if ($installerItem.Length -lt 1MB) {
    throw "TSplus installer '$installer' is smaller than 1 MB; refusing a truncated/placeholder file."
  }
  $expected = if ($ExpectedSha256) { $ExpectedSha256 } else { $script:NetPlusLabDefaults.TsplusRemoteAccessSha256 }
  $actual = Get-LabFileSha256 -Path $installer
  if (-not $actual -or $actual -ne $expected) {
    throw "TSplus SHA-256 mismatch. Expected $expected; actual $actual. Refusing to use an unverified installer."
  }
  $signature = Get-AuthenticodeSignature -LiteralPath $installer
  if ($signature.Status -ne 'Valid') {
    throw "TSplus Authenticode status is '$($signature.Status)'. Refusing to use an unsigned/invalid installer."
  }
  $signer = ''
  if ($signature.SignerCertificate) { $signer = $signature.SignerCertificate.Subject }
  if ($signer -notmatch [regex]::Escape($script:NetPlusLabDefaults.TsplusSignerContains)) {
    throw "TSplus signer '$signer' does not match '$($script:NetPlusLabDefaults.TsplusSignerContains)'."
  }

  $vmPath = Join-Path $LabRoot 'vms'
  $diffPath = Join-Path $LabRoot (Join-Path 'vhdx' ($VmName + '.vhdx'))
  $existing = Get-LabVM -Name $VmName
  if ($existing) {
    Write-Host ("Reference VM '{0}' already exists (state={1})." -f $VmName, $existing.State) -ForegroundColor Yellow
    if (-not $Force) {
      Write-Host 'No changes requested. Use -Force to re-apply memory/CPU settings (VM must be Off).'
      Write-Host 'Next: install TSplus manually in the guest under the official trial terms, then take a checkpoint.'
      exit 0
    }
    if ($existing.State -ne 'Off') {
      throw "Reference VM '$VmName' is '$($existing.State)'. Stop it before applying -Force changes."
    }
    Set-VM -Name $VmName -ProcessorCount $Vcpu -DynamicMemory `
      -MemoryMinimumBytes ([int64]$MemoryMinimumGB * 1GB) `
      -MemoryMaximumBytes ([int64]$MemoryMaximumGB * 1GB) `
      -MemoryStartupBytes ([int64]$MemoryStartupGB * 1GB) `
      -AutomaticStartAction Nothing -AutomaticStopAction ShutDown | Out-Null
    $snapshot = Get-VMSnapshot -VMName $VmName -Name 'pre-tsplus' -ErrorAction SilentlyContinue
    if (-not $snapshot) {
      Checkpoint-VM -VMName $VmName -SnapshotName 'pre-tsplus' | Out-Null
      Write-Host "Created checkpoint 'pre-tsplus'."
    }
    Write-Host 'Existing reference VM settings re-applied. It was not started.' -ForegroundColor Green
    if ($Start) {
      if ($existing.State -ne 'Running') { Start-VM -Name $VmName | Out-Null }
      Write-Host "Started '$VmName'."
    }
    exit 0
  }

  if (Test-Path -LiteralPath $diffPath) {
    throw "Orphaned differencing VHDX exists at '$diffPath' but VM '$VmName' does not. Inspect it manually; refusing to overwrite it."
  }

  Write-Host ("Cloning base '{0}' to reference VM '{1}'..." -f $BaseVmName, $VmName)
  New-VHD -Path $diffPath -ParentPath $baseVhd -Differencing | Out-Null
  New-VM -Name $VmName -Path $vmPath -VHDPath $diffPath -Generation 2 `
    -MemoryStartupBytes ([int64]$MemoryStartupGB * 1GB) -SwitchName $SwitchName | Out-Null
  Set-VM -Name $VmName -ProcessorCount $Vcpu -DynamicMemory `
    -MemoryMinimumBytes ([int64]$MemoryMinimumGB * 1GB) `
    -MemoryMaximumBytes ([int64]$MemoryMaximumGB * 1GB) `
    -MemoryStartupBytes ([int64]$MemoryStartupGB * 1GB) `
    -AutomaticStartAction Nothing -AutomaticStopAction ShutDown | Out-Null

  # Preserve the base VM's firmware security posture instead of guessing.
  try {
    $baseFirmware = Get-VMFirmware -VMName $BaseVmName -ErrorAction Stop
    $secureBoot = [string]$baseFirmware.SecureBoot
    if ($secureBoot -eq 'On') {
      Set-VMFirmware -VMName $VmName -EnableSecureBoot On -SecureBootTemplate ([string]$baseFirmware.SecureBootTemplate) -ErrorAction Stop | Out-Null
    } else {
      Set-VMFirmware -VMName $VmName -EnableSecureBoot Off -ErrorAction Stop | Out-Null
    }
  } catch {
    Set-VMFirmware -VMName $VmName -EnableSecureBoot On -SecureBootTemplate MicrosoftWindows -ErrorAction Stop | Out-Null
  }

  Checkpoint-VM -VMName $VmName -SnapshotName 'pre-tsplus' | Out-Null
  Set-VM -Name $VmName -Notes ('TSplus reference lab VM. Installer: ' + $installer + ' SHA256 ' + $actual) | Out-Null
  Set-LabStateEntry -LabRoot $LabRoot -Name $VmName -Entry @{
    name = $VmName; role = 'reference'; parentVhd = $baseVhd; vhd = $diffPath; switch = $SwitchName
    memoryStartupGB = $MemoryStartupGB; vcpu = $Vcpu; installer = $installer; installerSha256 = $actual
    createdAt = (Get-Date).ToString('o')
  }

  Write-Host ''
  Write-Host ("CREATED: {0}" -f $VmName) -ForegroundColor Green
  Write-Host ("Differencing VHDX: {0}" -f $diffPath)
  Write-Host ("Verified TSplus installer: {0}" -f $installer)
  Write-Host ''
  Write-Host 'Manual next steps (not automated; licensing is not bypassed):'
  Write-Host '  1. Start the VM and log in with the lab-only administrator account.'
  Write-Host '  2. Transfer Setup-TSplus.exe through an approved channel. Do not use a public share.'
  Write-Host '  3. Inside the guest verify SHA-256 and Authenticode before running the installer.'
  Write-Host '  4. Install TSplus Remote Access and comply with the official trial terms (15 days, max 5 users).'
  Write-Host '  5. Reboot if required, then take a checkpoint named tsplus-installed and record evidence.'
  if ($Start) {
    Start-VM -Name $VmName | Out-Null
    Write-Host ("Started '{0}'." -f $VmName)
  } else {
    Write-Host 'The reference VM was created but NOT started.'
  }
  exit 0
} catch {
  Write-Error ("provision-reference.ps1 failed: {0}" -f $_.Exception.Message)
  exit 1
}
