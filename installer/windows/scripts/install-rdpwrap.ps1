#requires -Version 5.1
<#
.SYNOPSIS
  Install, verify or remove RDP Wrapper Library on a Windows client host so
  NetPlus can host concurrent Remote Desktop sessions.

.DESCRIPTION
  RDP Wrapper Library is a third-party component that lets Windows 10/11
  client editions accept multiple concurrent RDP sessions. This script is
  idempotent and is invoked by configure-host-agent.ps1 and
  start-host-agent.ps1 during host setup. It requires Administrator.
  -Status only reads state and never changes the machine.
#>
[CmdletBinding()]
param(
  [switch]$Status,
  [switch]$Uninstall,
  [switch]$SkipIniUpdate,
  [switch]$NoRestart,
  [string]$InstallDir = '',
  [string]$PackagePath = '',
  [string]$PackageUrl = 'https://github.com/stascorp/rdpwrap/releases/download/v1.6.2/RDPWrap-v1.6.2.zip',
  [string]$ExpectedPackageSha256 = '',
  [string]$IniPath = '',
  [string]$IniUrl = 'https://raw.githubusercontent.com/asmtron/rdpwrap/master/res/rdpwrap.ini'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$StascorpPackageSha256 = '35a9481ddbed5177431a9ea4bd09468fe987797d7b1231d64942d17eb54ec269'
$BundledPackageSha256 = '34662a421555eb879d730ffaa845ecd7bd825a97ffb4f1fa0639f04ead91bd1e'
$BundledPackagePath = Join-Path $PSScriptRoot 'rdpwrap\RDPWrap-with-Autoupdate-v1.4.zip'

if ([string]::IsNullOrWhiteSpace($InstallDir)) {
  $InstallDir = Join-Path $env:ProgramFiles 'RDP Wrapper'
}
$InstallDir = [System.IO.Path]::GetFullPath($InstallDir).TrimEnd('\')

$TermServiceParametersKey = 'HKLM:\SYSTEM\CurrentControlSet\Services\TermService\Parameters'
$TerminalServerKey = 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server'
$LicensingCoreKey = Join-Path $TerminalServerKey 'Licensing Core'
$WinlogonKey = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
$AddInsKey = Join-Path $TerminalServerKey 'AddIns'
$ProductOptionsKey = 'HKLM:\SYSTEM\CurrentControlSet\Control\ProductOptions'
$CurrentVersionKey = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'

function Test-IsElevated {
  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Assert-Elevated {
  if (-not (Test-IsElevated)) { throw 'Run elevated (Administrator).' }
}

function Add-DefenderExclusion {
  if (-not (Get-Command Add-MpPreference -ErrorAction SilentlyContinue)) { return }
  try {
    $existing = @((Get-MpPreference -ErrorAction Stop).ExclusionPath)
    if ($existing -notcontains $InstallDir) {
      Add-MpPreference -ExclusionPath $InstallDir -ErrorAction Stop
      Write-Host ("Windows Defender exclusion added: " + $InstallDir)
    }
  } catch {
    Write-Host ('Could not add Windows Defender exclusion: ' + $_.Exception.Message) -ForegroundColor Yellow
  }
}

function Remove-DefenderExclusion {
  if (-not (Get-Command Remove-MpPreference -ErrorAction SilentlyContinue)) { return }
  try {
    $existing = @((Get-MpPreference -ErrorAction Stop).ExclusionPath)
    if ($existing -contains $InstallDir) {
      Remove-MpPreference -ExclusionPath $InstallDir -ErrorAction Stop
      Write-Host ("Windows Defender exclusion removed: " + $InstallDir)
    }
  } catch {
    Write-Host ('Could not remove Windows Defender exclusion: ' + $_.Exception.Message) -ForegroundColor Yellow
  }
}

function Test-IsClientOs {
  $value = (Get-ItemProperty -LiteralPath $ProductOptionsKey -Name ProductType -ErrorAction SilentlyContinue).ProductType
  return ($value -eq 'WinNT')
}

function Get-TermServiceVersion {
  try {
    $path = Join-Path $env:SystemRoot 'System32\termsrv.dll'
    $text = [string]([System.Diagnostics.FileVersionInfo]::GetVersionInfo($path)).FileVersion
    if ($text -match '(\d+\.\d+\.\d+\.\d+)') { return $Matches[1] }
  } catch { }
  return ''
}

function Get-BuildInfo {
  $cv = Get-ItemProperty -LiteralPath $CurrentVersionKey
  $build = [string]$cv.CurrentBuild
  $termsrvVersion = Get-TermServiceVersion
  $wrapperBuilds = @()
  if ($termsrvVersion -match '^\d+\.\d+\.(\d+)\.') { $wrapperBuilds += $Matches[1] }
  if ($build) { $wrapperBuilds += $build }
  return [ordered]@{
    Build = $build
    Ubr = if ($null -ne $cv.UBR) { [int]$cv.UBR } else { 0 }
    TermServiceVersion = $termsrvVersion
    WrapperBuilds = @($wrapperBuilds | Select-Object -Unique)
  }
}

function Test-IniHasBuild {
  param([string]$Text, [string[]]$Builds)
  foreach ($build in $Builds) {
    if ($Text -match ('\[10\.0\.' + [regex]::Escape([string]$build) + '\.')) { return $true }
  }
  return $false
}

function Get-TermServiceDll {
  try {
    $value = [string](Get-ItemProperty -LiteralPath $TermServiceParametersKey -Name ServiceDll -ErrorAction Stop).ServiceDll
    return [Environment]::ExpandEnvironmentVariables($value)
  } catch {
    return ''
  }
}

function Test-WrapperPath {
  param([string]$Path)
  return ($Path -match '(^|[\\/])rdpwrap\.dll$')
}

function Get-RdpWrapState {
  $serviceDll = Get-TermServiceDll
  $wrappedDll = if (Test-WrapperPath $serviceDll) { $serviceDll } else { Join-Path $InstallDir 'rdpwrap.dll' }
  $iniPath = Join-Path (Split-Path -Parent $wrappedDll) 'rdpwrap.ini'
  $service = Get-Service -Name TermService -ErrorAction SilentlyContinue
  $moduleLoaded = $null
  if (Test-IsElevated) {
    $moduleLoaded = $false
    $svc = Get-CimInstance Win32_Service -Filter "Name='TermService'" -ErrorAction SilentlyContinue
    if ($svc -and $svc.ProcessId) {
      try {
        $proc = Get-Process -Id $svc.ProcessId -ErrorAction Stop
        $moduleLoaded = [bool]($proc.Modules | Where-Object { $_.ModuleName -ieq 'rdpwrap.dll' })
      } catch { }
    }
  }
  $build = Get-BuildInfo
  $iniHasBuild = $false
  if (Test-Path -LiteralPath $iniPath -PathType Leaf) {
    $iniText = Get-Content -LiteralPath $iniPath -Raw -ErrorAction SilentlyContinue
    if ($iniText) {
      $iniHasBuild = Test-IniHasBuild -Text $iniText -Builds $build.WrapperBuilds
    }
  }
  return [ordered]@{
    serviceDll = $serviceDll
    serviceDllIsWrapper = (Test-WrapperPath $serviceDll)
    dllPath = $wrappedDll
    dllExists = (Test-Path -LiteralPath $wrappedDll -PathType Leaf)
    iniPath = $iniPath
    iniExists = (Test-Path -LiteralPath $iniPath -PathType Leaf)
    iniHasBuild = $iniHasBuild
    serviceStatus = if ($service) { [string]$service.Status } else { 'Missing' }
    moduleLoaded = $moduleLoaded
    build = [string]$build.Build
    ubr = [int]$build.Ubr
    termServiceVersion = [string]$build.TermServiceVersion
  }
}

function Show-RdpWrapState {
  param($State)
  Write-Host ('RDP Wrapper ServiceDll : ' + $State.serviceDll)
  Write-Host ('RDP Wrapper wrapperDll: ' + $State.serviceDllIsWrapper)
  Write-Host ('RDP Wrapper DLL        : ' + $State.dllPath + ' (' + $State.dllExists + ')')
  $versionText = 'build ' + $State.build + '.' + $State.ubr
  if ($State.termServiceVersion) { $versionText += ', termsrv ' + $State.termServiceVersion }
  Write-Host ('RDP Wrapper INI        : ' + $State.iniPath + ' (' + $State.iniExists + ', ' + $versionText + ' supported=' + $State.iniHasBuild + ')')
  $loadedText = if ($null -eq $State.moduleLoaded) { 'unknown (run elevated)' } else { [string]$State.moduleLoaded }
  Write-Host ('TermService            : ' + $State.serviceStatus + ', rdpwrap.dll loaded=' + $loadedText)
}

function Set-Tls12 {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
}

function Get-IniFile {
  param([string]$Destination, [string]$PackageIni)
  if (-not [string]::IsNullOrWhiteSpace($IniPath)) {
    if (-not (Test-Path -LiteralPath $IniPath -PathType Leaf)) { throw "RDP Wrapper INI not found: $IniPath" }
    Copy-Item -LiteralPath $IniPath -Destination $Destination -Force
    return
  }
  if (-not [string]::IsNullOrWhiteSpace($PackageIni) -and (Test-Path -LiteralPath $PackageIni -PathType Leaf)) {
    Copy-Item -LiteralPath $PackageIni -Destination $Destination -Force
    return
  }
  Set-Tls12
  Invoke-WebRequest -Uri $IniUrl -OutFile $Destination -UseBasicParsing -TimeoutSec 90
}

function Assert-IniForBuild {
  param([string]$Path, $Build)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "RDP Wrapper INI missing: $Path" }
  $text = Get-Content -LiteralPath $Path -Raw
  if ([string]::IsNullOrWhiteSpace($text) -or $text.Length -lt 1024) { throw 'RDP Wrapper INI is empty or truncated.' }
  if ($text -notmatch '\[SLPolicy\]') { throw 'RDP Wrapper INI has no [SLPolicy] section.' }
  if (Test-IniHasBuild -Text $text -Builds $Build.WrapperBuilds) { return $true }
  if ($text -match '(?m)^\[10\.0\.[0-9*]+\.autogen\]') {
    Write-Host ("RDP Wrapper INI has no explicit section for Windows build {0} (termsrv {1}); using autogen templates." -f $Build.Build, $Build.TermServiceVersion) -ForegroundColor Yellow
    return $false
  }
  throw ("RDP Wrapper INI does not support Windows build {0}.{1} (termsrv {2})." -f $Build.Build, $Build.Ubr, $Build.TermServiceVersion)
}

function Resolve-RdpWrapPackage {
  param([string]$ScratchRoot)

  $source = $PackagePath
  $expected = $ExpectedPackageSha256
  if ([string]::IsNullOrWhiteSpace($source) -and (Test-Path -LiteralPath $BundledPackagePath -PathType Leaf)) {
    $source = $BundledPackagePath
    if ([string]::IsNullOrWhiteSpace($expected)) { $expected = $BundledPackageSha256 }
  }
  if ([string]::IsNullOrWhiteSpace($source)) {
    $zip = Join-Path $ScratchRoot 'RDPWrap.zip'
    Set-Tls12
    Invoke-WebRequest -Uri $PackageUrl -OutFile $zip -UseBasicParsing -TimeoutSec 90
    if ([string]::IsNullOrWhiteSpace($expected) -and $PackageUrl -eq 'https://github.com/stascorp/rdpwrap/releases/download/v1.6.2/RDPWrap-v1.6.2.zip') {
      $expected = $StascorpPackageSha256
    }
    $source = $zip
  }

  if (-not (Test-Path -LiteralPath $source)) { throw "RDP Wrapper package not found: $source" }
  $item = Get-Item -LiteralPath $source
  if (-not $item.PSIsContainer -and -not [string]::IsNullOrWhiteSpace($expected)) {
    $actual = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $expected.ToLowerInvariant()) {
      throw ("RDP Wrapper package SHA-256 mismatch: {0}" -f $actual)
    }
  }
  if ($item.PSIsContainer) {
    $exe = Get-ChildItem -LiteralPath $item.FullName -Filter 'RDPWInst.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $exe) { throw "RDPWInst.exe not found under $source" }
    return $exe.FullName
  }
  if ($item.Extension -ieq '.exe') { return $item.FullName }

  $extract = Join-Path $ScratchRoot 'pkg'
  New-Item -ItemType Directory -Path $extract -Force | Out-Null
  Expand-Archive -LiteralPath $item.FullName -DestinationPath $extract -Force
  $exe = Get-ChildItem -LiteralPath $extract -Filter 'RDPWInst.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $exe) { throw "RDPWInst.exe not found in $source" }
  return $exe.FullName
}

function Invoke-RdpWrapAutoupdate {
  $bat = Join-Path $InstallDir 'autoupdate.bat'
  if (-not (Test-Path -LiteralPath $bat -PathType Leaf)) { return }
  Write-Host 'Generating RDP Wrapper INI entries for this Windows build (bundled autoupdate helper)...'
  $p = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\cmd.exe') -ArgumentList @('/c', ('"' + $bat + '" -nowaitnet')) -WorkingDirectory $InstallDir -WindowStyle Hidden -PassThru
  if (-not $p.WaitForExit(180000)) {
    try { $p.Kill() } catch { }
    Write-Host 'RDP Wrapper autoupdate timed out; continuing with the bundled INI.' -ForegroundColor Yellow
  } else {
    Write-Host ('RDP Wrapper autoupdate exit=' + $p.ExitCode)
  }
}

function Restart-TermService {
  if ($NoRestart) {
    Write-Host 'TermService restart skipped (-NoRestart); restart it to load RDP Wrapper.'
    return
  }
  Stop-Service -Name TermService -Force -ErrorAction Stop
  Start-Sleep -Seconds 1
  Start-Service -Name TermService -ErrorAction Stop
  $deadline = (Get-Date).AddSeconds(20)
  while ((Get-Date) -lt $deadline) {
    $svc = Get-Service -Name TermService -ErrorAction SilentlyContinue
    if ($svc -and $svc.Status -eq 'Running') { break }
    Start-Sleep -Seconds 1
  }
  Start-Sleep -Seconds 2
}

function Wait-WrapperModuleLoaded {
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline) {
    $svc = Get-CimInstance Win32_Service -Filter "Name='TermService'" -ErrorAction SilentlyContinue
    if ($svc -and $svc.ProcessId) {
      try {
        $proc = Get-Process -Id $svc.ProcessId -ErrorAction Stop
        if ($proc.Modules | Where-Object { $_.ModuleName -ieq 'rdpwrap.dll' }) { return $true }
      } catch { }
    }
    Start-Sleep -Seconds 1
  }
  return $false
}

function Ensure-RegKey {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { New-Item -Path $Path -Force | Out-Null }
}

function Set-RegValueIfNeeded {
  param([string]$Path, [string]$Name, $Value, [string]$Type = '')
  try {
    $existing = (Get-ItemProperty -LiteralPath $Path -Name $Name -ErrorAction Stop).$Name
    if ([string]$existing -eq [string]$Value) { return }
  } catch { }
  try {
    if ($Type) { Set-ItemProperty -LiteralPath $Path -Name $Name -Value $Value -Type $Type -ErrorAction Stop }
    else { Set-ItemProperty -LiteralPath $Path -Name $Name -Value $Value -ErrorAction Stop }
  } catch {
    try {
      $existing = (Get-ItemProperty -LiteralPath $Path -Name $Name -ErrorAction Stop).$Name
      if ([string]$existing -eq [string]$Value) { return }
    } catch { }
    throw
  }
}

function Set-RdpWrapperRegistry {
  $dll = Join-Path $InstallDir 'rdpwrap.dll'
  Set-RegValueIfNeeded -Path $TermServiceParametersKey -Name ServiceDll -Value $dll -Type ExpandString
  Set-RegValueIfNeeded -Path $TerminalServerKey -Name fDenyTSConnections -Value 0 -Type DWord
  Ensure-RegKey $LicensingCoreKey
  Set-RegValueIfNeeded -Path $LicensingCoreKey -Name EnableConcurrentSessions -Value 1 -Type DWord
  Set-RegValueIfNeeded -Path $WinlogonKey -Name AllowMultipleTSSessions -Value 1 -Type DWord
  Ensure-RegKey $AddInsKey
  $clipAddIn = Join-Path $AddInsKey 'Clip Redirector'
  Ensure-RegKey $clipAddIn
  Set-RegValueIfNeeded -Path $clipAddIn -Name Name -Value 'RDPClip'
  Set-RegValueIfNeeded -Path $clipAddIn -Name Type -Value 3 -Type DWord
  $dndAddIn = Join-Path $AddInsKey 'DND Redirector'
  Ensure-RegKey $dndAddIn
  Set-RegValueIfNeeded -Path $dndAddIn -Name Name -Value 'RDPDND'
  Set-RegValueIfNeeded -Path $dndAddIn -Name Type -Value 3 -Type DWord
  $dynamicAddIn = Join-Path $AddInsKey 'Dynamic VC'
  Ensure-RegKey $dynamicAddIn
  Set-RegValueIfNeeded -Path $dynamicAddIn -Name Type -Value 4294967295 -Type DWord
  $rule = & netsh.exe advfirewall firewall show rule name="Remote Desktop" 2>&1
  if ($LASTEXITCODE -ne 0) {
    & netsh.exe advfirewall firewall add rule name="Remote Desktop" dir=in protocol=tcp localport=3389 profile=any action=allow | Out-Null
  }
}

$scratch = Join-Path $env:TEMP ('netplus-rdpwrap-' + [Guid]::NewGuid().ToString('N'))
try {
  if ($Status) {
    $state = Get-RdpWrapState
    Show-RdpWrapState $state
    $ok = $state.serviceDllIsWrapper -and $state.dllExists -and $state.iniExists -and $state.iniHasBuild -and ($null -eq $state.moduleLoaded -or $state.moduleLoaded)
    if ($ok) { exit 0 } else { exit 1 }
  }

  if (-not (Test-IsClientOs)) {
    throw 'RDP Wrapper applies only to Windows 10/11 client editions (ProductType=WinNT).'
  }
  Assert-Elevated
  New-Item -ItemType Directory -Path $scratch -Force | Out-Null

  if ($Uninstall) {
    $exe = Join-Path $InstallDir 'RDPWInst.exe'
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
      $exe = Resolve-RdpWrapPackage -ScratchRoot $scratch
    }
    Write-Host 'Uninstalling RDP Wrapper Library...'
    $p = Start-Process -FilePath $exe -ArgumentList '-u' -WorkingDirectory (Split-Path -Parent $exe) -PassThru -Wait -NoNewWindow
    if ($p.ExitCode -ne 0) { throw "RDPWInst -u failed with exit code $($p.ExitCode)." }
    if (Test-WrapperPath (Get-TermServiceDll)) {
      Set-ItemProperty -LiteralPath $TermServiceParametersKey -Name ServiceDll -Value '%SystemRoot%\System32\termsrv.dll' -Type ExpandString
    }
    Remove-ItemProperty -LiteralPath $LicensingCoreKey -Name EnableConcurrentSessions -ErrorAction SilentlyContinue
    Remove-ItemProperty -LiteralPath $WinlogonKey -Name AllowMultipleTSSessions -ErrorAction SilentlyContinue
    Remove-DefenderExclusion
    Restart-TermService
    Write-Host 'RDP Wrapper uninstalled.'
    exit 0
  }

  $build = Get-BuildInfo
  $iniTemp = Join-Path $scratch 'rdpwrap.ini'
  $existingIni = Join-Path $InstallDir 'rdpwrap.ini'
  $iniNeedsAutogen = $false
  New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
  Add-DefenderExclusion
  $exe = Resolve-RdpWrapPackage -ScratchRoot $scratch
  $pkgDir = Split-Path -Parent $exe
  $pkgIni = Join-Path $pkgDir 'rdpwrap.ini'
  if (-not $SkipIniUpdate -or -not (Test-Path -LiteralPath $existingIni -PathType Leaf)) {
    Write-Host 'Preparing RDP Wrapper configuration...'
    Get-IniFile -Destination $iniTemp -PackageIni $pkgIni
    $iniNeedsAutogen = -not (Assert-IniForBuild -Path $iniTemp -Build $build)
  } elseif (Test-Path -LiteralPath $IniPath -PathType Leaf) {
    Copy-Item -LiteralPath $IniPath -Destination $iniTemp -Force
    $iniNeedsAutogen = -not (Assert-IniForBuild -Path $iniTemp -Build $build)
  } else {
    $iniNeedsAutogen = -not (Assert-IniForBuild -Path $existingIni -Build $build)
  }
  if ($pkgDir -ne $InstallDir) {
    Copy-Item -Path (Join-Path $pkgDir '*') -Destination $InstallDir -Recurse -Force
    $exe = Join-Path $InstallDir 'RDPWInst.exe'
  }
  $state = Get-RdpWrapState
  if (-not ($state.serviceDllIsWrapper -and $state.dllExists)) {
    Write-Host 'Installing RDP Wrapper Library...'
    $p = Start-Process -FilePath $exe -ArgumentList '-i' -WorkingDirectory $InstallDir -PassThru -Wait -NoNewWindow
    if ($p.ExitCode -ne 0) { throw "RDPWInst -i failed with exit code $($p.ExitCode)." }
    Start-Sleep -Seconds 2
  }

  $dllPath = Join-Path $InstallDir 'rdpwrap.dll'
  if (-not (Test-Path -LiteralPath $dllPath -PathType Leaf)) {
    throw "RDP Wrapper DLL was not installed at $dllPath"
  }
  if (Test-Path -LiteralPath $iniTemp -PathType Leaf) {
    Copy-Item -LiteralPath $iniTemp -Destination $existingIni -Force
  }
  if ($iniNeedsAutogen) { Invoke-RdpWrapAutoupdate }

  Set-RdpWrapperRegistry
  Restart-TermService
  if (-not $NoRestart) {
    $state = Get-RdpWrapState
    if (-not $state.serviceDllIsWrapper) { throw 'TermService ServiceDll does not point to rdpwrap.dll after install.' }
    if (-not (Wait-WrapperModuleLoaded)) {
      throw 'rdpwrap.dll did not load into the TermService process; RDP Wrapper is not active.'
    }
  }

  Write-Host 'RDP Wrapper is installed.' -ForegroundColor Green
  Show-RdpWrapState (Get-RdpWrapState)
  exit 0
}
catch {
  Write-Host ('RDP Wrapper error: ' + $_.Exception.Message) -ForegroundColor Red
  Write-Host ('RDP Wrapper error location: ' + $_.InvocationInfo.PositionMessage) -ForegroundColor Red
  exit 1
}
finally {
  if (Test-Path -LiteralPath $scratch) {
    Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue
  }
}
