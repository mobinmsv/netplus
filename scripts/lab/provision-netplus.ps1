#requires -Version 5.1
<#
.SYNOPSIS
Clone the base lab VM into a NetPlus host-agent test VM (idempotent).

.DESCRIPTION
Requires an existing, powered-off NP-LAB-BASE VM with Windows installed.
Creates a differencing-disk clone and a pre-agent checkpoint. It does not
install Node, copy the repository, create an enrollment token or start the
agent. Those steps are printed as exact manual actions because they require
guest credentials and a one-time secret.

The control plane currently binds 127.0.0.1 by default. A VM agent on the
Default Switch cannot reach that listener. Use -RequireControlPlane to make
that a hard blocker. By default the script discovers the Default Switch host
address and prints it; follow the operator instructions to bind the API to that
address (or 0.0.0.0) and add a narrowly scoped firewall rule.

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision-netplus.ps1 -Confirm
#>
[CmdletBinding()]
param(
  [switch]$Confirm,
  [string]$LabRoot = 'D:\NetPlusLab',
  [string]$BaseVmName = 'NP-LAB-BASE',
  [string]$VmName = 'NP-LAB-NETPLUS',
  [string]$VmPrefix = 'NP-LAB-',
  [string]$SwitchName = 'Default Switch',
  [int]$MemoryStartupGB = 3,
  [int]$MemoryMinimumGB = 2,
  [int]$MemoryMaximumGB = 4,
  [int]$Vcpu = 2,
  [string]$ControlPlaneUrl = '',
  [switch]$RequireControlPlane,
  [switch]$Force,
  [switch]$Start
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptDir '_common.ps1')

if (-not $Confirm) {
  Write-Host 'REFUSED: provision-netplus.ps1 can create a differencing VHDX and a Hyper-V VM.' -ForegroundColor Red
  Write-Host 'Re-run with -Confirm after reviewing preflight.ps1. No changes were made.'
  exit 2
}

try {
  Assert-LabPathSafe -Path $LabRoot
  if (-not $VmName.StartsWith($VmPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "VM name '$VmName' is outside the lab prefix '$VmPrefix'."
  }
  if ($VmName -eq $BaseVmName) { throw 'NetPlus VM name must differ from the base VM name.' }
  if (-not $BaseVmName.StartsWith($VmPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Base VM name '$BaseVmName' is outside the lab prefix '$VmPrefix'."
  }
  if (-not $ControlPlaneUrl) {
    $switchHostAddress = Get-LabSwitchHostAddress -SwitchName $SwitchName
    if (-not $switchHostAddress) {
      throw "Cannot determine the host address on switch '$SwitchName'. Supply -ControlPlaneUrl explicitly."
    }
    $ControlPlaneUrl = "http://${switchHostAddress}:8080"
  }
  $controlUri = $null
  if (-not [Uri]::TryCreate($ControlPlaneUrl, [UriKind]::Absolute, [ref]$controlUri)) {
    throw "ControlPlaneUrl '$ControlPlaneUrl' is not an absolute URI."
  }
  if ($controlUri.Scheme -notin @('http', 'https')) {
    throw "ControlPlaneUrl '$ControlPlaneUrl' must use http or https."
  }

  $minimumMemoryGB = if ($Start) { 2.5 } else { 1.0 }
  $report = Get-LabPrereqReport `
    -LabRoot $LabRoot `
    -SwitchName $SwitchName `
    -MinimumFreeDiskGB 15 `
    -MinimumFreeMemoryGB $minimumMemoryGB `
    -RequireWindowsIso:$false `
    -RequireApiReachability:$RequireControlPlane
  if (-not $report.Ready) {
    Write-LabReport -Report $report
    Write-Host 'REFUSED: fix the blockers above. No NetPlus VM was created.' -ForegroundColor Red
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

  $vmPath = Join-Path $LabRoot 'vms'
  $diffPath = Join-Path $LabRoot (Join-Path 'vhdx' ($VmName + '.vhdx'))
  $existing = Get-LabVM -Name $VmName
  if ($existing) {
    Write-Host ("NetPlus VM '{0}' already exists (state={1})." -f $VmName, $existing.State) -ForegroundColor Yellow
    if (-not $Force) {
      Write-Host 'No changes requested. Use -Force to re-apply memory/CPU settings (VM must be Off).'
      Write-Host 'Next: install Node 22, enroll the agent with a one-time token, and verify the session from the portal.'
      exit 0
    }
    if ($existing.State -ne 'Off') {
      throw "NetPlus VM '$VmName' is '$($existing.State)'. Stop it before applying -Force changes."
    }
    Set-VM -Name $VmName -ProcessorCount $Vcpu -DynamicMemory `
      -MemoryMinimumBytes ([int64]$MemoryMinimumGB * 1GB) `
      -MemoryMaximumBytes ([int64]$MemoryMaximumGB * 1GB) `
      -MemoryStartupBytes ([int64]$MemoryStartupGB * 1GB) `
      -AutomaticStartAction Nothing -AutomaticStopAction ShutDown | Out-Null
    $snapshot = Get-VMSnapshot -VMName $VmName -Name 'pre-agent' -ErrorAction SilentlyContinue
    if (-not $snapshot) {
      Checkpoint-VM -VMName $VmName -SnapshotName 'pre-agent' | Out-Null
      Write-Host "Created checkpoint 'pre-agent'."
    }
    Write-Host 'Existing NetPlus VM settings re-applied. It was not started.' -ForegroundColor Green
    if ($Start) {
      if ($existing.State -ne 'Running') { Start-VM -Name $VmName | Out-Null }
      Write-Host "Started '$VmName'."
    }
    exit 0
  }

  if (Test-Path -LiteralPath $diffPath) {
    throw "Orphaned differencing VHDX exists at '$diffPath' but VM '$VmName' does not. Inspect it manually; refusing to overwrite it."
  }

  Write-Host ("Cloning base '{0}' to NetPlus VM '{1}'..." -f $BaseVmName, $VmName)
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
    $secureBoot = [string]$baseFirmware.SecureBoot
    if ($secureBoot -eq 'On') {
      Set-VMFirmware -VMName $VmName -EnableSecureBoot On -SecureBootTemplate ([string]$baseFirmware.SecureBootTemplate) -ErrorAction Stop | Out-Null
    } else {
      Set-VMFirmware -VMName $VmName -EnableSecureBoot Off -ErrorAction Stop | Out-Null
    }
  } catch {
    Set-VMFirmware -VMName $VmName -EnableSecureBoot On -SecureBootTemplate MicrosoftWindows -ErrorAction Stop | Out-Null
  }

  Checkpoint-VM -VMName $VmName -SnapshotName 'pre-agent' | Out-Null
  Set-VM -Name $VmName -Notes ('NetPlus host-agent lab VM. Control plane: ' + $ControlPlaneUrl) | Out-Null
  Set-LabStateEntry -LabRoot $LabRoot -Name $VmName -Entry @{
    name = $VmName; role = 'netplus-agent'; parentVhd = $baseVhd; vhd = $diffPath; switch = $SwitchName
    memoryStartupGB = $MemoryStartupGB; vcpu = $Vcpu; controlPlaneUrl = $ControlPlaneUrl
    createdAt = (Get-Date).ToString('o')
  }

  Write-Host ''
  Write-Host ("CREATED: {0}" -f $VmName) -ForegroundColor Green
  Write-Host ("Differencing VHDX: {0}" -f $diffPath)
  Write-Host ("Control plane URL from guest: {0}" -f $ControlPlaneUrl)
  Write-Host ''
  Write-Host 'Control-plane reachability (must be done by an approved operator; not automated):'
  Write-Host '  - Current API default is HOST=127.0.0.1. A guest cannot reach loopback on the host.'
  Write-Host ("  - Preferred: set HOST={0} (the {1} host address) or HOST=0.0.0.0 in the API environment." -f $controlUri.Host, $SwitchName)
  Write-Host '  - Restrict inbound TCP 8080 to the Default Switch subnet only, for example:'
  Write-Host ("      Get-NetIPAddress -IPAddress {0} | Select-Object IPAddress,PrefixLength" -f $controlUri.Host)
  Write-Host '      New-NetFirewallRule -DisplayName "NetPlus Lab API (Default Switch)" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8080 -RemoteAddress <default-switch-subnet> -Profile Private'
  Write-Host '  - Confirm the Default Switch network category first with: Get-NetConnectionProfile'
  Write-Host '  - Never expose port 8080 to Wi-Fi, the internet or an untrusted network.'
  Write-Host ''
  Write-Host 'Manual guest steps (not automated):'
  Write-Host '  1. Start the VM, install Node.js 22 LTS and Git from official sources.'
  Write-Host '  2. Copy/build the NetPlus repository or host-agent artifact through an approved channel.'
  Write-Host '  3. In Admin -> Hosts create a one-time enrollment token; never paste it into logs or chat.'
  Write-Host ('  4. Run the agent with --server {0} --token <ONE_TIME_TOKEN> --name {1} --config C:\NetPlus\agent.json --allow-http' -f $ControlPlaneUrl, $VmName)
  Write-Host '     --allow-http is only for the private Default Switch lab; use HTTPS outside this lab.'
  Write-Host '  5. Open a session from the host browser and capture evidence in docs/WINDOWS_ACCEPTANCE_EVIDENCE.md.'
  if ($Start) {
    Start-VM -Name $VmName | Out-Null
    Write-Host ("Started '{0}'." -f $VmName)
  } else {
    Write-Host 'The NetPlus VM was created but NOT started.'
  }
  exit 0
} catch {
  Write-Error ("provision-netplus.ps1 failed: {0}" -f $_.Exception.Message)
  exit 1
}
