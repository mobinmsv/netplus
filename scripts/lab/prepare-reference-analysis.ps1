#requires -Version 5.1
<#
.SYNOPSIS
Prepare the isolated TSplus reference-analysis VM and evidence checklist
(idempotent, fail-closed).

.DESCRIPTION
Requires an existing, powered-off NP-LAB-BASE VM with Windows installed. It
verifies the local official signed TSplus Remote Access bootstrapper by SHA-256
and Authenticode, delegates the differencing clone/checkpoint to
provision-reference.ps1, and writes a W-01..W-10 workflow checklist under the
lab evidence directory.

It does not execute Setup-TSplus.exe, activate a trial, enter a key, reset a
trial, patch licensing/session limits, or claim any TSplus parity. Install and
run TSplus manually inside the guest under the official trial terms (15 days,
max 5 users). Screenshots and results must be captured by a human.

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\prepare-reference-analysis.ps1 -Confirm

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\prepare-reference-analysis.ps1 `
  -Confirm -Start
#>
[CmdletBinding()]
param(
  [switch]$Confirm,
  [string]$LabRoot = 'D:\NetPlusLab',
  [string]$BaseVmName = 'NP-LAB-BASE',
  [string]$VmName = 'NP-LAB-REFERENCE',
  [string]$VmPrefix = 'NP-LAB-',
  [string]$SwitchName = 'Default Switch',
  [string]$TsplusInstaller = '',
  [string]$ExpectedSha256 = '',
  [switch]$Force,
  [switch]$Start
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptDir '_common.ps1')

if (-not $Confirm) {
  Write-Host 'REFUSED: prepare-reference-analysis.ps1 can create a differencing VHDX, a Hyper-V VM, a checkpoint and evidence files.' -ForegroundColor Red
  Write-Host 'Re-run with -Confirm after the base VM has Windows installed and is shut down. No changes were made.'
  exit 2
}

try {
  Assert-LabPathSafe -Path $LabRoot
  if ([string]::IsNullOrWhiteSpace($VmName) -or -not $VmName.StartsWith($VmPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "VM name '$VmName' is outside the lab prefix '$VmPrefix'."
  }
  if ($VmName -eq $BaseVmName) { throw 'Reference VM name must differ from the base VM name.' }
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
    Write-Host 'Install Windows Server evaluation, update it, shut down, and create the clean-os checkpoint before preparing the reference analysis VM.'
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

  $installer = $TsplusInstaller
  if (-not $installer) {
    $installer = Join-Path $scriptDir (Join-Path '..\..' 'research\reference-products\Setup-TSplus.exe')
  }
  if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) {
    Write-Host ("REFUSED: TSplus installer not found at '{0}'." -f $installer) -ForegroundColor Red
    Write-Host 'Supply -TsplusInstaller with the official signed Setup-TSplus.exe. Do not use a third-party mirror.'
    exit 2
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
  Write-Host ("Verified TSplus installer: {0}" -f $installer) -ForegroundColor Green
  Write-Host ("SHA-256: {0}" -f $actual)
  Write-Host ("Signer:  {0}" -f $signer)

  Write-Host ''
  Write-Host 'Delegating clone/checkpoint creation to provision-reference.ps1...'
  $childArgs = @{
    Confirm           = $true
    LabRoot           = $LabRoot
    BaseVmName        = $BaseVmName
    VmName            = $VmName
    VmPrefix          = $VmPrefix
    SwitchName        = $SwitchName
    TsplusInstaller   = $installer
    ExpectedSha256    = $actual
    Force             = $Force
    Start             = $Start
  }
  & (Join-Path $scriptDir 'provision-reference.ps1') @childArgs
  $childExit = $LASTEXITCODE
  if ($childExit -ne 0) {
    Write-Host ("provision-reference.ps1 returned exit code {0}. No ready reference VM is claimed." -f $childExit) -ForegroundColor Red
    exit $childExit
  }

  $evidenceDir = Join-Path $LabRoot (Join-Path 'evidence' 'reference')
  $checklistPath = Join-Path $evidenceDir 'WORKFLOW_CHECKLIST.md'
  if (-not (Test-Path -LiteralPath $evidenceDir -PathType Container)) {
    New-Item -ItemType Directory -Force -Path $evidenceDir | Out-Null
  }
  if ((Test-Path -LiteralPath $checklistPath -PathType Leaf) -and -not $Force) {
    Write-Host ("Workflow checklist already exists; not overwriting: {0}" -f $checklistPath)
  } else {
    $checklist = @'
# TSplus reference workflow checklist

Status: **NOT EXECUTED**. This is a preparation artifact. It is not evidence that
TSplus was installed or that its behavior was observed.

- Reference VM: `NP-LAB-REFERENCE`
- Installer (verified locally): official `Setup-TSplus.exe`
- Trial terms: 15 days, maximum 5 users; comply with the official evaluation
  terms. Do not reset trials, patch licensing or bypass session limits.
- Snapshot before install: `pre-tsplus`
- Snapshot after install: `tsplus-installed` (create manually)

## W-01 Installation and bootstrap
- [ ] Run `Setup-TSplus.exe` manually in the guest.
- [ ] Record every screen, default, prerequisite, reboot and installer decision.
- [ ] Verify OpenJDK 17 path and web server ports 80/443.
- [ ] Record service list, port map, registry/install paths (observable only).

## W-02 Users, groups and licensing
- [ ] Create synthetic local users/groups; test password policy, first-login change and lockout.
- [ ] Test the 5-user trial limit and concurrent-session behavior.
- [ ] Record licensing screens and do not bypass activation/limits.

## W-03 Application publishing and assignment
- [ ] Publish Notepad/Calculator/a line-of-business app; set icon, arguments and working directory.
- [ ] Assign one app to USER_A; two apps to USER_B via group; leave USER_C unassigned.
- [ ] Verify portal visibility, direct URL behavior, simultaneous sessions and taskbar/floating-panel modes.
- [ ] Verify assignment removal and active-session revocation semantics.

## W-04 HTML5/web portal connection
- [ ] Log in through the web portal; open full desktop and RemoteApp.
- [ ] Test clipboard, file transfer, printing, audio, mobile gestures, reconnect, language (fa/en), URL parameters and lockout.
- [ ] Record browser compatibility (Chrome/Edge/Firefox/Safari) and console/network architecture.

## W-05 RemoteApp/seamless behavior
- [ ] Open multiple apps; test popups/dialogs, taskbar integration, multi-monitor, shortcuts, local file dialogs and authorized shell-escape attempts.
- [ ] Record which apps are incompatible.

## W-06 Printing
- [ ] Print from a real application through Universal/Virtual Printer.
- [ ] Record PDF delivery, printer mapping, queue behavior, cleanup and audit.
- [ ] Record any signed-driver requirement.

## W-07 Farm/gateway
- [ ] Configure gateway + two application servers where feasible.
- [ ] Test load balancing, sticky sessions, logon ticket, server down, failover, reverse proxy and session monitoring.
- [ ] Do not claim live migration unless observed.

## W-08 Security configuration
- [ ] Test 2FA, web lockout, HTML5 security options, TLS/ciphers, mutual TLS, IP restrictions (if available) and audit logs.
- [ ] Test TSplus Advanced Security separately in its own isolated snapshot.

## W-09 Backup/restore and updates
- [ ] Export/import configuration; back up the database.
- [ ] Restore into a clean snapshot; test update and rollback.

## W-10 Performance baseline
- [ ] Use identical VM/hardware/network/resolution; measure RDP, TSplus HTML5 and NetPlus.
- [ ] Label results as HDD/8 GB functional evidence, not a credible benchmark.

## Evidence to capture

Screenshots, exact commands, ports, service list, logs, errors, timings and
before/after snapshots. Do not copy TSplus proprietary code or assets.

## Result

- Date:
- Tester:
- TSplus Remote Access version:
- Pass/fail per workflow:
- Unresolved gaps:
'@
    Set-Content -LiteralPath $checklistPath -Value $checklist -Encoding UTF8
    Write-Host ("Wrote workflow checklist: {0}" -f $checklistPath) -ForegroundColor Green
  }

  Write-Host ''
  Write-Host 'STATUS: reference VM prepared; TSplus was NOT installed or executed.' -ForegroundColor Yellow
  Write-Host 'B-01 runtime analysis remains BLOCKED until the workflows are actually run and evidence is recorded.'
  Write-Host ''
  Write-Host 'Manual next steps:' -ForegroundColor Cyan
  Write-Host '  1. Start the VM and log in with the lab-only administrator account.'
  Write-Host '  2. Transfer the verified Setup-TSplus.exe into the guest through an approved channel.'
  Write-Host '  3. Install TSplus manually under the official trial terms (15 days, max 5 users); do not bypass licensing.'
  Write-Host '  4. Reboot if required, then take the tsplus-installed checkpoint.'
  Write-Host '  5. Execute W-01..W-10 and record screenshots/commands/ports/services/errors.'
  exit 0
} catch {
  Write-Error ("prepare-reference-analysis.ps1 failed: {0}" -f $_.Exception.Message)
  exit 1
}
