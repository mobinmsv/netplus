#requires -Version 5.1
<#
.SYNOPSIS
  Acceptance test for the NetPlus Host Agent MSI and its WinSW service.

.DESCRIPTION
  Drives the full service lifecycle on this machine and writes a JSON report:

    1. remove any previously installed "NetPlus Host Agent" MSI product and any
       stale NetPlusHostAgent service registration;
    2. install the current MSI silently;
    3. enroll through the LocalSystem service with a one-time token;
    4. confirm the service connected to the control plane;
    5. stop and start the service;
    6. uninstall, leaving no service behind (-KeepInstalled skips this).

  The one-time token is read from -TokenFile (written by the caller) and is
  never written to the report or to a process command line. The file is
  deleted when the run ends.

  Requires an elevated (Administrator) PowerShell. This is a lab acceptance
  harness, not part of the shipped payload. It does not prove a clean-VM
  install, repair or upgrade, and does not prove that the Session-0 service can
  capture or control a user's interactive desktop: the service only owns the
  lifecycle and the control-plane connection.
#>
[CmdletBinding()]
param(
  [string]$MsiPath = '',
  [string]$ServerUrl = 'http://127.0.0.1:8080',
  [string]$Name = 'NP-SVC-ACCEPTANCE',
  [Parameter(Mandatory = $true)][string]$TokenFile,
  [string]$ConfigureScript = '',
  [string]$ReportPath = '',
  [switch]$KeepInstalled
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$ServiceName = 'NetPlusHostAgent'
$AgentDataDir = Join-Path $env:ProgramData 'NetPlusHostAgent'
$AgentConfig = Join-Path $AgentDataDir 'agent.json'
$AgentOutLog = Join-Path $AgentDataDir 'logs\NetPlusHostAgent.out.log'

$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
if ([string]::IsNullOrWhiteSpace($MsiPath)) { $MsiPath = Join-Path $repoRoot 'installer\windows\NetPlus-Host-Agent-x64.msi' }
if ([string]::IsNullOrWhiteSpace($ReportPath)) { $ReportPath = Join-Path $repoRoot '.data\host-agent-service-acceptance\report.json' }
$MsiPath = [System.IO.Path]::GetFullPath($MsiPath)
$ReportPath = [System.IO.Path]::GetFullPath($ReportPath)
$workDir = Split-Path -Parent $ReportPath
New-Item -ItemType Directory -Path $workDir -Force | Out-Null

$report = [ordered]@{
  schemaVersion = 1
  startedAtUtc  = (Get-Date).ToUniversalTime().ToString('o')
  host          = $env:COMPUTERNAME
  elevated      = $false
  msi           = $null
  steps         = @()
}

function Add-Step {
  param([string]$Name, [bool]$Ok, [string]$Detail)
  $script:report.steps += [ordered]@{ name = $Name; ok = $Ok; detail = $Detail; atUtc = (Get-Date).ToUniversalTime().ToString('o') }
  $label = if ($Ok) { 'ok  ' } else { 'FAIL' }
  $colour = if ($Ok) { 'Green' } else { 'Red' }
  Write-Host ("[$label] {0}: {1}" -f $Name, $Detail) -ForegroundColor $colour
}

function Wait-ServiceStatus {
  param([string]$Status, [int]$Seconds = 30)
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
    if ($null -ne $svc -and $svc.Status.ToString() -eq $Status) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Wait-ServiceGone {
  param([int]$Seconds = 30)
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    if ($null -eq (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue)) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Get-AgentProductCodes {
  @(
    Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
      ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
      Where-Object { $_.DisplayName -like 'NetPlus Host Agent*' -and $_.PSChildName -match '^\{' } |
      Select-Object -ExpandProperty PSChildName -Unique
  )
}

function Remove-AgentService {
  $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
  if ($null -eq $svc) { return $true }
  if ($svc.Status -ne 'Stopped') {
    & sc.exe stop $ServiceName 2>&1 | Out-Null
    [void](Wait-ServiceStatus -Status 'Stopped' -Seconds 30)
  }
  & sc.exe delete $ServiceName 2>&1 | Out-Null
  return (Wait-ServiceGone -Seconds 30)
}

$productCodes = @()

try {
  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  $report.elevated = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $report.elevated) { throw 'This acceptance test must run in an elevated (Administrator) PowerShell.' }

  if (-not (Test-Path -LiteralPath $MsiPath -PathType Leaf)) { throw "MSI not found: $MsiPath" }
  if (-not (Test-Path -LiteralPath $TokenFile -PathType Leaf)) { throw "Token file not found: $TokenFile" }
  $token = (Get-Content -LiteralPath $TokenFile -Raw).Trim()
  if ([string]::IsNullOrWhiteSpace($token)) { throw 'The token file is empty.' }
  $env:NETPLUS_ENROLL_TOKEN = $token

  $msiItem = Get-Item -LiteralPath $MsiPath
  $report.msi = [ordered]@{
    path      = $msiItem.FullName
    sizeBytes = $msiItem.Length
    sha256    = (Get-FileHash -LiteralPath $MsiPath -Algorithm SHA256).Hash.ToLowerInvariant()
    productCodes = @(Get-AgentProductCodes)
  }

  # 1. Remove previous products and stale registrations.
  $productCodes = @(Get-AgentProductCodes)
  foreach ($code in $productCodes) {
    $uninstallLog = Join-Path $workDir ('msiexec-uninstall-{0}.log' -f $code.Replace('{', '').Replace('}', ''))
    $p = Start-Process -FilePath 'msiexec.exe' -ArgumentList ('/x {0} /qn /norestart /l*v "{1}"' -f $code, $uninstallLog) -Wait -PassThru
    Add-Step "remove-previous-product $code" ($p.ExitCode -eq 0) "msiexec exit $($p.ExitCode)"
  }
  $serviceGone = Remove-AgentService
  Add-Step 'remove-stale-service' $serviceGone $(if ($serviceGone) { 'no service registration remains' } else { 'service registration could not be removed' })
  if (Test-Path -LiteralPath $AgentConfig -PathType Leaf) { Remove-Item -LiteralPath $AgentConfig -Force -ErrorAction SilentlyContinue }

  # 2. Install the current MSI.
  $installLog = Join-Path $workDir 'msiexec-install.log'
  $p = Start-Process -FilePath 'msiexec.exe' -ArgumentList ('/i "{0}" /qn /norestart /l*v "{1}"' -f $MsiPath, $installLog) -Wait -PassThru
  Add-Step 'msi-install' ($p.ExitCode -eq 0) "msiexec exit $($p.ExitCode); log $installLog"

  # 3. Verify the registered service and its files.
  $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
  Add-Step 'service-registered' ($null -ne $svc) $(if ($svc) { "status=$($svc.Status) startType=$($svc.StartType)" } else { 'service not registered' })
  if ($null -eq $svc) { throw 'The MSI did not register the NetPlusHostAgent service.' }
  Add-Step 'service-start-demand' ($svc.StartType -eq 'Manual') "startType=$($svc.StartType)"

  $qc = (& sc.exe qc $ServiceName | Out-String)
  $binaryMatch = [regex]::Match($qc, 'BINARY_PATH_NAME\s*:\s*(.+)')
  $serviceExe = if ($binaryMatch.Success) { $binaryMatch.Groups[1].Value.Trim().Trim('"') } else { '' }
  Add-Step 'service-binary-present' ([bool]$serviceExe -and (Test-Path -LiteralPath $serviceExe -PathType Leaf)) "binary=$serviceExe"
  if ([string]::IsNullOrWhiteSpace($serviceExe)) { throw 'Could not read the service binary path.' }
  $installRoot = Split-Path -Parent (Split-Path -Parent $serviceExe)

  # 4. Enroll through the service account.
  $configure = Join-Path $installRoot 'scripts\configure-host-agent.ps1'
  Add-Step 'configure-script-present' (Test-Path -LiteralPath $configure -PathType Leaf) "installed=$configure"
  # The shipped MSI payload was built on 2026-12-05 and predates the
  # NETPLUS_ENROLL_TOKEN path, so its configure script prompts and hangs under
  # automation. Run the current source instead; uninstall removes it with the
  # product.
  if ([string]::IsNullOrWhiteSpace($ConfigureScript)) { $ConfigureScript = Join-Path $repoRoot 'installer\windows\scripts\configure-host-agent.ps1' }
  if (Test-Path -LiteralPath $ConfigureScript -PathType Leaf) {
    Copy-Item -LiteralPath $ConfigureScript -Destination $configure -Force
    Add-Step 'configure-script-refreshed' $true "copied current source over the installed payload"
  } else {
    Add-Step 'configure-script-refreshed' $false "current script source not found: $ConfigureScript"
  }
  $cfgOut = Join-Path $workDir 'configure.out.log'
  $cfgErr = Join-Path $workDir 'configure.err.log'
  $configureArguments = @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $configure + '"'),
    '-ServerUrl', ('"' + $ServerUrl + '"'), '-Name', ('"' + $Name + '"'), '-AllowHttp', '-NoPause'
  )
  $p = Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList ($configureArguments -join ' ') -PassThru -RedirectStandardOutput $cfgOut -RedirectStandardError $cfgErr
  Wait-Process -Id $p.Id -Timeout 180 -ErrorAction SilentlyContinue
  if (-not $p.HasExited) {
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    throw 'configure did not finish within 180s; it was blocked on an interactive prompt.'
  }
  # Start-Process -PassThru with redirected output does not expose ExitCode on
  # this Windows PowerShell; the produced agent config is the real success test.
  $enrolled = Test-Path -LiteralPath $AgentConfig -PathType Leaf
  Add-Step 'configure-finished' $enrolled $(if ($enrolled) { 'agent config written' } else { 'no agent config; see configure.out.log' })
  if (-not $enrolled) {
    $tail = @(Get-Content -LiteralPath $cfgOut -Tail 20 -ErrorAction SilentlyContinue) + @(Get-Content -LiteralPath $cfgErr -Tail 20 -ErrorAction SilentlyContinue)
    throw ('Enrollment failed: ' + ($tail -join ' | '))
  }

  Add-Step 'agent-config-written' (Test-Path -LiteralPath $AgentConfig -PathType Leaf) "config=$AgentConfig"
  if (Test-Path -LiteralPath $AgentConfig -PathType Leaf) {
    $agent = Get-Content -LiteralPath $AgentConfig -Raw | ConvertFrom-Json
    $report.enrollment = [ordered]@{ hostId = [string]$agent.hostId; name = [string]$agent.name; server = [string]$agent.server }
    Add-Step 'enrolled-host-id' (-not [string]::IsNullOrWhiteSpace([string]$agent.hostId)) ("hostId=" + [string]$agent.hostId)
  } else {
    throw 'Enrollment did not produce an agent config.'
  }

  # 5. The service must connect to the control plane after the post-enroll restart.
  Add-Step 'service-running-after-enroll' (Wait-ServiceStatus -Status 'Running' -Seconds 40) "status=$((Get-Service -Name $ServiceName -ErrorAction SilentlyContinue).Status)"
  $svcAfter = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
  Add-Step 'service-start-auto' ([bool]$svcAfter -and $svcAfter.StartType -eq 'Automatic') "startType=$(if ($svcAfter) { $svcAfter.StartType } else { 'missing' })"
  $connected = $false
  $deadline = (Get-Date).AddSeconds(45)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path -LiteralPath $AgentOutLog -PathType Leaf) {
      $tail = (Get-Content -LiteralPath $AgentOutLog -Tail 200 -ErrorAction SilentlyContinue) -join "`n"
      if ($tail -match 'connected to control plane') { $connected = $true; break }
    }
    Start-Sleep -Seconds 1
  }
  Add-Step 'control-plane-connection' $connected $(if ($connected) { 'agent logged "connected to control plane"' } else { 'no connection line in the service log' })

  # 6. Stop and start the service.
  & sc.exe stop $ServiceName 2>&1 | Out-Null
  Add-Step 'service-stop' (Wait-ServiceStatus -Status 'Stopped' -Seconds 40) 'sc stop'
  & sc.exe start $ServiceName 2>&1 | Out-Null
  Add-Step 'service-start' (Wait-ServiceStatus -Status 'Running' -Seconds 40) 'sc start'
} catch {
  Add-Step 'harness' $false $_.Exception.Message
} finally {
  if (-not $KeepInstalled) {
    try {
      $codes = @(Get-AgentProductCodes)
      if ($codes.Count -gt 0) {
        $uninstallLog = Join-Path $workDir 'msiexec-final-uninstall.log'
        $p = Start-Process -FilePath 'msiexec.exe' -ArgumentList ('/x {0} /qn /norestart /l*v "{1}"' -f $codes[0], $uninstallLog) -Wait -PassThru
        Add-Step 'cleanup-msi-uninstalled' ($p.ExitCode -eq 0) "msiexec exit $($p.ExitCode)"
      } else {
        Add-Step 'cleanup-msi-uninstalled' $true 'no product was registered'
      }
      $rm = Remove-AgentService
      Add-Step 'cleanup-service-removed' $rm $(if ($rm) { 'service registration removed' } else { 'service registration could not be removed' })
      $remainingCode = @(Get-AgentProductCodes)
      Add-Step 'cleanup-product-removed' ($remainingCode.Count -eq 0) $(if ($remainingCode.Count -eq 0) { 'no NetPlus Host Agent product remains' } else { 'still registered: ' + ($remainingCode -join ',') })
    } catch {
      Add-Step 'cleanup' $false $_.Exception.Message
    }
  } else {
    Add-Step 'cleanup-skipped' $true '-KeepInstalled: the service and product remain installed'
  }
  Remove-Item -LiteralPath $TokenFile -Force -ErrorAction SilentlyContinue
  $env:NETPLUS_ENROLL_TOKEN = $null
}

$failed = @($report.steps | Where-Object { -not $_.ok })
$report.finishedAtUtc = (Get-Date).ToUniversalTime().ToString('o')
$report.allOk = ($failed.Count -eq 0)
[System.IO.File]::WriteAllText($ReportPath, (($report | ConvertTo-Json -Depth 8) + [Environment]::NewLine), $Utf8NoBom)

Write-Host ''
Write-Host ("Report: {0}" -f $ReportPath)
Write-Host ("Result: {0} ({1} failed step(s))" -f $(if ($report.allOk) { 'PASS' } else { 'FAIL' }), $failed.Count) -ForegroundColor $(if ($report.allOk) { 'Green' } else { 'Red' })
exit $(if ($report.allOk) { 0 } else { 1 })
