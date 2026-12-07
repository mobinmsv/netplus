#requires -Version 5.1
<#
.SYNOPSIS
  Run the NetPlus host-agent MSI lifecycle matrix on the Hyper-V lab VM.

.DESCRIPTION
  Installs the 0.1.0 MSI, writes a generated service-XML sentinel, reboots,
  verifies survival, upgrades to 0.1.1, repairs a deleted node.exe, and
  uninstalls. Each step is asserted; the script exits non-zero if any required
  step fails. A preflight refuses a dirty VM unless -Clean is supplied.

  Evaluation safety:
  - This script only reboots the guest; it never restores a snapshot.
  - Do not restore the lab `clean-os` checkpoint: it predates the first RDP
    logon and would reset evaluation grace state. Do not open new RDP sessions
    to re-prove two-session capability.
  - No activation, CAL, termsrv or licensing bypass is used.

.PARAMETER Clean
  Uninstall any existing NetPlus Host Agent product, delete the service and
  remove the install/ProgramData trees before the matrix. Lab VM only.

.PARAMETER EvidencePath
  Host JSON output path. Defaults to
  .data/windows-lab/evidence/phase4-msi-matrix-<timestamp>.json.
#>
param(
  [string]$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [string]$VMName = 'NP-LAB-BASE',
  [string]$Msi010 = '',
  [string]$Msi011 = '',
  [string]$EvidencePath = '',
  [string]$GuestAdminUser = '.\Administrator',
  [string]$PasswordFile = '',
  [switch]$Clean
)

$ErrorActionPreference = 'Stop'
if (-not $Msi010) { $Msi010 = Join-Path $RepoRoot '.data\installer-build\NetPlus-Host-Agent-phase3-0.1.0-x64.msi' }
if (-not $Msi011) { $Msi011 = Join-Path $RepoRoot '.data\installer-build\NetPlus-Host-Agent-phase3-0.1.1-x64.msi' }
if (-not $PasswordFile) { $PasswordFile = Join-Path $RepoRoot '.data\windows-lab\admin-password.txt' }
if (-not $EvidencePath) {
  $EvidencePath = Join-Path $RepoRoot ('.data\windows-lab\evidence\phase4-msi-matrix-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.json')
}
$EvidencePath = [IO.Path]::GetFullPath($EvidencePath)
$evidenceDir = Split-Path -Parent $EvidencePath
New-Item -ItemType Directory -Force -Path $evidenceDir | Out-Null

foreach ($path in @($Msi010, $Msi011, $PasswordFile)) {
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Missing required file: $path" }
}
$plain = (Get-Content -LiteralPath $PasswordFile -Raw).TrimEnd("`r", "`n")
$sec = ConvertTo-SecureString $plain -AsPlainText -Force
$cred = New-Object System.Management.Automation.PSCredential($GuestAdminUser, $sec)

$evidence = [ordered]@{
  startedAt      = (Get-Date).ToUniversalTime().ToString('o')
  host           = $env:COMPUTERNAME
  vm             = $VMName
  msi010         = (Get-FileHash -LiteralPath $Msi010 -Algorithm SHA256).Hash.ToLowerInvariant()
  msi011         = (Get-FileHash -LiteralPath $Msi011 -Algorithm SHA256).Hash.ToLowerInvariant()
  cleanRequested = [bool]$Clean
  steps          = @()
  ok             = $false
}
$script:failed = $false

function Add-Step([string]$name, [bool]$ok, [string]$detail) {
  $script:evidence.steps += [ordered]@{ name = $name; ok = $ok; detail = $detail; at = (Get-Date).ToUniversalTime().ToString('o') }
  if (-not $ok) { $script:failed = $true }
  $tag = if ($ok) { 'PASS' } else { 'FAIL' }
  Write-Output ("[$tag] {0}: {1}" -f $name, $detail)
}

$s = $null
$deadline = (Get-Date).AddMinutes(3)
while (-not $s -and (Get-Date) -lt $deadline) {
  try { $s = New-PSSession -VMName $VMName -Credential $cred -ErrorAction Stop }
  catch { Start-Sleep -Seconds 5 }
}
if (-not $s) { throw 'PowerShell Direct session not ready' }

try {
  $pre = Invoke-Command -Session $s -ScriptBlock {
    $svc = Get-Service NetPlusHostAgent -ErrorAction SilentlyContinue
    $arp = @(Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
      ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
      Where-Object { $_.DisplayName -like 'NetPlus Host Agent*' } |
      Select-Object DisplayName, DisplayVersion, PSChildName)
    [ordered]@{
      service     = [bool]$svc
      arp         = @($arp)
      installRoot = Test-Path 'C:\Program Files\NetPlus Host Agent'
      programData = Test-Path 'C:\ProgramData\NetPlusHostAgent'
      processes   = @(Get-Process NetPlusHostAgent,node -ErrorAction SilentlyContinue | Select-Object Id, ProcessName)
    }
  }
  $preClean = (-not $pre.service -and @($pre.arp).Count -eq 0 -and -not $pre.installRoot -and -not $pre.programData -and @($pre.processes).Count -eq 0)
  $evidence.preflight = $pre
  # A dirty preflight is expected when -Clean is supplied; the clean step is the gate.
  Add-Step 'preflight-clean' ($preClean -or [bool]$Clean) ("service={0} arp={1} root={2} programData={3} processes={4} cleanRequested={5}" -f $pre.service, @($pre.arp).Count, $pre.installRoot, $pre.programData, @($pre.processes).Count, [bool]$Clean)

  if (-not $preClean -and $Clean) {
    $cleanResult = Invoke-Command -Session $s -ScriptBlock {
      $arp = @(Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
        ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
        Where-Object { $_.DisplayName -like 'NetPlus Host Agent*' -and $_.PSChildName -match '^\{' } |
        Select-Object -ExpandProperty PSChildName -Unique)
      foreach ($code in $arp) {
        Start-Process msiexec.exe -ArgumentList "/x $code /qn /norestart" -Wait | Out-Null
      }
      & sc.exe delete NetPlusHostAgent 2>&1 | Out-Null
      Remove-Item -LiteralPath 'C:\Program Files\NetPlus Host Agent' -Recurse -Force -ErrorAction SilentlyContinue
      Remove-Item -LiteralPath 'C:\ProgramData\NetPlusHostAgent' -Recurse -Force -ErrorAction SilentlyContinue
      [ordered]@{
        uninstalled = @($arp)
        service     = [bool](Get-Service NetPlusHostAgent -ErrorAction SilentlyContinue)
        installRoot = Test-Path 'C:\Program Files\NetPlus Host Agent'
        programData = Test-Path 'C:\ProgramData\NetPlusHostAgent'
      }
    }
    $evidence.clean = $cleanResult
    $preClean = (-not $cleanResult.service -and -not $cleanResult.installRoot -and -not $cleanResult.programData)
    Add-Step 'clean-vm' $preClean ("uninstalled={0} service={1} root={2} programData={3}" -f (@($cleanResult.uninstalled) -join ','), $cleanResult.service, $cleanResult.installRoot, $cleanResult.programData)
  }
  if (-not $preClean) { throw 'VM is not clean; rerun with -Clean or clean it manually (never restore clean-os)' }

  Invoke-Command -Session $s -ScriptBlock { New-Item -ItemType Directory -Force -Path 'C:\NetPlusLab\phase4' | Out-Null }
  Copy-Item -ToSession $s -Path $Msi010 -Destination 'C:\NetPlusLab\phase4\agent-0.1.0.msi' -Force
  Copy-Item -ToSession $s -Path $Msi011 -Destination 'C:\NetPlusLab\phase4\agent-0.1.1.msi' -Force

  $install = Invoke-Command -Session $s -ScriptBlock {
    $p = Start-Process msiexec.exe -ArgumentList '/i C:\NetPlusLab\phase4\agent-0.1.0.msi /qn /norestart /l*v C:\NetPlusLab\phase4\install-010.log' -Wait -PassThru
    $svc = Get-Service NetPlusHostAgent -ErrorAction SilentlyContinue
    $root = 'C:\Program Files\NetPlus Host Agent'
    [ordered]@{
      exit               = $p.ExitCode
      serviceExists      = [bool]$svc
      serviceStatus      = if ($svc) { $svc.Status.ToString() } else { 'absent' }
      serviceStartType   = if ($svc) { $svc.StartType.ToString() } else { 'absent' }
      installRootExists  = Test-Path $root
      nodeExists         = Test-Path (Join-Path $root 'runtime\node\node.exe')
      distExists         = Test-Path (Join-Path $root 'host-agent\dist\index.js')
      programFilesX86    = Test-Path 'C:\Program Files (x86)\NetPlus Host Agent'
      msiSignature       = (Get-AuthenticodeSignature 'C:\NetPlusLab\phase4\agent-0.1.0.msi').Status.ToString()
    }
  }
  Add-Step 'install-010' ($install.exit -eq 0 -and $install.serviceExists -and $install.installRootExists -and $install.nodeExists -and $install.distExists -and -not $install.programFilesX86) ("exit={0} service={1}/{2}/{3} root={4} node={5} dist={6} x86={7} sig={8}" -f $install.exit, $install.serviceExists, $install.serviceStatus, $install.serviceStartType, $install.installRootExists, $install.nodeExists, $install.distExists, $install.programFilesX86, $install.msiSignature)

  $sentinel = Invoke-Command -Session $s -ScriptBlock {
    $xml = 'C:\Program Files\NetPlus Host Agent\service\NetPlusHostAgent.xml'
    Set-Content -LiteralPath $xml -Value '<!-- phase4 upgrade sentinel -->' -Encoding UTF8
    Test-Path -LiteralPath $xml
  }
  Add-Step 'create-generated-service-xml' ([bool]$sentinel) 'sentinel written before upgrade'
  if (-not $sentinel) { throw 'Could not write the service XML sentinel; refusing to continue' }

  Write-Output 'rebooting guest...'
  try { Invoke-Command -Session $s -ScriptBlock { Restart-Computer -Force } -ErrorAction SilentlyContinue } catch { }
  Remove-PSSession $s -ErrorAction SilentlyContinue
  $deadline = (Get-Date).AddMinutes(4)
  do { Start-Sleep -Seconds 5; $hb = (Get-VMIntegrationService -VMName $VMName -Name Heartbeat -ErrorAction SilentlyContinue).PrimaryStatusDescription } while ($hb -ne 'OK' -and (Get-Date) -lt $deadline)
  Start-Sleep -Seconds 20
  $ready = $false; $deadline = (Get-Date).AddMinutes(3)
  while (-not $ready -and (Get-Date) -lt $deadline) {
    try { $null = Invoke-Command -VMName $VMName -Credential $cred -ScriptBlock { $env:COMPUTERNAME } -ErrorAction Stop; $ready = $true } catch { Start-Sleep -Seconds 5 }
  }
  if (-not $ready) { throw 'PS Direct did not return after reboot' }
  $s = New-PSSession -VMName $VMName -Credential $cred -ErrorAction Stop

  $afterReboot = Invoke-Command -Session $s -ScriptBlock {
    $svc = Get-Service NetPlusHostAgent -ErrorAction SilentlyContinue
    [ordered]@{
      serviceExists = [bool]$svc
      serviceStatus = if ($svc) { $svc.Status.ToString() } else { 'absent' }
      fileExists    = Test-Path 'C:\Program Files\NetPlus Host Agent\host-agent\dist\index.js'
      xmlSentinel   = Test-Path 'C:\Program Files\NetPlus Host Agent\service\NetPlusHostAgent.xml'
    }
  }
  Add-Step 'reboot-survival' ($afterReboot.serviceExists -and $afterReboot.fileExists -and $afterReboot.xmlSentinel) ("service={0}/{1} file={2} xml={3}" -f $afterReboot.serviceExists, $afterReboot.serviceStatus, $afterReboot.fileExists, $afterReboot.xmlSentinel)

  $upgrade = Invoke-Command -Session $s -ScriptBlock {
    $p = Start-Process msiexec.exe -ArgumentList '/i C:\NetPlusLab\phase4\agent-0.1.1.msi /qn /norestart /l*v C:\NetPlusLab\phase4\upgrade-011.log' -Wait -PassThru
    $svc = Get-Service NetPlusHostAgent -ErrorAction SilentlyContinue
    $arp = @(Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
      ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
      Where-Object { $_.DisplayName -like 'NetPlus Host Agent*' })
    [ordered]@{
      exit             = $p.ExitCode
      serviceExists    = [bool]$svc
      serviceStartType = if ($svc) { $svc.StartType.ToString() } else { 'absent' }
      versions         = @($arp | ForEach-Object { [string]$_.DisplayVersion })
      xmlSentinel      = Test-Path 'C:\Program Files\NetPlus Host Agent\service\NetPlusHostAgent.xml'
      x86Root          = Test-Path 'C:\Program Files (x86)\NetPlus Host Agent'
    }
  }
  $upgradeOk = ($upgrade.exit -eq 0 -and $upgrade.serviceExists -and (@($upgrade.versions) -contains '0.1.1') -and $upgrade.xmlSentinel -and -not $upgrade.x86Root)
  Add-Step 'upgrade-011' $upgradeOk ("exit={0} service={1}/{2} versions={3} xml={4} x86={5}" -f $upgrade.exit, $upgrade.serviceExists, $upgrade.serviceStartType, (@($upgrade.versions) -join ','), $upgrade.xmlSentinel, $upgrade.x86Root)

  $repair = Invoke-Command -Session $s -ScriptBlock {
    $node = 'C:\Program Files\NetPlus Host Agent\runtime\node\node.exe'
    Remove-Item -LiteralPath $node -Force -ErrorAction SilentlyContinue
    $p = Start-Process msiexec.exe -ArgumentList '/i C:\NetPlusLab\phase4\agent-0.1.1.msi REINSTALL=ALL REINSTALLMODE=amus /qn /norestart /l*v C:\NetPlusLab\phase4\repair-011.log' -Wait -PassThru
    [ordered]@{ exit = $p.ExitCode; nodeRestored = Test-Path $node; serviceExists = [bool](Get-Service NetPlusHostAgent -ErrorAction SilentlyContinue) }
  }
  Add-Step 'repair-011' ($repair.exit -eq 0 -and $repair.nodeRestored -and $repair.serviceExists) ("exit={0} node={1} service={2}" -f $repair.exit, $repair.nodeRestored, $repair.serviceExists)

  $uninstall = Invoke-Command -Session $s -ScriptBlock {
    $code = @(Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
      ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
      Where-Object { $_.DisplayName -like 'NetPlus Host Agent*' -and $_.PSChildName -match '^\{' } |
      Select-Object -ExpandProperty PSChildName -Unique)[0]
    if (-not $code) { throw 'No NetPlus Host Agent ARP entry found before uninstall' }
    $p = Start-Process msiexec.exe -ArgumentList "/x $code /qn /norestart /l*v C:\NetPlusLab\phase4\uninstall-011.log" -Wait -PassThru
    $root = 'C:\Program Files\NetPlus Host Agent'
    $xml = Join-Path $root 'service\NetPlusHostAgent.xml'
    $residue = @(Get-ChildItem -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue)
    $productResidue = @($residue | Where-Object { $_.FullName -ne $xml -and $_.FullName -ne (Split-Path -Parent $xml) })
    [ordered]@{
      exit             = $p.ExitCode
      serviceExists    = [bool](Get-Service NetPlusHostAgent -ErrorAction SilentlyContinue)
      xmlSentinel      = Test-Path -LiteralPath $xml
      productResidue   = @($productResidue | Select-Object -First 20 -ExpandProperty FullName)
      residueCount     = $residue.Count
      programData      = Test-Path 'C:\ProgramData\NetPlusHostAgent'
      startMenu        = Test-Path 'C:\ProgramData\Microsoft\Windows\Start Menu\Programs\NetPlus Host Agent'
    }
  }
  $uninstallOk = ($uninstall.exit -eq 0 -and -not $uninstall.serviceExists -and $uninstall.xmlSentinel -and @($uninstall.productResidue).Count -eq 0 -and -not $uninstall.programData -and -not $uninstall.startMenu)
  Add-Step 'uninstall-011' $uninstallOk ("exit={0} service={1} xml={2} productResidue={3} residueCount={4} programData={5} startMenu={6}" -f $uninstall.exit, $uninstall.serviceExists, $uninstall.xmlSentinel, (@($uninstall.productResidue).Count), $uninstall.residueCount, $uninstall.programData, $uninstall.startMenu)

  $evidence.install = $install
  $evidence.afterReboot = $afterReboot
  $evidence.upgrade = $upgrade
  $evidence.repair = $repair
  $evidence.uninstall = $uninstall
} catch {
  $script:failed = $true
  $evidence.error = $_.Exception.Message
  Add-Step 'script-error' $false $_.Exception.Message
} finally {
  $evidence.completedAt = (Get-Date).ToUniversalTime().ToString('o')
  $evidence.ok = (-not $script:failed)
  ($evidence | ConvertTo-Json -Depth 8) | Set-Content -LiteralPath $EvidencePath -Encoding UTF8
  Remove-PSSession $s -ErrorAction SilentlyContinue
  Write-Output ('evidence=' + $EvidencePath)
  Write-Output ('ok=' + $evidence.ok)
}
if (-not $evidence.ok) { exit 1 }
