#requires -Version 5.1
<#
.SYNOPSIS
Create the NetPlus base Windows lab VM from verified official evaluation media
(idempotent, fail-closed umbrella script).

.DESCRIPTION
This is the operator-facing entry point for provisioning the base Hyper-V VM.
It does not download media and does not install Windows. It:

  1. Requires -Confirm before any mutation.
  2. Requires an elevated token by default (Hyper-V Administrators may opt in
     explicitly with -AllowNonElevatedHyperVAdmin; no silent elevation).
  3. Requires an existing official Windows Server 2022 evaluation ISO and
     validates its size (and SHA-256 when supplied or recorded beside the ISO).
  4. Runs the read-only preflight and refuses if any blocker remains.
  5. Calls provision.ps1 to create the generation-2 VM, dynamic VHDX, DVD
     drive and existing Default Switch attachment.
  6. Prints the manual Windows installation steps and the exact VM state.

It never downloads media, enables Windows features, changes firewall rules,
starts/stops services, creates switches, enters a product key or bypasses
activation/licensing. The VM is not "ready" until Windows is installed,
boots and a clean-os checkpoint exists.

.EXAMPLE
# Read-only plan / refusal without -Confirm.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision-windows-lab.ps1

.EXAMPLE
# Create the VM after downloading/verifying the ISO and freeing memory.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision-windows-lab.ps1 `
  -Confirm -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso

.EXAMPLE
# Create and start the VM so the Windows setup ISO boots.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision-windows-lab.ps1 `
  -Confirm -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso -Start
#>
[CmdletBinding()]
param(
  [switch]$Confirm,
  [string]$LabRoot = 'D:\NetPlusLab',
  [string]$IsoPath = '',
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
  [switch]$AllowNonElevatedHyperVAdmin,
  [switch]$Force,
  [switch]$Start
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptDir '_common.ps1')

if (-not $Confirm) {
  Write-Host 'REFUSED: provision-windows-lab.ps1 can create lab directories, a VHDX and a Hyper-V VM.' -ForegroundColor Red
  Write-Host 'It does not download media and does not install Windows.'
  Write-Host 'Review preflight.ps1, download/verify the official ISO, then re-run with -Confirm.'
  Write-Host 'No changes were made.'
  exit 2
}

try {
  Assert-LabPathSafe -Path $LabRoot
  if ([string]::IsNullOrWhiteSpace($VmName) -or -not $VmName.StartsWith($VmPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "VM name '$VmName' is outside the lab prefix '$VmPrefix'. Refusing to touch non-lab VMs."
  }
  if ($VmName -eq $VmPrefix) { throw 'VM name must not be only the lab prefix.' }

  $account = Get-LabAccountFacts
  Write-Host ''
  Write-Host 'NetPlus Windows lab provisioning' -ForegroundColor Cyan
  Write-Host ("Account: {0} | elevated={1} | Administrators={2} | Hyper-V Admins={3}" -f $account.Name, $account.Elevated, $account.AccountInAdministrators, $account.TokenHyperVAdministrators)

  if (-not $account.Elevated) {
    if (-not $AllowNonElevatedHyperVAdmin) {
      Write-Host 'REFUSED: the current token is not elevated.' -ForegroundColor Red
      Write-Host 'This script requires an elevated (UAC-approved) PowerShell session by default.'
      Write-Host 'A Hyper-V Administrator may explicitly opt in with -AllowNonElevatedHyperVAdmin; no silent elevation is attempted.'
      exit 2
    }
    if (-not $account.TokenHyperVAdministrators) {
      Write-Host 'REFUSED: the current token is neither elevated nor a member of Hyper-V Administrators.' -ForegroundColor Red
      exit 2
    }
    Write-Host 'WARNING: running with a UAC-filtered Hyper-V Administrators token because -AllowNonElevatedHyperVAdmin was supplied.' -ForegroundColor Yellow
    Write-Host 'Host-level feature/firewall changes remain blocked; VM management is attempted through the Hyper-V role.'
  }

  $resolvedIso = $IsoPath
  if (-not $resolvedIso) {
    $candidate = Get-LabWindowsIso -LabRoot $LabRoot -IsoPath ''
    if ($candidate) { $resolvedIso = $candidate.FullName }
  }
  if (-not $resolvedIso -or -not (Test-Path -LiteralPath $resolvedIso -PathType Leaf)) {
    Write-Host 'REFUSED: no Windows Server/Windows 11 evaluation ISO was found.' -ForegroundColor Red
    Write-Host ("Expected path: {0}" -f (Join-Path $LabRoot (Join-Path 'media' $script:NetPlusLabDefaults.WindowsServer2022EvalIsoName)))
    Write-Host 'Download it from the official Microsoft page with:'
    Write-Host '  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\download-evaluation-media.ps1 -Confirm -HashMedia'
    Write-Host 'Do not use third-party mirrors or Windows 11 client media for this lab.'
    exit 2
  }
  $resolvedIso = (Resolve-Path -LiteralPath $resolvedIso).Path
  $isoItem = Get-Item -LiteralPath $resolvedIso
  if ($isoItem.Extension -ne '.iso' -or -not (Test-WindowsIsoName -Name $isoItem.Name)) {
    throw "'$resolvedIso' is not a Windows Server/Windows 11 ISO."
  }

  # Reuse a verification record produced by download-evaluation-media.ps1.
  $verificationPath = $resolvedIso + '.verification.json'
  if (-not $IsoSha256 -and (Test-Path -LiteralPath $verificationPath -PathType Leaf)) {
    try {
      $verification = Get-Content -LiteralPath $verificationPath -Raw -ErrorAction Stop | ConvertFrom-Json
      if ($verification.sha256) {
        $IsoSha256 = [string]$verification.sha256
        Write-Host ("Using recorded SHA-256 from {0}" -f $verificationPath)
      }
    } catch {
      Write-Host ("WARNING: could not read verification record '{0}': {1}" -f $verificationPath, $_.Exception.Message) -ForegroundColor Yellow
    }
  }

  $minimumMemoryGB = if ($Start) { 2.5 } else { 0.5 }
  $report = Get-LabPrereqReport `
    -LabRoot $LabRoot `
    -IsoPath $resolvedIso `
    -IsoSha256 $IsoSha256 `
    -SwitchName $SwitchName `
    -MinimumFreeDiskGB 58 `
    -MinimumFreeMemoryGB $minimumMemoryGB `
    -RequireWindowsIso `
    -RequireElevation:(-not $AllowNonElevatedHyperVAdmin) `
    -HashMedia:(-not [bool]$IsoSha256)
  if (-not $report.Ready) {
    Write-LabReport -Report $report
    Write-Host 'REFUSED: fix the blockers above. No lab directories or VMs were created.' -ForegroundColor Red
    Write-Host 'Memory blockers require closing applications; they are not bypassed by this script.'
    exit 2
  }
  Assert-LabVmSettings -MemoryStartupGB $MemoryStartupGB -MemoryMinimumGB $MemoryMinimumGB -MemoryMaximumGB $MemoryMaximumGB -Vcpu $Vcpu -DiskGB $DiskGB -FreeDiskGB ([double]$report.Facts.LabRootFreeGB)

  Write-Host ''
  Write-Host 'Preflight is READY. Creating the base VM through provision.ps1...' -ForegroundColor Green
  $provisionArgs = @{
    Confirm           = $true
    LabRoot           = $LabRoot
    IsoPath           = $resolvedIso
    IsoSha256         = $IsoSha256
    VmName            = $VmName
    VmPrefix          = $VmPrefix
    SwitchName        = $SwitchName
    MemoryStartupGB   = $MemoryStartupGB
    MemoryMinimumGB   = $MemoryMinimumGB
    MemoryMaximumGB   = $MemoryMaximumGB
    Vcpu              = $Vcpu
    DiskGB            = $DiskGB
    EnableVtpm        = $EnableVtpm
    DisableSecureBoot = $DisableSecureBoot
    Force             = $Force
    Start             = $Start
  }
  & (Join-Path $scriptDir 'provision.ps1') @provisionArgs
  $provisionExit = $LASTEXITCODE
  if ($provisionExit -ne 0) {
    Write-Host ("provision.ps1 returned exit code {0}. No ready lab is claimed." -f $provisionExit) -ForegroundColor Red
    exit $provisionExit
  }

  $vm = Get-LabVM -Name $VmName
  if (-not $vm) {
    Write-Host ("ERROR: provision.ps1 reported success but VM '{0}' was not found." -f $VmName) -ForegroundColor Red
    exit 1
  }

  Write-Host ''
  Write-Host 'VM state (verified after provisioning):' -ForegroundColor Cyan
  $vm | Select-Object Name, State, Generation, ProcessorCount, MemoryStartup, Path | Format-List
  $disks = @(Get-LabVMHardDiskPaths -Name $VmName)
  foreach ($disk in $disks) {
    if ($disk) {
      $diskItem = Get-Item -LiteralPath $disk -ErrorAction SilentlyContinue
      Write-Host ("VHDX: {0} ({1:N2} GB on disk)" -f $disk, $(if ($diskItem) { $diskItem.Length / 1GB } else { 0 }))
    }
  }
  $dvd = Get-VMDvdDrive -VMName $VmName -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($dvd) { Write-Host ("DVD:  {0}" -f $dvd.Path) }

  Write-Host ''
  Write-Host 'STATUS: VM CREATED, NOT A READY LAB.' -ForegroundColor Yellow
  Write-Host 'Windows is not installed and the VM has not booted into a usable guest.'
  Write-Host 'This script did not install Windows, activate anything or change host features/firewall rules.'
  Write-Host ''
  Write-Host 'Manual next steps:' -ForegroundColor Cyan
  Write-Host '  1. Start the VM (or re-run with -Start) and install Windows Server 2022 Evaluation with Desktop Experience.'
  Write-Host '  2. Activate the evaluation over the internet within 10 days; do not bypass activation or licensing.'
  Write-Host '  3. Install Hyper-V integration services/Windows updates, set a lab-only administrator password, shut down.'
  Write-Host '  4. Take a checkpoint named clean-os before installing TSplus or the NetPlus agent.'
  Write-Host '  5. Run prepare-reference-analysis.ps1 or prepare-isolation-tests.ps1 with -Confirm.'
  exit 0
} catch {
  Write-Error ("provision-windows-lab.ps1 failed: {0}" -f $_.Exception.Message)
  exit 1
}
