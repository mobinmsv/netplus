#requires -Version 5.1
<#
  NetPlus Phase 2 lab: AppLocker enforcement and rollback on NP-LAB-BASE.

  Applies a path-based AppLocker EXE policy that allows Windows, Program Files
  and one explicitly allowed lab directory. A copy of whoami.exe in the denied
  directory must be blocked; the allowed copy must run as the standard test
  user. The script records hashes, the effective policy, a time-filtered block
  event (when the log is available), restores the previous policy in a finally
  block, and reports whether the filter cache needs a reboot before the denied
  binary is allowed again. The post-reboot script performs that final check.

  Policy XML, the previous-policy backup and the secedit INF/DB live under an
  Administrators/SYSTEM-only directory, never under the Users-writable test
  root. The scheduled-task password is held by Task Scheduler until the task is
  unregistered; this is lab-only and the clean-os checkpoint remains the
  authoritative rollback.
#>
param(
  [string]$OutputRoot = 'C:\NetPlusLab\phase2',
  [Parameter(Mandatory = $true)][string]$TestUser,
  [Parameter(Mandatory = $true)][string]$TestPassword
)

$ErrorActionPreference = 'Stop'
if ((Get-CimInstance Win32_OperatingSystem).Caption -notmatch 'Evaluation') {
  throw 'Refusing to change AppLocker policy on a non-Evaluation host; this script is lab-only.'
}

$root = Join-Path $OutputRoot 'applocker'
$adminRoot = Join-Path $env:ProgramData 'NetPlusPhase2Admin'
$allowedDir = Join-Path $root 'allowed'
$deniedDir = Join-Path $root 'denied'
$previousPath = Join-Path $adminRoot 'previous-policy.xml'
$effectivePath = Join-Path $adminRoot 'effective-policy.xml'
$policyFile = Join-Path $adminRoot 'phase2-policy.xml'
$evidencePath = Join-Path $root 'applocker-evidence.json'

New-Item -ItemType Directory -Force -Path $adminRoot | Out-Null
& icacls.exe $adminRoot /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F' | Out-Null

function New-PathRule([string]$pathValue, [string]$name) {
  $id = [guid]::NewGuid().ToString()
  $safePath = [System.Security.SecurityElement]::Escape($pathValue)
  $safeName = [System.Security.SecurityElement]::Escape($name)
  return @"
    <FilePathRule Id="$id" Name="$safeName" Description="" UserOrGroupSid="S-1-1-0" Action="Allow">
      <Conditions><FilePathCondition Path="$safePath" /></Conditions>
    </FilePathRule>
"@
}

function Grant-BatchLogonRight([string]$account) {
  $inf = Join-Path $adminRoot 'secpol-export.inf'
  $db = Join-Path $adminRoot 'secpol.sdb'
  & secedit.exe /export /cfg $inf /areas USER_RIGHTS | Out-Null
  $lines = @(Get-Content -LiteralPath $inf)
  $existing = @($lines | Where-Object { $_ -match '^SeBatchLogonRight\s*=' })
  if ($existing.Count -gt 0) {
    $value = ($existing[0] -replace '^SeBatchLogonRight\s*=\s*', '').Trim()
    if ($value -notmatch "(^|,)$([regex]::Escape($account))(,|$)") {
      $value = $value.TrimEnd(',') + ',' + $account
    }
    $lines = @($lines | ForEach-Object { if ($_ -match '^SeBatchLogonRight\s*=') { "SeBatchLogonRight = $value" } else { $_ } })
  } else {
    $index = [Array]::IndexOf($lines, '[Privilege Rights]')
    if ($index -lt 0) { throw 'Security policy has no [Privilege Rights] section' }
    if ($index -lt $lines.Length - 1) {
      $lines = @($lines[0..$index]) + @("SeBatchLogonRight = $account") + @($lines[($index + 1)..($lines.Length - 1)])
    } else {
      $lines = @($lines[0..$index]) + @("SeBatchLogonRight = $account")
    }
  }
  Set-Content -LiteralPath $inf -Value $lines -Encoding Unicode
  & secedit.exe /configure /db $db /cfg $inf /areas USER_RIGHTS | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "secedit failed with exit $LASTEXITCODE" }
  Remove-Item -LiteralPath $inf, $db -Force -ErrorAction SilentlyContinue
}

function Invoke-AsTestUser([string]$exe) {
  $taskName = 'NetPlusAppLocker-' + [guid]::NewGuid().ToString('N')
  $outFile = Join-Path $root ($taskName + '.out.txt')
  $cmdFile = Join-Path $root ($taskName + '.cmd')
  $result = [ordered]@{ path = $exe; ran = $false; exitCode = $null; error = ''; output = '' }
  Set-Content -LiteralPath $cmdFile -Value ("@echo off`r`n`"$exe`" > `"$outFile`" 2>&1`r`nexit /b %ERRORLEVEL%") -Encoding ASCII
  try {
    $action = New-ScheduledTaskAction -Execute "$env:ComSpec" -Argument ("/d /c `"$cmdFile`"")
    Register-ScheduledTask -TaskName $taskName -Action $action -User "$env:COMPUTERNAME\$TestUser" `
      -Password $TestPassword -RunLevel Limited -Force | Out-Null
    Start-ScheduledTask -TaskName $taskName
    $deadline = (Get-Date).AddMinutes(2)
    do {
      Start-Sleep -Milliseconds 500
      $info = Get-ScheduledTaskInfo -TaskName $taskName
      $state = (Get-ScheduledTask -TaskName $taskName).State
    } while ($state -eq 'Running' -and (Get-Date) -lt $deadline)
    $result.exitCode = $info.LastTaskResult
    if (Test-Path -LiteralPath $outFile) { $result.output = (Get-Content -LiteralPath $outFile -Raw).Trim() }
    $identityPattern = '\\' + [regex]::Escape($TestUser) + '$'
    $result.ran = ($result.exitCode -eq 0 -and $result.output -match $identityPattern)
    if (-not $result.ran -and -not $result.output) { $result.error = 'task did not run or was blocked' }
  } catch {
    $result.error = $_.Exception.Message
  } finally {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $cmdFile, $outFile -Force -ErrorAction SilentlyContinue
  }
  return $result
}

$previousXml = ''
$policyApplied = $false
$restored = $false
try {
  New-Item -ItemType Directory -Force -Path $root | Out-Null
  & icacls.exe $root /grant '*S-1-5-32-545:(OI)(CI)M' /T /C | Out-Null
  Grant-BatchLogonRight $TestUser

  $previousXml = (Get-AppLockerPolicy -Effective -Xml -ErrorAction Stop) | Out-String
  if (-not $previousXml.Trim()) { $previousXml = '<AppLockerPolicy Version="1" />' }
  Set-Content -LiteralPath $previousPath -Value $previousXml -Encoding UTF8

  New-Item -ItemType Directory -Force -Path $allowedDir, $deniedDir | Out-Null
  $allowedExe = Join-Path $allowedDir 'whoami.exe'
  $deniedExe = Join-Path $deniedDir 'whoami.exe'
  Copy-Item -LiteralPath "$env:SystemRoot\System32\whoami.exe" -Destination $allowedExe -Force
  Copy-Item -LiteralPath "$env:SystemRoot\System32\whoami.exe" -Destination $deniedExe -Force
  $allowedHashBefore = (Get-FileHash -LiteralPath $allowedExe -Algorithm SHA256).Hash
  $deniedHashBefore = (Get-FileHash -LiteralPath $deniedExe -Algorithm SHA256).Hash

  $appIdStartError = ''
  try { Start-Service -Name AppIDSvc -ErrorAction Stop } catch { $appIdStartError = $_.Exception.Message }

  $programFilesX86 = ${env:ProgramFiles(x86)}
  if (-not $programFilesX86) { $programFilesX86 = 'C:\Program Files (x86)' }
  $rules = @(
    (New-PathRule "$env:SystemRoot\*" 'Windows'),
    (New-PathRule "$env:ProgramFiles\*" 'Program Files'),
    (New-PathRule "$programFilesX86\*" 'Program Files x86'),
    (New-PathRule "$allowedDir\*" 'NetPlus lab allowed')
  ) -join "`r`n"

  $policyXml = @"
<AppLockerPolicy Version="1">
  <RuleCollection Type="Exe" EnforcementMode="Enabled">
$rules
  </RuleCollection>
  <RuleCollection Type="Dll" EnforcementMode="NotConfigured">
    <RuleCollectionExtensions><ThresholdExtensions /><RedstoneExtensions><SystemApps Allow="Enabled" /></RedstoneExtensions></RuleCollectionExtensions>
  </RuleCollection>
</AppLockerPolicy>
"@

  Set-Content -LiteralPath $policyFile -Value $policyXml -Encoding UTF8
  $runStart = Get-Date
  Set-AppLockerPolicy -XmlPolicy $policyFile -ErrorAction Stop
  $policyApplied = $true
  try { Start-Service -Name AppIDSvc -ErrorAction Stop } catch { $appIdStartError = $_.Exception.Message }
  Start-Sleep -Seconds 2

  $effectiveXml = (Get-AppLockerPolicy -Effective -Xml -ErrorAction Stop) | Out-String
  Set-Content -LiteralPath $effectivePath -Value $effectiveXml -Encoding UTF8

  $logName = 'Microsoft-Windows-AppLocker/EXE and DLL'
  $log = Get-WinEvent -ListLog $logName -ErrorAction SilentlyContinue
  if ($log -and -not $log.IsEnabled) {
    & wevtutil.exe sl $logName /e:true | Out-Null
  }

  $allowed = Invoke-AsTestUser $allowedExe
  $denied = Invoke-AsTestUser $deniedExe
  Start-Sleep -Seconds 1

  $deniedRelative = $deniedExe.Substring(3) # AppLocker events use %OSDRIVE%\...
  $blockedEvents = @()
  try {
    $blockedEvents = @(Get-WinEvent -LogName $logName -MaxEvents 60 -ErrorAction Stop |
      Where-Object { $_.Id -eq 8004 -and $_.TimeCreated -ge $runStart -and $_.Message -match [regex]::Escape($deniedRelative) } |
      Select-Object -First 5 |
      ForEach-Object { [ordered]@{ id = $_.Id; time = $_.TimeCreated.ToString('o'); message = ($_.Message -replace "`r?`n", ' ').Substring(0, [Math]::Min(240, ($_.Message -replace "`r?`n", ' ').Length)) } })
  } catch { }

  $allowedHashAfter = (Get-FileHash -LiteralPath $allowedExe -Algorithm SHA256).Hash
  $deniedHashAfter = (Get-FileHash -LiteralPath $deniedExe -Algorithm SHA256).Hash

  # Rollback: restore the previous policy. The filter cache may need a reboot;
  # the post-reboot script performs that final check.
  $rollback = [ordered]@{ applied = $false; deniedRunsAfterRollback = $false; restarted = $false; error = '' }
  try {
    Set-AppLockerPolicy -XmlPolicy $previousPath -ErrorAction Stop
    $restored = $true
    try { Restart-Service -Name AppIDSvc -Force -ErrorAction Stop; $rollback.restarted = $true } catch { }
    Start-Sleep -Seconds 3
    $after = Invoke-AsTestUser $deniedExe
    $rollback.applied = $true
    $rollback.deniedRunsAfterRollback = [bool]$after.ran
  } catch {
    $rollback.error = $_.Exception.Message
  }

  $evidence = [ordered]@{
    capturedAt = (Get-Date).ToString('o')
    computer = $env:COMPUTERNAME
    os = (Get-CimInstance Win32_OperatingSystem).Caption
    appIdService = (Get-Service AppIDSvc).Status.ToString()
    appIdStartError = $appIdStartError
    allowedDir = $allowedDir
    deniedDir = $deniedDir
    effectivePolicyHasAllowedRule = $effectiveXml -match [regex]::Escape($allowedDir)
    effectivePolicyEnforced = $effectiveXml -match 'EnforcementMode="Enabled"'
    binaryHashesUnchanged = ($allowedHashBefore -eq $allowedHashAfter -and $deniedHashBefore -eq $deniedHashAfter)
    previousPolicyLength = $previousXml.Length
    allowed = $allowed
    denied = $denied
    blockedEvents = $blockedEvents
    currentRunBlockEvent = $blockedEvents.Count -gt 0
    rollback = $rollback
    rollbackRequiresReboot = ($rollback.applied -and -not $rollback.deniedRunsAfterRollback)
    pass = (
      $allowed.ran -and $allowed.exitCode -eq 0 -and
      -not $denied.ran -and $denied.exitCode -eq 1260 -and
      $blockedEvents.Count -gt 0 -and
      ($effectiveXml -match [regex]::Escape($allowedDir)) -and
      ($allowedHashBefore -eq $allowedHashAfter) -and ($deniedHashBefore -eq $deniedHashAfter) -and
      $rollback.applied
    )
  }
  $evidence | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $evidencePath -Encoding UTF8

  if ($evidence.pass) { Write-Output 'APPLOCKER_PASS'; exit 0 }
  Write-Output 'APPLOCKER_FAIL'
  exit 2
}
catch {
  Write-Output ('APPLOCKER_ERROR: ' + $_.Exception.Message)
  exit 3
}
finally {
  if ($policyApplied -and -not $restored) {
    try {
      Set-AppLockerPolicy -XmlPolicy $previousPath -ErrorAction Stop
      try { Restart-Service -Name AppIDSvc -Force -ErrorAction Stop } catch { }
    } catch {
      Write-Output ('APPLOCKER_ROLLBACK_ERROR: ' + $_.Exception.Message)
    }
  }
  Remove-Item -LiteralPath $adminRoot -Recurse -Force -ErrorAction SilentlyContinue
}
