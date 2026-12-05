#requires -Version 5.1
<#
Shared, read-only helpers for the NetPlus Windows lab scripts.

This file only defines functions. It does not create, start, stop or delete
anything, and it does not enable Windows features or change firewall rules.

Safety model:
- Preflight is read-only.
- Every mutating script requires its own explicit -Confirm switch.
- Lab resources are restricted to a dedicated, non-system LabRoot.
- No script downloads Windows or bypasses activation/licensing.
#>

$script:NetPlusLabDefaults = [pscustomobject]@{
  LabRoot                    = 'D:\NetPlusLab'
  VmPrefix                   = 'NP-LAB-'
  BaseVmName                 = 'NP-LAB-BASE'
  ReferenceVmName            = 'NP-LAB-REFERENCE'
  NetPlusVmName              = 'NP-LAB-NETPLUS'
  SwitchName                 = 'Default Switch'
  MinimumFreeDiskGB          = 58
  MinimumFreeMemoryGB        = 2.5
  DefaultMemoryStartupGB     = 3
  DefaultMemoryMinimumGB     = 2
  DefaultMemoryMaximumGB     = 4
  DefaultVcpu                = 2
  DefaultDiskGB              = 50
  TsplusRemoteAccessSha256   = 'B731212FE1151CFFB54489D780DF338874AADCCD98AC5642EAF1A65F4ED47BC7'
  TsplusAdvancedSecSha256    = '33E781EB5F1A4EE34E71E888A83EF9D04BD2D4471AE70368F566049E6E524897'
  TsplusSignerContains       = 'CN=TSplus SAS'
  WindowsServer2022EvalUrl   = 'https://www.microsoft.com/en-us/evalcenter/download-windows-server-2022'
  WindowsServer2025EvalUrl   = 'https://www.microsoft.com/en-us/evalcenter/download-windows-server-2025'
  Windows11EnterpriseEvalUrl = 'https://www.microsoft.com/en-us/evalcenter/evaluate-windows-11-enterprise'
  WindowsServer2022EvalIsoName = 'SERVER_EVAL_x64FRE_en-us.iso'
  WindowsServer2022EvalIsoBytes = [int64]5044094976
  WindowsServer2022EvalIsoFwlink = 'https://go.microsoft.com/fwlink/p/?LinkID=2195280&clcid=0x409&culture=en-us&country=US'
  WindowsServer2022EvalIsoDirectUrl = 'https://software-static.download.prss.microsoft.com/sg/download/888969d5-f34g-4e03-ac9d-1f9786c66749/SERVER_EVAL_x64FRE_en-us.iso'
}

function Test-IsElevated {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-LabAccountFacts {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  $elevated = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  $tokenAdmin = [bool]($identity.Groups | Where-Object { $_.Value -eq 'S-1-5-32-544' })
  $tokenHyperV = [bool]($identity.Groups | Where-Object { $_.Value -eq 'S-1-5-32-578' })
  $accountAdmin = $false
  $accountHyperV = $false
  try {
    $adminMembers = @(Get-LocalGroup -SID 'S-1-5-32-544' -ErrorAction Stop | Get-LocalGroupMember -ErrorAction Stop)
    $accountAdmin = [bool]($adminMembers | Where-Object { $_.Name -eq $identity.Name })
  } catch { }
  try {
    $hyperVMembers = @(Get-LocalGroup -SID 'S-1-5-32-578' -ErrorAction Stop | Get-LocalGroupMember -ErrorAction Stop)
    $accountHyperV = [bool]($hyperVMembers | Where-Object { $_.Name -eq $identity.Name })
  } catch { }
  return [pscustomobject]@{
    Name                       = $identity.Name
    Elevated                   = $elevated
    TokenAdministrators        = $tokenAdmin
    TokenHyperVAdministrators  = $tokenHyperV
    AccountInAdministrators    = $accountAdmin
    AccountInHyperVAdmins      = $accountHyperV
  }
}

function Get-LabOptionalFeatureState {
  param([Parameter(Mandatory = $true)][string]$Name)
  try {
    $feature = Get-CimInstance -ClassName Win32_OptionalFeature -Filter "Name='$Name'" -ErrorAction Stop
    if (-not $feature) { return 'Unknown' }
    switch ([int]$feature.InstallState) {
      1 { return 'Enabled' }
      2 { return 'Disabled' }
      3 { return 'Absent' }
      4 { return 'Unknown' }
      default { return "Unknown($($feature.InstallState))" }
    }
  } catch {
    return 'QueryFailed'
  }
}

function Get-LabExistingAncestor {
  param([Parameter(Mandatory = $true)][string]$Path)
  $candidate = $Path
  while ($candidate -and -not (Test-Path -LiteralPath $candidate)) {
    $parent = Split-Path -Parent $candidate
    if (-not $parent -or $parent -eq $candidate) { break }
    $candidate = $parent
  }
  return $candidate
}

function Get-LabFreeSpaceGB {
  param([Parameter(Mandatory = $true)][string]$Path)
  try {
    $ancestor = Get-LabExistingAncestor -Path $Path
    if (-not $ancestor) { return $null }
    $resolved = (Resolve-Path -LiteralPath $ancestor -ErrorAction Stop).Path
    $root = [IO.Path]::GetPathRoot($resolved)
    if (-not $root) { return $null }
    $device = $root.TrimEnd('\')
    $disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$device'" -ErrorAction Stop
    if (-not $disk) { return $null }
    return [math]::Round(([double]$disk.FreeSpace / 1GB), 2)
  } catch {
    return $null
  }
}

function Get-LabFreeDriveLetter {
  param([string[]]$Candidates = @('S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'Q', 'R'))
  $used = @()
  try {
    $used = @(Get-Volume -ErrorAction Stop | Where-Object { $_.DriveLetter } | ForEach-Object { [string]$_.DriveLetter })
  } catch { }
  foreach ($candidate in $Candidates) {
    if ($used -notcontains $candidate) { return $candidate }
  }
  return $null
}

function Get-LabDiskMediaType {
  param([Parameter(Mandatory = $true)][string]$Path)
  try {
    $ancestor = Get-LabExistingAncestor -Path $Path
    if (-not $ancestor) { return 'Unknown' }
    $resolved = (Resolve-Path -LiteralPath $ancestor -ErrorAction Stop).Path
    $root = [IO.Path]::GetPathRoot($resolved).TrimEnd('\')
    $letter = $root.TrimEnd(':')
    if ($letter.Length -ne 1) { return 'Unknown' }
    $partition = Get-Partition -DriveLetter $letter -ErrorAction Stop | Select-Object -First 1
    if (-not $partition) { return 'Unknown' }
    $disk = Get-PhysicalDisk -ErrorAction Stop | Where-Object { $_.DeviceId -eq $partition.DiskNumber } | Select-Object -First 1
    if ($disk -and $disk.MediaType) { return [string]$disk.MediaType }
    return 'Unknown'
  } catch {
    return 'Unknown'
  }
}

function Test-LabPathSafe {
  param([Parameter(Mandatory = $true)][string]$Path)
  if ([string]::IsNullOrWhiteSpace($Path)) { return $false }
  if (-not [IO.Path]::IsPathRooted($Path)) { return $false }
  try { $full = [IO.Path]::GetFullPath($Path).TrimEnd('\') } catch { return $false }
  if ([string]::IsNullOrWhiteSpace($full)) { return $false }
  try { $root = [IO.Path]::GetPathRoot($full) } catch { return $false }
  if (-not $root) { return $false }
  if ($full -eq $root.TrimEnd('\')) { return $false }
  $blocked = @()
  foreach ($candidate in @($env:SystemRoot, $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:ProgramData)) {
    if ($candidate) {
      try { $blocked += [IO.Path]::GetFullPath($candidate).TrimEnd('\') } catch { }
    }
  }
  foreach ($blockedPath in $blocked) {
    if ($full -eq $blockedPath -or $full.StartsWith($blockedPath + '\', [StringComparison]::OrdinalIgnoreCase)) {
      return $false
    }
  }
  return $true
}

function Assert-LabPathSafe {
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not (Test-LabPathSafe -Path $Path)) {
    throw "Unsafe lab path '$Path'. Use a dedicated non-system directory such as D:\NetPlusLab."
  }
}

function Assert-LabVmSettings {
  param(
    [int]$MemoryStartupGB = 3,
    [int]$MemoryMinimumGB = 2,
    [int]$MemoryMaximumGB = 4,
    [int]$Vcpu = 2,
    [int]$DiskGB = 0,
    [double]$FreeDiskGB = -1
  )
  if ($Vcpu -lt 1 -or $Vcpu -gt 4) {
    throw "Vcpu=$Vcpu is outside the supported lab range 1..4 for this 4-thread host."
  }
  if ($MemoryMinimumGB -lt 1 -or $MemoryStartupGB -lt $MemoryMinimumGB -or $MemoryMaximumGB -lt $MemoryStartupGB) {
    throw "Invalid memory settings: startup=$MemoryStartupGB minimum=$MemoryMinimumGB maximum=$MemoryMaximumGB."
  }
  if ($MemoryMaximumGB -gt 6) {
    throw "MemoryMaximumGB=$MemoryMaximumGB leaves too little for the 7.93 GB host; maximum lab value is 6 GB."
  }
  if ($DiskGB -gt 0) {
    if ($DiskGB -lt 32) {
      throw "DiskGB=$DiskGB is below the 32 GB Windows Server minimum; use at least 50 GB for updates."
    }
    if ($FreeDiskGB -ge 0 -and $DiskGB -gt ($FreeDiskGB - 8)) {
      throw "DiskGB=$DiskGB is too large for ${FreeDiskGB} GB free on LabRoot; reserve at least 8 GB for media/checkpoints/updates."
    }
  }
}

function Test-LabPathUnderRoot {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Root
  )
  try {
    $full = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    $rootFull = [IO.Path]::GetFullPath($Root).TrimEnd('\')
    return ($full -eq $rootFull -or $full.StartsWith($rootFull + '\', [StringComparison]::OrdinalIgnoreCase))
  } catch {
    return $false
  }
}

function Get-LabVM {
  param([Parameter(Mandatory = $true)][string]$Name)
  try {
    return (Get-VM -Name $Name -ErrorAction Stop | Select-Object -First 1)
  } catch {
    return $null
  }
}

function Get-LabVMs {
  param([string]$VmPrefix = $script:NetPlusLabDefaults.VmPrefix)
  try {
    return @(Get-VM -ErrorAction Stop | Where-Object { $_.Name -like "$VmPrefix*" } | Sort-Object Name)
  } catch {
    return @()
  }
}

function Get-LabVMSwitchInfo {
  try {
    return @(Get-VMSwitch -ErrorAction Stop | Sort-Object Name)
  } catch {
    return @()
  }
}

function Get-LabSwitchHostAddress {
  param([Parameter(Mandatory = $true)][string]$SwitchName)
  try {
    $adapter = Get-NetAdapter -Name ("vEthernet ({0})" -f $SwitchName) -ErrorAction Stop | Select-Object -First 1
    if (-not $adapter) { return '' }
    $address = Get-NetIPAddress -InterfaceIndex $adapter.ifIndex -AddressFamily IPv4 -ErrorAction Stop |
      Where-Object { $_.IPAddress -notlike '169.254.*' } |
      Select-Object -First 1
    if ($address) { return [string]$address.IPAddress }
    return ''
  } catch {
    return ''
  }
}

function Get-LabVMHostInfo {
  try {
    return (Get-VMHost -ErrorAction Stop | Select-Object -First 1)
  } catch {
    return $null
  }
}

function Get-LabVMHardDiskPaths {
  param([Parameter(Mandatory = $true)][string]$Name)
  try {
    return @(Get-VMHardDiskDrive -VMName $Name -ErrorAction Stop | ForEach-Object { $_.Path })
  } catch {
    return @()
  }
}

function Test-WindowsIsoName {
  param([Parameter(Mandatory = $true)][string]$Name)
  return [bool]($Name -match '(?i)(server[ _-]?eval|winserv|windows[ _-]?server|windows[ _-]?11|win11|windows[ _-]?10|win10)')
}

function Get-LabMediaCandidates {
  param(
    [string]$LabRoot = $script:NetPlusLabDefaults.LabRoot,
    [string]$IsoPath = ''
  )
  $seen = @{}
  $results = New-Object System.Collections.Generic.List[object]
  $paths = New-Object System.Collections.Generic.List[string]
  if ($IsoPath) { $paths.Add($IsoPath) }
  $paths.Add((Join-Path $LabRoot 'media'))
  $paths.Add('D:\Downloads')
  $paths.Add('D:\ISOs')
  if ($env:USERPROFILE) { $paths.Add((Join-Path $env:USERPROFILE 'Downloads')) }
  $paths.Add('C:\Users\Public\Downloads')
  foreach ($candidate in $paths) {
    if (-not $candidate) { continue }
    if (Test-Path -LiteralPath $candidate -PathType Leaf) {
      $full = (Resolve-Path -LiteralPath $candidate -ErrorAction SilentlyContinue).Path
      if ($full -and -not $seen.ContainsKey($full)) {
        $seen[$full] = $true
        $results.Add((Get-Item -LiteralPath $full -ErrorAction SilentlyContinue))
      }
    } elseif (Test-Path -LiteralPath $candidate -PathType Container) {
      foreach ($file in @(Get-ChildItem -LiteralPath $candidate -File -Filter '*.iso' -ErrorAction SilentlyContinue)) {
        if (-not $seen.ContainsKey($file.FullName)) {
          $seen[$file.FullName] = $true
          $results.Add($file)
        }
      }
    }
  }
  return @($results | Where-Object { $_ } | Sort-Object FullName)
}

function Get-LabWindowsIso {
  param(
    [string]$LabRoot = $script:NetPlusLabDefaults.LabRoot,
    [string]$IsoPath = ''
  )
  $candidates = @(Get-LabMediaCandidates -LabRoot $LabRoot -IsoPath $IsoPath)
  $matches = @($candidates | Where-Object {
    $_.Length -ge 1GB -and (Test-WindowsIsoName -Name $_.Name)
  })
  return ($matches | Sort-Object Length -Descending | Select-Object -First 1)
}

function Get-LabFileSha256 {
  param([Parameter(Mandatory = $true)][string]$Path)
  try {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256 -ErrorAction Stop).Hash
  } catch {
    return $null
  }
}

function Add-LabCheck {
  param(
    [Parameter(Mandatory = $true)][AllowEmptyCollection()][System.Collections.Generic.List[object]]$Checks,
    [Parameter(Mandatory = $true)][string]$Id,
    [Parameter(Mandatory = $true)][ValidateSet('PASS', 'WARN', 'BLOCK', 'INFO')][string]$Status,
    [Parameter(Mandatory = $true)][string]$Detail
  )
  $Checks.Add([pscustomobject]@{
    Id     = $Id
    Status = $Status
    Detail = $Detail
  })
}

function Get-LabPrereqReport {
  param(
    [string]$LabRoot = $script:NetPlusLabDefaults.LabRoot,
    [string]$IsoPath = '',
    [string]$IsoSha256 = '',
    [string]$SwitchName = $script:NetPlusLabDefaults.SwitchName,
    [int]$MinimumFreeDiskGB = $script:NetPlusLabDefaults.MinimumFreeDiskGB,
    [double]$MinimumFreeMemoryGB = $script:NetPlusLabDefaults.MinimumFreeMemoryGB,
    [switch]$RequireWindowsIso,
    [switch]$RequireElevation,
    [switch]$RequireApiReachability,
    [switch]$HashMedia
  )

  $checks = New-Object System.Collections.Generic.List[object]
  $os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
  $computer = Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue
  $cpu = Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1
  $account = Get-LabAccountFacts
  $hyperVFeature = Get-LabOptionalFeatureState -Name 'Microsoft-Hyper-V-All'
  $hyperVHypervisor = Get-LabOptionalFeatureState -Name 'Microsoft-Hyper-V-Hypervisor'
  $hyperVManagement = Get-LabOptionalFeatureState -Name 'Microsoft-Hyper-V-Management-PowerShell'
  $sandboxFeature = Get-LabOptionalFeatureState -Name 'Containers-DisposableClientVM'
  $sandboxExe = Test-Path -LiteralPath 'C:\Windows\System32\WindowsSandbox.exe'
  $vmms = Get-Service -Name vmms -ErrorAction SilentlyContinue
  $vmHost = Get-LabVMHostInfo
  $vms = @(Get-LabVMs)
  $baseVm = @($vms | Where-Object { $_.Name -eq $script:NetPlusLabDefaults.BaseVmName }) | Select-Object -First 1
  $switches = @(Get-LabVMSwitchInfo)
  $switchHostAddress = Get-LabSwitchHostAddress -SwitchName $SwitchName
  $defaultSwitch = @($switches | Where-Object { $_.Name -eq $SwitchName }) | Select-Object -First 1
  $memoryTotalGB = $null
  $memoryFreeGB = $null
  if ($os) {
    $memoryTotalGB = [math]::Round(([double]$os.TotalVisibleMemorySize / 1MB), 2)
    $memoryFreeGB = [math]::Round(([double]$os.FreePhysicalMemory / 1MB), 2)
  }
  $diskFreeGB = Get-LabFreeSpaceGB -Path $LabRoot
  $diskMediaType = Get-LabDiskMediaType -Path $LabRoot
  $labPathSafe = Test-LabPathSafe -Path $LabRoot

  # Operating system
  if ($os) {
    Add-LabCheck -Checks $checks -Id 'LAB-OS-001' -Status 'PASS' -Detail ("{0} {1} build {2} ({3})" -f $os.Caption, $os.Version, $os.BuildNumber, $os.OSArchitecture)
    if ([int]$os.BuildNumber -lt 22621) {
      Add-LabCheck -Checks $checks -Id 'LAB-OS-002' -Status 'WARN' -Detail 'Host build is older than Windows 11 22H2; Windows Sandbox restart persistence and newer Hyper-V fixes are unavailable. Prefer Windows Server 2022 eval for the guest.'
    }
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-OS-001' -Status 'BLOCK' -Detail 'Could not query Win32_OperatingSystem.'
  }

  # Account / elevation
  Add-LabCheck -Checks $checks -Id 'LAB-PRIV-001' -Status 'INFO' -Detail ("Account={0}; elevated token={1}; account listed in Administrators={2}; token has Administrators SID={3}; token has Hyper-V Administrators SID={4}" -f $account.Name, $account.Elevated, $account.AccountInAdministrators, $account.TokenAdministrators, $account.TokenHyperVAdministrators)
  if ($RequireElevation -and -not $account.Elevated) {
    Add-LabCheck -Checks $checks -Id 'LAB-PRIV-002' -Status 'BLOCK' -Detail 'This action requires an elevated (UAC-approved) token. Host features, firewall rules and host services will not be changed non-interactively.'
  } elseif (-not $account.Elevated) {
    Add-LabCheck -Checks $checks -Id 'LAB-PRIV-002' -Status 'WARN' -Detail 'Current process is UAC-filtered. Hyper-V VM management may work through Hyper-V Administrators, but feature/firewall changes require an interactive elevated PowerShell session.'
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-PRIV-002' -Status 'PASS' -Detail 'Current process has an elevated administrator token.'
  }
  if ($account.TokenHyperVAdministrators -or $account.Elevated) {
    Add-LabCheck -Checks $checks -Id 'LAB-PRIV-003' -Status 'PASS' -Detail 'The current token can manage Hyper-V (member of Hyper-V Administrators or elevated).'
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-PRIV-003' -Status 'BLOCK' -Detail 'The current token is not in Hyper-V Administrators. Ask an administrator to add the account, then sign out and in; do not elevate silently.'
  }
  if ($account.Elevated) {
    Add-LabCheck -Checks $checks -Id 'LAB-PRIV-004' -Status 'PASS' -Detail 'Elevated token present: offline VHDX mount/partition/DISM apply is permitted.'
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-PRIV-004' -Status 'WARN' -Detail 'Offline image preparation needs an elevated token. This filtered token cannot mount the VHDX (Mount-VHD 0x80070522) or run DISM (error 740); open an elevated PowerShell after human UAC approval. No bypass is used.'
  }

  # Existing base VM / VHDX / snapshot readiness
  $baseVhdPath = Join-Path $LabRoot (Join-Path 'vhdx' ($script:NetPlusLabDefaults.BaseVmName + '.vhdx'))
  if (Test-Path -LiteralPath $baseVhdPath -PathType Leaf) {
    try {
      $baseVhd = Get-VHD -Path $baseVhdPath -ErrorAction Stop
      $baseVhdFile = Get-Item -LiteralPath $baseVhdPath -ErrorAction Stop
      Add-LabCheck -Checks $checks -Id 'LAB-IMG-001' -Status 'INFO' -Detail ("Base VHDX: {0}; virtual {1} GB; allocated {2} bytes; format {3}/{4}." -f $baseVhdPath, [math]::Round($baseVhd.Size / 1GB, 2), $baseVhdFile.Length, $baseVhd.VhdFormat, $baseVhd.VhdType)
    } catch {
      Add-LabCheck -Checks $checks -Id 'LAB-IMG-001' -Status 'WARN' -Detail ("Base VHDX exists but could not be read: {0}" -f $_.Exception.Message)
    }
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-IMG-001' -Status 'WARN' -Detail ("Base VHDX not found at {0}. Run provision.ps1 -Confirm first." -f $baseVhdPath)
  }
  if ($baseVm) {
    Add-LabCheck -Checks $checks -Id 'LAB-IMG-002' -Status 'INFO' -Detail ("Base VM '{0}' state={1}; generation={2}; {3} vCPU; startup {4} GB." -f $baseVm.Name, $baseVm.State, $baseVm.Generation, $baseVm.ProcessorCount, [math]::Round($baseVm.MemoryStartup / 1GB, 2))
    $cleanOs = Get-VMSnapshot -VMName $baseVm.Name -Name 'clean-os' -ErrorAction SilentlyContinue
    if ($cleanOs) {
      Add-LabCheck -Checks $checks -Id 'LAB-IMG-003' -Status 'PASS' -Detail ("The base VM has a clean-os checkpoint created {0}." -f $cleanOs.CreationTime)
    } else {
      Add-LabCheck -Checks $checks -Id 'LAB-IMG-003' -Status 'WARN' -Detail 'The base VM has no clean-os checkpoint. Windows/RDS is not installed or the first-boot snapshot has not been taken; lab-only VM acceptance is not ready.'
    }
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-IMG-002' -Status 'WARN' -Detail ("Base VM '{0}' not found." -f $script:NetPlusLabDefaults.BaseVmName)
    Add-LabCheck -Checks $checks -Id 'LAB-IMG-003' -Status 'WARN' -Detail 'No base VM, so no clean-os checkpoint exists.'
  }

  # Hyper-V
  if ($hyperVFeature -eq 'Enabled') {
    Add-LabCheck -Checks $checks -Id 'LAB-HV-001' -Status 'PASS' -Detail ("Microsoft-Hyper-V-All={0}; hypervisor={1}; management PowerShell={2}" -f $hyperVFeature, $hyperVHypervisor, $hyperVManagement)
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-HV-001' -Status 'BLOCK' -Detail ("Microsoft-Hyper-V-All is {0}. A human administrator must enable it and reboot: Enable-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V-All -All" -f $hyperVFeature)
  }
  if ($vmms -and $vmms.Status -eq 'Running') {
    Add-LabCheck -Checks $checks -Id 'LAB-HV-002' -Status 'PASS' -Detail 'Hyper-V Virtual Machine Management service (vmms) is Running.'
  } else {
    $statusText = if ($vmms) { [string]$vmms.Status } else { 'not found' }
    Add-LabCheck -Checks $checks -Id 'LAB-HV-002' -Status 'BLOCK' -Detail ("vmms is {0}. Start it only through an approved elevated action; these scripts do not start services." -f $statusText)
  }
  if (Get-Command Get-VM -ErrorAction SilentlyContinue) {
    Add-LabCheck -Checks $checks -Id 'LAB-HV-003' -Status 'PASS' -Detail 'Hyper-V PowerShell module is available.'
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-HV-003' -Status 'BLOCK' -Detail 'Hyper-V PowerShell module is not available. Enable Microsoft-Hyper-V-Management-PowerShell as an administrator.'
  }
  if ($vmHost) {
    Add-LabCheck -Checks $checks -Id 'LAB-HV-004' -Status 'PASS' -Detail ("Get-VMHost succeeded: {0}; VM path={1}; VHD path={2}" -f $vmHost.Name, $vmHost.VirtualMachinePath, $vmHost.VirtualHardDiskPath)
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-HV-004' -Status 'BLOCK' -Detail 'Get-VMHost failed. Confirm Hyper-V Administrators membership and that the Hyper-V service is healthy.'
  }
  Add-LabCheck -Checks $checks -Id 'LAB-HV-005' -Status 'INFO' -Detail ("Lab VMs={0}{1}" -f $vms.Count, $(if ($vms.Count -gt 0) { ': ' + (($vms | ForEach-Object { $_.Name }) -join ', ') } else { '' }))

  # Network switch
  if ($defaultSwitch) {
    Add-LabCheck -Checks $checks -Id 'LAB-NET-001' -Status 'PASS' -Detail ("Switch '{0}' exists ({1}). The scripts use this existing switch and never create or reconfigure switches." -f $SwitchName, $defaultSwitch.SwitchType)
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-NET-001' -Status 'BLOCK' -Detail ("Required switch '{0}' was not found. Use -SwitchName with an existing switch; these scripts do not create switches." -f $SwitchName)
  }
  Add-LabCheck -Checks $checks -Id 'LAB-NET-002' -Status 'INFO' -Detail ("Switches: {0}" -f (($switches | ForEach-Object { "$($_.Name):$($_.SwitchType)" }) -join '; '))
  if ($switchHostAddress) {
    Add-LabCheck -Checks $checks -Id 'LAB-NET-005' -Status 'INFO' -Detail ("Host address on '{0}' is {1}. This address is assigned by the switch and can change after reboot; re-check it before configuring a guest agent." -f $SwitchName, $switchHostAddress)
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-NET-005' -Status 'WARN' -Detail ("Could not determine the host IPv4 address on '{0}'. A guest will not reach a host service until the switch address is known." -f $SwitchName)
  }

  # Memory
  if ($memoryTotalGB -ne $null) {
    if ($memoryTotalGB -lt 8) {
      Add-LabCheck -Checks $checks -Id 'LAB-RES-001' -Status 'WARN' -Detail ("Total RAM {0} GB is below the 8 GB lab baseline. One small guest at a time only." -f $memoryTotalGB)
    } else {
      Add-LabCheck -Checks $checks -Id 'LAB-RES-001' -Status 'PASS' -Detail ("Total RAM {0} GB." -f $memoryTotalGB)
    }
    if ($memoryFreeGB -lt $MinimumFreeMemoryGB) {
      Add-LabCheck -Checks $checks -Id 'LAB-RES-002' -Status 'BLOCK' -Detail ("Free physical RAM {0} GB is below the {1} GB floor. Close Chrome, OpenCode, WSL and other large processes before creating or starting a VM." -f $memoryFreeGB, $MinimumFreeMemoryGB)
    } elseif ($memoryFreeGB -lt 3.5) {
      Add-LabCheck -Checks $checks -Id 'LAB-RES-002' -Status 'WARN' -Detail ("Free physical RAM {0} GB is tight for a 3 GB guest." -f $memoryFreeGB)
    } else {
      Add-LabCheck -Checks $checks -Id 'LAB-RES-002' -Status 'PASS' -Detail ("Free physical RAM {0} GB." -f $memoryFreeGB)
    }
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-RES-001' -Status 'BLOCK' -Detail 'Could not query host memory.'
  }

  # Disk / path
  if (-not $labPathSafe) {
    Add-LabCheck -Checks $checks -Id 'LAB-RES-003' -Status 'BLOCK' -Detail ("Unsafe LabRoot '{0}'. Use a dedicated non-system directory such as D:\NetPlusLab." -f $LabRoot)
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-RES-003' -Status 'PASS' -Detail ("LabRoot '{0}' is a dedicated non-system path." -f $LabRoot)
  }
  if ($diskFreeGB -eq $null) {
    Add-LabCheck -Checks $checks -Id 'LAB-RES-004' -Status 'BLOCK' -Detail ("Cannot determine free space for LabRoot '{0}'. Use a local fixed NTFS drive." -f $LabRoot)
  } elseif ($diskFreeGB -lt $MinimumFreeDiskGB) {
    Add-LabCheck -Checks $checks -Id 'LAB-RES-004' -Status 'BLOCK' -Detail ("LabRoot free space {0} GB is below the {1} GB floor. Free space before downloading media or creating a VM." -f $diskFreeGB, $MinimumFreeDiskGB)
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-RES-004' -Status 'PASS' -Detail ("LabRoot free space {0} GB (floor {1} GB)." -f $diskFreeGB, $MinimumFreeDiskGB)
  }
  if ($diskMediaType -eq 'HDD') {
    Add-LabCheck -Checks $checks -Id 'LAB-RES-005' -Status 'WARN' -Detail 'LabRoot is on a spinning HDD. VM boot/update I/O will be slow; do not use storage-sensitive results as a performance baseline.'
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-RES-005' -Status 'INFO' -Detail ("LabRoot media type: {0}" -f $diskMediaType)
  }

  # Media
  $selectedIso = $null
  if ($IsoPath) {
    if (-not (Test-Path -LiteralPath $IsoPath -PathType Leaf)) {
      Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-001' -Status 'BLOCK' -Detail ("ISO not found: {0}. Download official Microsoft evaluation media manually; these scripts never download multi-GB media." -f $IsoPath)
    } else {
      $explicitIso = Get-Item -LiteralPath $IsoPath -ErrorAction SilentlyContinue
      if (-not $explicitIso) {
        Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-001' -Status 'BLOCK' -Detail ("Cannot read ISO: {0}" -f $IsoPath)
      } elseif ($explicitIso.Extension -ne '.iso') {
        Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-002' -Status 'BLOCK' -Detail ("Media is not an ISO: {0}. This scaffold supports ISO installation media only." -f $explicitIso.FullName)
      } elseif ($explicitIso.Length -lt 1GB) {
        Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-002' -Status 'BLOCK' -Detail ("ISO is smaller than 1 GB: {0}" -f $explicitIso.FullName)
      } elseif (-not (Test-WindowsIsoName -Name $explicitIso.Name)) {
        Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-002' -Status 'BLOCK' -Detail ("ISO name does not look like Windows Server/Windows 11: {0}. This lab is Windows-only." -f $explicitIso.Name)
      } else {
        $selectedIso = $explicitIso
      }
    }
  }
  if (-not $selectedIso) {
    $selectedIso = Get-LabWindowsIso -LabRoot $LabRoot -IsoPath ''
  }
  if ($selectedIso) {
    Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-003' -Status 'PASS' -Detail ("Windows ISO: {0} ({1} GB)" -f $selectedIso.FullName, [math]::Round($selectedIso.Length / 1GB, 2))
    if ($IsoSha256) {
      $actualHash = Get-LabFileSha256 -Path $selectedIso.FullName
      if (-not $actualHash) {
        Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-004' -Status 'BLOCK' -Detail 'Could not compute the ISO SHA-256.'
      } elseif ($actualHash.ToUpperInvariant() -ne $IsoSha256.ToUpperInvariant()) {
        Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-004' -Status 'BLOCK' -Detail ("ISO SHA-256 mismatch. Expected {0}; actual {1}" -f $IsoSha256, $actualHash)
      } else {
        Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-004' -Status 'PASS' -Detail 'ISO SHA-256 matches the supplied value.'
      }
    } elseif ($HashMedia) {
      $actualHash = Get-LabFileSha256 -Path $selectedIso.FullName
      Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-004' -Status 'INFO' -Detail ("ISO SHA-256: {0}" -f $actualHash)
    } else {
      Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-004' -Status 'INFO' -Detail 'ISO hash not computed (use -HashMedia or -IsoSha256). Record it before use.'
    }
    if ($selectedIso.Name -ieq $script:NetPlusLabDefaults.WindowsServer2022EvalIsoName) {
      $expectedBytes = [int64]$script:NetPlusLabDefaults.WindowsServer2022EvalIsoBytes
      if ($selectedIso.Length -ne $expectedBytes) {
        Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-007' -Status 'BLOCK' -Detail ("Windows Server 2022 evaluation ISO size mismatch: expected {0} bytes, found {1}. A partial/corrupt download must not be used." -f $expectedBytes, $selectedIso.Length)
      } else {
        Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-007' -Status 'PASS' -Detail ("Windows Server 2022 evaluation ISO size matches the official {0} bytes." -f $expectedBytes)
      }
    }
    $verificationPath = $selectedIso.FullName + '.verification.json'
    if (Test-Path -LiteralPath $verificationPath -PathType Leaf) {
      try {
        $verification = Get-Content -LiteralPath $verificationPath -Raw -ErrorAction Stop | ConvertFrom-Json
        $recordedBytes = [int64]$verification.bytes
        if ($recordedBytes -ne $selectedIso.Length) {
          Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-008' -Status 'BLOCK' -Detail ("ISO verification record bytes ({0}) do not match the file ({1})." -f $recordedBytes, $selectedIso.Length)
        } else {
          Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-008' -Status 'PASS' -Detail ("ISO verification record matches the file size; recorded SHA-256 {0} (pass -HashMedia or -IsoSha256 to recompute/compare)." -f $verification.sha256)
        }
        if ($IsoSha256 -and $verification.sha256 -and (([string]$verification.sha256).ToUpperInvariant() -ne $IsoSha256.ToUpperInvariant())) {
          Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-009' -Status 'BLOCK' -Detail ("ISO verification record SHA-256 does not match the supplied -IsoSha256 value.")
        }
      } catch {
        Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-008' -Status 'WARN' -Detail ("ISO verification record exists but could not be parsed: {0}" -f $_.Exception.Message)
      }
    } else {
      Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-008' -Status 'WARN' -Detail 'No .verification.json record next to the ISO. Verify the SHA-256 before use.'
    }
  } elseif ($RequireWindowsIso) {
    Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-003' -Status 'BLOCK' -Detail ("No Windows Server/Windows 11 ISO found. Download official evaluation media manually from {0} or {1}; place it in {2}. Do not use the Arch Linux ISO." -f $script:NetPlusLabDefaults.WindowsServer2022EvalUrl, $script:NetPlusLabDefaults.WindowsServer2025EvalUrl, (Join-Path $LabRoot 'media'))
  } else {
    Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-003' -Status 'WARN' -Detail 'No Windows ISO found. VM creation will be blocked until media is supplied.'
  }
  $allIso = @(Get-LabMediaCandidates -LabRoot $LabRoot -IsoPath '')
  if ($allIso.Count -gt 0) {
    Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-005' -Status 'INFO' -Detail ("ISO files observed: {0}" -f (($allIso | ForEach-Object { "{0} ({1} GB)" -f $_.FullName, [math]::Round($_.Length / 1GB, 2) }) -join '; '))
  }
  $windowsIsoCandidates = @($allIso | Where-Object { $_.Length -ge 1GB -and (Test-WindowsIsoName -Name $_.Name) })
  if (-not $IsoPath -and $windowsIsoCandidates.Count -gt 1) {
    Add-LabCheck -Checks $checks -Id 'LAB-MEDIA-006' -Status 'WARN' -Detail ("Multiple Windows ISOs found ({0}); pass -IsoPath explicitly to provision.ps1 so the intended media is used." -f (($windowsIsoCandidates | ForEach-Object { $_.Name }) -join ', '))
  }

  # Windows Sandbox
  Add-LabCheck -Checks $checks -Id 'LAB-SANDBOX-001' -Status 'INFO' -Detail ("Windows Sandbox feature={0}. It is disposable, single-instance and unsuitable as a persistent TSplus/NetPlus lab; the scripts never enable it." -f $sandboxFeature)
  Add-LabCheck -Checks $checks -Id 'LAB-SANDBOX-002' -Status 'INFO' -Detail ("WindowsSandbox.exe present={0}. Even if present, Windows Sandbox is not a substitute for the Hyper-V lab." -f $sandboxExe)

  # Control-plane reachability for a VM agent
  $addresses = @()
  $listeners = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -eq 8080 })
  if ($listeners.Count -eq 0) {
    Add-LabCheck -Checks $checks -Id 'LAB-NET-003' -Status 'INFO' -Detail 'No process is listening on TCP 8080. Start the control plane before the NetPlus VM agent test.'
  } else {
    $addresses = @($listeners | ForEach-Object { $_.LocalAddress } | Sort-Object -Unique)
    $nonLoopback = @($addresses | Where-Object { $_ -ne '127.0.0.1' -and $_ -ne '::1' })
    Add-LabCheck -Checks $checks -Id 'LAB-NET-003' -Status 'INFO' -Detail ("TCP 8080 listeners: {0}" -f ($addresses -join ', '))
    if ($nonLoopback.Count -eq 0) {
      if ($RequireApiReachability) {
        Add-LabCheck -Checks $checks -Id 'LAB-NET-004' -Status 'BLOCK' -Detail ("TCP 8080 is loopback-only. A VM agent cannot reach it. Bind the API to the Default Switch host address ({0}) or 0.0.0.0 and allow inbound TCP 8080 from the Default Switch subnet only; this requires an approved elevated firewall change." -f $(if ($switchHostAddress) { $switchHostAddress } else { '<unknown>' }))
      } else {
        Add-LabCheck -Checks $checks -Id 'LAB-NET-004' -Status 'WARN' -Detail 'TCP 8080 is loopback-only; the NetPlus VM agent will not reach the host control plane until the listener/firewall is changed by an approved operator.'
      }
    } else {
      Add-LabCheck -Checks $checks -Id 'LAB-NET-004' -Status 'PASS' -Detail ("TCP 8080 has a non-loopback listener. Confirm the firewall allows only the Default Switch subnet (host address {0})." -f $(if ($switchHostAddress) { $switchHostAddress } else { '<unknown>' }))
    }
  }

  $blockers = @($checks | Where-Object { $_.Status -eq 'BLOCK' })
  $warnings = @($checks | Where-Object { $_.Status -eq 'WARN' })
  $facts = [pscustomobject]@{
    ComputerName       = $env:COMPUTERNAME
    CapturedAt         = (Get-Date).ToString('o')
    OS                 = if ($os) { $os.Caption } else { '' }
    Version            = if ($os) { $os.Version } else { '' }
    Build              = if ($os) { $os.BuildNumber } else { '' }
    CPU                = if ($cpu) { $cpu.Name } else { '' }
    MemoryTotalGB      = $memoryTotalGB
    MemoryFreeGB       = $memoryFreeGB
    LabRoot            = $LabRoot
    LabRootFreeGB      = $diskFreeGB
    LabRootMediaType   = $diskMediaType
    HyperVFeature      = $hyperVFeature
    HypervisorPresent  = if ($computer) { $computer.HypervisorPresent } else { $null }
    VmmsStatus         = if ($vmms) { [string]$vmms.Status } else { 'NotFound' }
    VMCount            = $vms.Count
    VMNames            = @($vms | ForEach-Object { $_.Name })
    BaseVmState        = if ($baseVm) { [string]$baseVm.State } else { '' }
    BaseVhdPath        = $baseVhdPath
    BaseVhdAllocatedBytes = if (Test-Path -LiteralPath $baseVhdPath -PathType Leaf) { (Get-Item -LiteralPath $baseVhdPath).Length } else { 0 }
    BaseVhdVirtualGB   = if ($baseVhd) { [math]::Round($baseVhd.Size / 1GB, 2) } else { 0 }
    HasCleanOs         = [bool]$(if ($baseVm) { Get-VMSnapshot -VMName $baseVm.Name -Name 'clean-os' -ErrorAction SilentlyContinue })
    Elevated           = $account.Elevated
    SwitchName         = $SwitchName
    Switches           = @($switches | ForEach-Object { "$($_.Name):$($_.SwitchType)" })
    SwitchHostAddress  = $switchHostAddress
    Account            = $account
    SandboxFeature     = $sandboxFeature
    SandboxExe         = $sandboxExe
    WindowsIso         = if ($selectedIso) { $selectedIso.FullName } else { '' }
    WindowsIsoBytes    = if ($selectedIso) { $selectedIso.Length } else { 0 }
    IsoFiles           = @($allIso | ForEach-Object { $_.FullName })
    ApiListeners       = @($addresses)
  }
  return [pscustomobject]@{
    Ready    = ($blockers.Count -eq 0)
    Checks   = $checks.ToArray()
    Blockers = $blockers
    Warnings = $warnings
    Facts    = $facts
  }
}

function Write-LabReport {
  param(
    [Parameter(Mandatory = $true)]$Report,
    [switch]$Json
  )
  if ($Json) {
    return ($Report | ConvertTo-Json -Depth 10)
  }
  $facts = $Report.Facts
  Write-Host ''
  Write-Host 'NetPlus Windows lab preflight' -ForegroundColor Cyan
  Write-Host ("Host: {0} | {1} {2} build {3}" -f $facts.ComputerName, $facts.OS, $facts.Version, $facts.Build)
  Write-Host ("CPU: {0} | RAM: {1} GB total, {2} GB free" -f $facts.CPU, $facts.MemoryTotalGB, $facts.MemoryFreeGB)
  Write-Host ("LabRoot: {0} | free {1} GB | media {2}" -f $facts.LabRoot, $facts.LabRootFreeGB, $facts.LabRootMediaType)
  Write-Host ("Hyper-V: feature={0} | vmms={1} | VMs={2}{3}" -f $facts.HyperVFeature, $facts.VmmsStatus, $facts.VMCount, $(if ($facts.VMCount -gt 0) { ' [' + ($facts.VMNames -join ', ') + ']' } else { '' }))
  Write-Host ("Switches: {0}" -f (($facts.Switches) -join '; '))
  if ($facts.SwitchHostAddress) {
    Write-Host ("Switch host address: {0}" -f $facts.SwitchHostAddress)
  }
  Write-Host ("Account: {0} | elevated={1} | Administrators={2} | Hyper-V Admins={3}" -f $facts.Account.Name, $facts.Account.Elevated, $facts.Account.AccountInAdministrators, $facts.Account.TokenHyperVAdministrators)
  Write-Host ("Windows ISO: {0}" -f $(if ($facts.WindowsIso) { $facts.WindowsIso } else { '<missing>'}))
  Write-Host ("Windows Sandbox: {0} | executable present={1}" -f $facts.SandboxFeature, $facts.SandboxExe)
  Write-Host ("TCP 8080 listeners: {0}" -f $(if ($facts.ApiListeners.Count -gt 0) { $facts.ApiListeners -join ', ' } else { '<none>'}))
  Write-Host ''
  foreach ($check in $Report.Checks) {
    $color = switch ($check.Status) {
      'PASS' { 'Green' }
      'WARN' { 'Yellow' }
      'BLOCK' { 'Red' }
      default { 'Gray' }
    }
    Write-Host ("[{0}] {1}: {2}" -f $check.Status, $check.Id, $check.Detail) -ForegroundColor $color
  }
  Write-Host ''
  if ($Report.Ready) {
    Write-Host 'RESULT: READY - no blocking prerequisites were found.' -ForegroundColor Green
  } else {
    Write-Host ("RESULT: BLOCKED - {0} blocker(s), {1} warning(s)." -f $Report.Blockers.Count, $Report.Warnings.Count) -ForegroundColor Red
    foreach ($blocker in $Report.Blockers) {
      Write-Host ("  BLOCK {0}: {1}" -f $blocker.Id, $blocker.Detail) -ForegroundColor Red
    }
  }
  Write-Host ''
}

function Set-LabStateEntry {
  param(
    [Parameter(Mandatory = $true)][string]$LabRoot,
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][hashtable]$Entry
  )
  $statePath = Join-Path $LabRoot 'lab-state.json'
  $state = $null
  if (Test-Path -LiteralPath $statePath) {
    try { $state = Get-Content -LiteralPath $statePath -Raw -ErrorAction Stop | ConvertFrom-Json } catch { $state = $null }
  }
  $entries = @()
  if ($state -and $state.vms) { $entries = @($state.vms) }
  $entries = @($entries | Where-Object { $_.name -ne $Name })
  $entries += [pscustomobject]$Entry
  $newState = [pscustomobject]@{
    schemaVersion = 1
    labRoot       = $LabRoot
    updatedAt     = (Get-Date).ToString('o')
    vms           = @($entries)
  }
  $newState | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $statePath -Encoding UTF8
}
