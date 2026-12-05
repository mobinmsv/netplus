#requires -Version 5.1
<#
.SYNOPSIS
Create the NetPlus base Windows lab VM (idempotent, fail-closed).

.DESCRIPTION
Validates prerequisites, creates LabRoot directories, creates a generation-2
Hyper-V VM with a dynamic VHDX and attaches an existing Windows Server/Windows
11 evaluation ISO. With -PrepareImage it can apply either the mounted ISO or a
pre-extracted install.wim supplied with -WimPath. It does not download media,
install Windows, enable Windows features, change firewall rules or start the VM
unless -Start is explicitly passed together with -Confirm.

The VM name must start with NP-LAB-. The script never edits non-lab VMs.
Running it again without -Force is a no-op that reports the existing VM.

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision.ps1 `
  -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso -Confirm

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision.ps1 `
  -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso -Confirm -Start

.EXAMPLE
# Elevated PowerShell: apply the Server Eval Desktop Experience image to the
# existing blank NP-LAB-BASE VHDX without booting the VM. Refuses in a
# UAC-filtered token because VHD mount and DISM require elevation.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision.ps1 `
  -Confirm -PrepareImage -VerifyHash

.EXAMPLE
# Fallback when Mount-DiskImage fails: use a pre-extracted install.wim and its
# recorded <WimPath>.sha256.json metadata. No ISO mount is attempted.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision.ps1 `
  -Confirm -PrepareImage `
  -WimPath D:\NetPlusLab\media\wim\sources\install.wim
#>
[CmdletBinding()]
param(
  [switch]$Confirm,
  [string]$LabRoot = 'D:\NetPlusLab',
  [string]$IsoPath = '',
  [string]$WimPath = '',
  [string]$IsoSha256 = '',
  [string]$VmName = 'NP-LAB-BASE',
  [string]$VmPrefix = 'NP-LAB-',
  [string]$SwitchName = 'Default Switch',
  [int]$MemoryStartupGB = 3,
  [int]$MemoryMinimumGB = 2,
  [int]$MemoryMaximumGB = 4,
  [int]$Vcpu = 2,
  [int]$DiskGB = 50,
  [switch]$EnableVtpm,
  [switch]$DisableSecureBoot,
  [switch]$Force,
  [switch]$Start,
  [switch]$PrepareImage,
  [string]$AdminPasswordFile = '',
  [int]$ImageIndex = 0,
  [string]$ComputerName = 'NP-LAB-RDS',
  [string]$TimeZone = 'UTC',
  [switch]$VerifyHash,
  [switch]$AllowNonDesktopImage
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptDir '_common.ps1')

if (-not $Confirm) {
  Write-Host 'REFUSED: provision.ps1 can create lab directories and a Hyper-V VM.' -ForegroundColor Red
  Write-Host 'Re-run with -Confirm after reviewing preflight.ps1. No changes were made.'
  exit 2
}

if ($PrepareImage) {
  if ($Start) {
    Write-Host 'REFUSED: -PrepareImage does not start the VM. Prepare offline, review, then start it deliberately after free RAM is at least 2.5 GB.' -ForegroundColor Red
    exit 2
  }
  $worker = Join-Path $scriptDir 'prepare-image.ps1'
  if (-not (Test-Path -LiteralPath $worker -PathType Leaf)) {
    Write-Error "Offline image worker not found at $worker."
    exit 1
  }
  $workerArgs = @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $worker,
    '-Confirm', '-LabRoot', $LabRoot, '-VmName', $VmName, '-VmPrefix', $VmPrefix,
    '-ComputerName', $ComputerName, '-TimeZone', $TimeZone
  )
  if ($IsoPath) { $workerArgs += @('-IsoPath', $IsoPath) }
  if ($WimPath) { $workerArgs += @('-WimPath', $WimPath) }
  if ($IsoSha256) { $workerArgs += @('-ExpectedSha256', $IsoSha256) }
  if ($AdminPasswordFile) { $workerArgs += @('-AdminPasswordFile', $AdminPasswordFile) }
  if ($ImageIndex -gt 0) { $workerArgs += @('-ImageIndex', [string]$ImageIndex) }
  if ($VerifyHash) { $workerArgs += '-VerifyHash' }
  if ($Force) { $workerArgs += '-Force' }
  if ($AllowNonDesktopImage) { $workerArgs += '-AllowNonDesktopImage' }
  & powershell.exe @workerArgs
  exit $LASTEXITCODE
}

try {
  Assert-LabPathSafe -Path $LabRoot
  if ([string]::IsNullOrWhiteSpace($VmName) -or -not $VmName.StartsWith($VmPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "VM name '$VmName' is outside the lab prefix '$VmPrefix'. Refusing to touch non-lab VMs."
  }
  if ($VmName -eq $VmPrefix) { throw 'VM name must not be only the lab prefix.' }

  $minimumMemoryGB = if ($Start) { 2.5 } else { 0.5 }
  $report = Get-LabPrereqReport `
    -LabRoot $LabRoot `
    -IsoPath $IsoPath `
    -IsoSha256 $IsoSha256 `
    -SwitchName $SwitchName `
    -MinimumFreeDiskGB 58 `
    -MinimumFreeMemoryGB $minimumMemoryGB `
    -RequireWindowsIso
  if (-not $report.Ready) {
    Write-LabReport -Report $report
    Write-Host 'REFUSED: fix the blockers above. No lab directories or VMs were created.' -ForegroundColor Red
    exit 2
  }
  Assert-LabVmSettings -MemoryStartupGB $MemoryStartupGB -MemoryMinimumGB $MemoryMinimumGB -MemoryMaximumGB $MemoryMaximumGB -Vcpu $Vcpu -DiskGB $DiskGB -FreeDiskGB ([double]$report.Facts.LabRootFreeGB)

  $resolvedIso = $IsoPath
  if (-not $resolvedIso) { $resolvedIso = $report.Facts.WindowsIso }
  if (-not $resolvedIso -or -not (Test-Path -LiteralPath $resolvedIso -PathType Leaf)) {
    Write-Host ("REFUSED: Windows ISO not found at '{0}'." -f $resolvedIso) -ForegroundColor Red
    exit 2
  }
  $resolvedIso = (Resolve-Path -LiteralPath $resolvedIso).Path
  $isoItem = Get-Item -LiteralPath $resolvedIso
  if ($isoItem.Extension -ne '.iso' -or -not (Test-WindowsIsoName -Name $isoItem.Name)) {
    Write-Host ("REFUSED: '{0}' is not a Windows Server/Windows 11 ISO." -f $resolvedIso) -ForegroundColor Red
    exit 2
  }
  $isWindows11 = [bool]($isoItem.Name -match '(?i)(windows[ _-]?11|win11)')
  if ($isWindows11 -and -not $EnableVtpm) {
    throw 'Windows 11 guest requires generation-2 Secure Boot and a virtual TPM. Re-run with -EnableVtpm after confirming the host supports it, or use Windows Server 2022/2025 evaluation media.'
  }
  if ($isWindows11 -and $DisableSecureBoot) {
    throw 'Windows 11 guest cannot be provisioned with -DisableSecureBoot.'
  }

  # Directories are created only after all preflight checks pass.
  foreach ($subdir in @('media', 'vms', 'vhdx', 'snapshots', 'exports', 'logs')) {
    New-Item -ItemType Directory -Force -Path (Join-Path $LabRoot $subdir) | Out-Null
  }
  $vmPath = Join-Path $LabRoot 'vms'
  $vhdPath = Join-Path $LabRoot (Join-Path 'vhdx' ($VmName + '.vhdx'))

  $existing = Get-LabVM -Name $VmName
  if ($existing) {
    Write-Host ("Lab VM '{0}' already exists (state={1})." -f $VmName, $existing.State) -ForegroundColor Yellow
    if (-not $Force) {
      Write-Host 'No changes requested. Use -Force to re-apply memory/CPU/network/media settings (VM must be Off).'
      Write-Host 'Next: start the VM, install Windows Server evaluation with Desktop Experience, activate within 10 days, then run provision-reference.ps1.'
      exit 0
    }
    if ($existing.State -ne 'Off') {
      throw "VM '$VmName' is '$($existing.State)'. Stop it before applying -Force changes."
    }
    $hardDisks = @(Get-LabVMHardDiskPaths -Name $VmName)
    if ($hardDisks.Count -eq 0) { throw "VM '$VmName' has no virtual hard disk." }
    Set-VM -Name $VmName -ProcessorCount $Vcpu -DynamicMemory `
      -MemoryMinimumBytes ([int64]$MemoryMinimumGB * 1GB) `
      -MemoryMaximumBytes ([int64]$MemoryMaximumGB * 1GB) `
      -MemoryStartupBytes ([int64]$MemoryStartupGB * 1GB) `
      -AutomaticStartAction Nothing -AutomaticStopAction ShutDown | Out-Null
    $adapter = Get-VMNetworkAdapter -VMName $VmName -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $adapter) {
      Add-VMNetworkAdapter -VMName $VmName -Name 'LabAdapter' -SwitchName $SwitchName | Out-Null
    } elseif ($adapter.SwitchName -ne $SwitchName) {
      Connect-VMNetworkAdapter -VMName $VmName -Name $adapter.Name -SwitchName $SwitchName | Out-Null
    }
    $dvd = Get-VMDvdDrive -VMName $VmName -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $dvd) {
      $dvd = Add-VMDvdDrive -VMName $VmName -Path $resolvedIso
    } elseif ($dvd.Path -ne $resolvedIso) {
      Set-VMDvdDrive -VMName $VmName -Path $resolvedIso | Out-Null
      $dvd = Get-VMDvdDrive -VMName $VmName | Select-Object -First 1
    }
    if ($DisableSecureBoot) {
      Set-VMFirmware -VMName $VmName -EnableSecureBoot Off | Out-Null
    } else {
      Set-VMFirmware -VMName $VmName -EnableSecureBoot On -SecureBootTemplate MicrosoftWindows | Out-Null
    }
    if ($EnableVtpm) {
      try { Set-VMKeyProtector -VMName $VmName -NewLocalKeyProtector -ErrorAction Stop | Out-Null } catch { }
      Enable-VMTPM -VMName $VmName -ErrorAction SilentlyContinue | Out-Null
    }
    Set-LabStateEntry -LabRoot $LabRoot -Name $VmName -Entry @{
      name = $VmName; role = 'base'; vhd = $hardDisks[0]; iso = $resolvedIso; switch = $SwitchName
      memoryStartupGB = $MemoryStartupGB; vcpu = $Vcpu; diskGB = $DiskGB; updatedAt = (Get-Date).ToString('o')
    }
    Write-Host 'Existing VM settings re-applied. It was not started.' -ForegroundColor Green
    if ($Start) {
      if ($existing.State -ne 'Running') { Start-VM -Name $VmName | Out-Null }
      Write-Host "Started '$VmName'."
    }
    exit 0
  }

  if (Test-Path -LiteralPath $vhdPath) {
    throw "Orphaned VHDX exists at '$vhdPath' but VM '$VmName' does not. Inspect it manually; this script will not overwrite or delete it."
  }

  Write-Host ("Creating base VM '{0}'..." -f $VmName)
  New-VHD -Path $vhdPath -SizeBytes ([int64]$DiskGB * 1GB) -Dynamic | Out-Null
  New-VM -Name $VmName -Path $vmPath -VHDPath $vhdPath -Generation 2 `
    -MemoryStartupBytes ([int64]$MemoryStartupGB * 1GB) -SwitchName $SwitchName | Out-Null
  Set-VM -Name $VmName -ProcessorCount $Vcpu -DynamicMemory `
    -MemoryMinimumBytes ([int64]$MemoryMinimumGB * 1GB) `
    -MemoryMaximumBytes ([int64]$MemoryMaximumGB * 1GB) `
    -MemoryStartupBytes ([int64]$MemoryStartupGB * 1GB) `
    -AutomaticStartAction Nothing -AutomaticStopAction ShutDown | Out-Null
  if ($DisableSecureBoot) {
    Set-VMFirmware -VMName $VmName -EnableSecureBoot Off | Out-Null
  } else {
    Set-VMFirmware -VMName $VmName -EnableSecureBoot On -SecureBootTemplate MicrosoftWindows | Out-Null
  }
  if ($EnableVtpm) {
    Set-VMKeyProtector -VMName $VmName -NewLocalKeyProtector | Out-Null
    Enable-VMTPM -VMName $VmName | Out-Null
  }
  $dvd = Add-VMDvdDrive -VMName $VmName -Path $resolvedIso
  Set-VMFirmware -VMName $VmName -FirstBootDevice $dvd | Out-Null
  Set-VM -Name $VmName -Notes ('NetPlus lab base VM. Media: ' + $resolvedIso) | Out-Null

  Set-LabStateEntry -LabRoot $LabRoot -Name $VmName -Entry @{
    name = $VmName; role = 'base'; vhd = $vhdPath; iso = $resolvedIso; switch = $SwitchName
    memoryStartupGB = $MemoryStartupGB; vcpu = $Vcpu; diskGB = $DiskGB; createdAt = (Get-Date).ToString('o')
  }

  Write-Host ''
  Write-Host ("CREATED: {0}" -f $VmName) -ForegroundColor Green
  Write-Host ("VHDX: {0} ({1} GB dynamic)" -f $vhdPath, $DiskGB)
  Write-Host ("ISO:  {0}" -f $resolvedIso)
  Write-Host ('Switch: ' + $SwitchName)
  Write-Host ''
  Write-Host 'Manual next steps (not automated):'
  Write-Host '  1. Start the VM and install Windows Server evaluation with Desktop Experience.'
  Write-Host '  2. Activate the evaluation over the internet within 10 days; do not bypass activation.'
  Write-Host '  3. Install integration services/updates, set a lab-only administrator password, then shut down.'
  Write-Host '  4. Take a checkpoint named clean-os before installing TSplus or NetPlus.'
  Write-Host '  5. Run provision-reference.ps1 or provision-netplus.ps1 with -Confirm.'
  if ($Start) {
    Start-VM -Name $VmName | Out-Null
    Write-Host ("Started '{0}' (installation media attached)." -f $VmName)
  } else {
    Write-Host 'The VM was created but NOT started.'
  }
  exit 0
} catch {
  Write-Error ("provision.ps1 failed: {0}" -f $_.Exception.Message)
  exit 1
}
