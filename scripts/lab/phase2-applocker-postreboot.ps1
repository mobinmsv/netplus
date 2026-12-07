#requires -Version 5.1
<#
  After the AppLocker rollback, verify the previously denied binary runs again.
  Run this after a guest reboot; Windows caches the AppLocker filter decision
  until the policy filter is reinitialized.
#>
param(
  [string]$OutputRoot = 'C:\NetPlusLab\phase2',
  [Parameter(Mandatory = $true)][string]$TestUser,
  [Parameter(Mandatory = $true)][string]$TestPassword
)
$ErrorActionPreference = 'Stop'
$root = Join-Path $OutputRoot 'applocker'
$deniedExe = Join-Path $root 'denied\whoami.exe'
$outPath = Join-Path $root 'post-reboot-rollback.json'

function Invoke-AsTestUser([string]$exe) {
  $taskName = 'NetPlusAppLockerPost-' + [guid]::NewGuid().ToString('N')
  $outFile = Join-Path $root ($taskName + '.out.txt')
  $cmdFile = Join-Path $root ($taskName + '.cmd')
  $result = [ordered]@{ ran = $false; exitCode = $null; error = ''; output = '' }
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
  } catch {
    $result.error = $_.Exception.Message
  } finally {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $cmdFile, $outFile -Force -ErrorAction SilentlyContinue
  }
  return $result
}

$policy = ((Get-AppLockerPolicy -Effective -Xml) | Out-String).Trim()
$probe = Invoke-AsTestUser $deniedExe
$evidence = [ordered]@{
  capturedAt = (Get-Date).ToString('o')
  computer = $env:COMPUTERNAME
  policy = $policy
  deniedAfterReboot = $probe
  pass = ($policy -eq '<AppLockerPolicy Version="1" />' -and $probe.ran -and $probe.exitCode -eq 0)
}
$evidence | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $outPath -Encoding UTF8
if ($evidence.pass) { 'POST_REBOOT_ROLLBACK_PASS'; exit 0 }
'POST_REBOOT_ROLLBACK_FAIL'
exit 2
