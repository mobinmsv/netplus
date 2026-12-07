#requires -Version 5.1
<#
  NetPlus Phase 2 lab: Windows local-account separation and cross-user access.
  Runs inside NP-LAB-BASE as Administrator via PowerShell Direct.

  It uses two existing standard local users (created for the RDS lab),
  launches commands as each of them with a separate logon, records whether
  either is an administrator, whether the token is high integrity, and whether
  one user can read/write the other user's profile. It never stores a password
  in a file or transcript. Test files are removed afterwards.

  Passwords are passed as plain strings by the host runner and are held only in
  memory. Do not add a transcript.
#>
param(
  [Parameter(Mandatory = $true)][string]$User1,
  [Parameter(Mandatory = $true)][string]$User2,
  [Parameter(Mandatory = $true)][string]$Password1,
  [Parameter(Mandatory = $true)][string]$Password2,
  [string]$OutputRoot = 'C:\NetPlusLab\phase2'
)

$ErrorActionPreference = 'Stop'
if ((Get-CimInstance Win32_OperatingSystem).Caption -notmatch 'Evaluation') {
  throw 'Refusing to change local security policy on a non-Evaluation host; this script is lab-only.'
}

$AdminRoot = Join-Path $env:ProgramData 'NetPlusPhase2Admin'
New-Item -ItemType Directory -Force -Path $AdminRoot | Out-Null
& icacls.exe $AdminRoot /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F' | Out-Null

function Grant-BatchLogonRight([string]$account) {
  $inf = Join-Path $AdminRoot 'secpol-export.inf'
  $db = Join-Path $AdminRoot 'secpol.sdb'
  & secedit.exe /export /cfg $inf /areas USER_RIGHTS | Out-Null
  $lines = @(Get-Content -LiteralPath $inf)
  $existing = @($lines | Where-Object { $_ -match '^SeBatchLogonRight\s*=' })
  if ($existing.Count -gt 0) {
    $value = ($existing[0] -replace '^SeBatchLogonRight\s*=\s*', '').Trim()
    if ($value -notmatch "(^|,)$([regex]::Escape($account))(,|$)") {
      $value = $value.TrimEnd(',') + ',' + $account
    }
    $lines = @($lines | ForEach-Object {
      if ($_ -match '^SeBatchLogonRight\s*=') { "SeBatchLogonRight = $value" } else { $_ }
    })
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

function Invoke-AsUser {
  param(
    [string]$User,
    [string]$Password,
    [string]$CommandLine
  )
  $taskName = 'NetPlusPhase2-' + [guid]::NewGuid().ToString('N')
  $cmdPath = Join-Path $OutputRoot ($taskName + '.cmd')
  Set-Content -LiteralPath $cmdPath -Value ("@echo off`r`n" + $CommandLine + "`r`nexit /b %ERRORLEVEL%") -Encoding ASCII
  try {
    $action = New-ScheduledTaskAction -Execute "$env:ComSpec" -Argument ("/d /c `"$cmdPath`"")
    Register-ScheduledTask -TaskName $taskName -Action $action -User "$env:COMPUTERNAME\$User" `
      -Password $Password -RunLevel Limited -Force | Out-Null
    Start-ScheduledTask -TaskName $taskName
    $deadline = (Get-Date).AddMinutes(2)
    do {
      Start-Sleep -Milliseconds 500
      $info = Get-ScheduledTaskInfo -TaskName $taskName
      $state = (Get-ScheduledTask -TaskName $taskName).State
    } while ($state -eq 'Running' -and (Get-Date) -lt $deadline)
    return $info.LastTaskResult
  }
  finally {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $cmdPath -Force -ErrorAction SilentlyContinue
  }
}

$user1Admin = $false
$user2Admin = $false
try {
  New-Item -ItemType Directory -Force -Path $OutputRoot | Out-Null
  & icacls.exe $OutputRoot /grant '*S-1-5-32-545:(OI)(CI)M' /T /C | Out-Null

  $admins = @(& net.exe localgroup administrators 2>&1 | ForEach-Object { $_.ToString() })
  $user1Admin = @($admins | Where-Object { $_ -match "(^|\\)$([regex]::Escape($User1))\s*$" }).Count -gt 0
  $user2Admin = @($admins | Where-Object { $_ -match "(^|\\)$([regex]::Escape($User2))\s*$" }).Count -gt 0
  $admins | Set-Content -LiteralPath (Join-Path $OutputRoot 'administrators.txt') -Encoding UTF8

  Grant-BatchLogonRight $User1
  Grant-BatchLogonRight $User2

  $groups1 = Join-Path $OutputRoot 'user1-groups.txt'
  $groups2 = Join-Path $OutputRoot 'user2-groups.txt'
  $priv1 = Join-Path $OutputRoot 'user1-privileges.txt'
  $priv2 = Join-Path $OutputRoot 'user2-privileges.txt'
  $null = Invoke-AsUser -User $User1 -Password $Password1 -CommandLine "whoami /groups > `"$groups1`" 2>&1"
  $null = Invoke-AsUser -User $User2 -Password $Password2 -CommandLine "whoami /groups > `"$groups2`" 2>&1"
  $null = Invoke-AsUser -User $User1 -Password $Password1 -CommandLine "whoami /priv > `"$priv1`" 2>&1"
  $null = Invoke-AsUser -User $User2 -Password $Password2 -CommandLine "whoami /priv > `"$priv2`" 2>&1"

  $user1Profile = Join-Path $env:SystemDrive "Users\$User1"
  $secretPath = Join-Path $user1Profile 'np-phase2-secret.txt'
  $writePath = Join-Path $user1Profile 'np-phase2-write.txt'
  $removePath = Join-Path $user1Profile 'np-phase2-remove.txt'
  $user2ReadOut = Join-Path $OutputRoot 'user2-read.txt'
  $user2WriteOut = Join-Path $OutputRoot 'user2-write.txt'
  $user2AdminWriteOut = Join-Path $OutputRoot 'user2-admin-write.txt'
  # Remove stale artifacts from an earlier attempt so a failed task cannot look
  # like a successful denial (file absent) or a surviving secret.
  Remove-Item -LiteralPath $secretPath, $writePath, $removePath,
    (Join-Path $env:SystemRoot 'np-phase2-write.txt'),
    $user2ReadOut, $user2WriteOut, $user2AdminWriteOut,
    (Join-Path $OutputRoot 'user1-system-write.txt') -Force -ErrorAction SilentlyContinue

  # Owner creates a secret in their own profile.
  $user1CreateCode = Invoke-AsUser -User $User1 -Password $Password1 -CommandLine "echo phase2-secret> `"$secretPath`""
  $secretCreated = $user1CreateCode -eq 0 -and (Test-Path -LiteralPath $secretPath) -and
    ((Get-Content -LiteralPath $secretPath -Raw -ErrorAction SilentlyContinue).Trim() -eq 'phase2-secret')

  # The other standard user must not read, write, or delete in that profile.
  $user2ReadCode = Invoke-AsUser -User $User2 -Password $Password2 -CommandLine "type `"$secretPath`" > `"$user2ReadOut`" 2>&1"
  $user2WriteCode = Invoke-AsUser -User $User2 -Password $Password2 -CommandLine "echo intrusion> `"$writePath`" 2> `"$user2WriteOut`""
  $user2DeleteCode = Invoke-AsUser -User $User2 -Password $Password2 -CommandLine "del /f `"$secretPath`" 2> `"$user2AdminWriteOut`""

  # A standard account must not be able to write to the system directory.
  $systemWriteOut = Join-Path $OutputRoot 'user1-system-write.txt'
  $user1SystemWriteCode = Invoke-AsUser -User $User1 -Password $Password1 -CommandLine "echo intrusion> `"$env:SystemRoot\np-phase2-write.txt`" 2> `"$systemWriteOut`""

  $secretStillExists = Test-Path -LiteralPath $secretPath
  $writeCreated = Test-Path -LiteralPath $writePath
  $systemWriteCreated = Test-Path -LiteralPath (Join-Path $env:SystemRoot 'np-phase2-write.txt')

  $groups1Text = Get-Content -LiteralPath $groups1 -Raw -ErrorAction SilentlyContinue
  $groups2Text = Get-Content -LiteralPath $groups2 -Raw -ErrorAction SilentlyContinue
  $priv1Text = Get-Content -LiteralPath $priv1 -Raw -ErrorAction SilentlyContinue
  $priv2Text = Get-Content -LiteralPath $priv2 -Raw -ErrorAction SilentlyContinue
  $readText = Get-Content -LiteralPath $user2ReadOut -Raw -ErrorAction SilentlyContinue
  $cred1Medium = $groups1Text -match 'S-1-16-8192' -and $groups1Text -notmatch 'S-1-16-12288'
  $cred2Medium = $groups2Text -match 'S-1-16-8192' -and $groups2Text -notmatch 'S-1-16-12288'
  $user1NoAdminGroup = $groups1Text -notmatch 'S-1-5-32-544'
  $user2NoAdminGroup = $groups2Text -notmatch 'S-1-5-32-544'
  $user1NoDangerousPrivileges = $priv1Text -notmatch 'SeDebugPrivilege|SeTcbPrivilege|SeImpersonatePrivilege|SeAssignPrimaryTokenPrivilege|SeTakeOwnershipPrivilege|SeBackupPrivilege|SeRestorePrivilege|SeLoadDriverPrivilege'
  $user2NoDangerousPrivileges = $priv2Text -notmatch 'SeDebugPrivilege|SeTcbPrivilege|SeImpersonatePrivilege|SeAssignPrimaryTokenPrivilege|SeTakeOwnershipPrivilege|SeBackupPrivilege|SeRestorePrivilege|SeLoadDriverPrivilege'
  $user2ReadDenied = ($readText -match 'Access is denied') -or ($user2ReadCode -ne 0)
  $user2WriteDenied = -not $writeCreated
  $user2DeleteDenied = $secretStillExists
  $user1SystemWriteDenied = -not $systemWriteCreated

  $evidence = [ordered]@{
    capturedAt = (Get-Date).ToString('o')
    computer = $env:COMPUTERNAME
    os = (Get-CimInstance Win32_OperatingSystem).Caption
    user1 = $User1
    user2 = $User2
    user1Admin = $user1Admin
    user2Admin = $user2Admin
    user1MediumIntegrity = $cred1Medium
    user2MediumIntegrity = $cred2Medium
    user1NoAdministratorsGroup = $user1NoAdminGroup
    user2NoAdministratorsGroup = $user2NoAdminGroup
    user1NoDangerousPrivileges = $user1NoDangerousPrivileges
    user2NoDangerousPrivileges = $user2NoDangerousPrivileges
    user1CreateSecretExit = $user1CreateCode
    secretCreatedWithExpectedContent = $secretCreated
    user2ReadExit = $user2ReadCode
    user2WriteExit = $user2WriteCode
    user2DeleteExit = $user2DeleteCode
    user1SystemWriteExit = $user1SystemWriteCode
    user2ReadDenied = $user2ReadDenied
    user2WriteDenied = $user2WriteDenied
    user2DeleteDenied = $user2DeleteDenied
    secretStillExistsAfterUser2Delete = $secretStillExists
    user2WriteCreatedFile = $writeCreated
    user1SystemWriteDenied = $user1SystemWriteDenied
    user1SystemWriteCreatedFile = $systemWriteCreated
    pass = (
      -not $user1Admin -and -not $user2Admin -and
      $cred1Medium -and $cred2Medium -and
      $user1NoAdminGroup -and $user2NoAdminGroup -and
      $user1NoDangerousPrivileges -and $user2NoDangerousPrivileges -and
      $secretCreated -and
      $user2ReadDenied -and $user2WriteDenied -and $user2DeleteDenied -and
      $user1SystemWriteDenied -and $secretStillExists -and -not $writeCreated -and -not $systemWriteCreated -and
      $user2ReadCode -ne 0
    )
  }
  $evidence | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $OutputRoot 'local-account-evidence.json') -Encoding UTF8

  # Best-effort cleanup of the test files. The users remain for the RDS tests.
  Remove-Item -LiteralPath $secretPath, $writePath, $removePath -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $env:SystemRoot 'np-phase2-write.txt') -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $AdminRoot -Recurse -Force -ErrorAction SilentlyContinue

  if ($evidence.pass) { Write-Output 'LOCAL_ACCOUNT_PASS'; exit 0 }
  Write-Output 'LOCAL_ACCOUNT_FAIL'
  exit 2
}
catch {
  Write-Output ('LOCAL_ACCOUNT_ERROR: ' + $_.Exception.Message)
  exit 3
}
