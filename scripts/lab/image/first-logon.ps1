#requires -Version 5.1
<#
  NetPlus lab stage 1 (runs once at first logon inside NP-LAB-BASE).

  Responsibilities:
  - Enable WinRM/PowerShell remoting for the lab network.
  - Install the RDS Session Host role (RDS-RD-Server) with management tools.
  - Explicitly do NOT install RDS-Connection-Broker: this is a single
    standalone session host, not a multi-server RDS deployment.
  - Record non-secret OS, licensing-grace, feature and network state.
  - Optionally create lab users from C:\NetPlusLab\lab-users.json if the
    operator staged that file (passwords are never logged).
  - Register a startup task for stage 2 and reboot once.

  This script does not activate Windows, enter a product key, install or
  claim RDS CALs, reset the RDS grace period, patch termsrv.dll or bypass any
  licensing term. The evaluation OS and RDS grace are lab-only.
#>
$ErrorActionPreference = 'Stop'
$root = 'C:\NetPlusLab'
New-Item -ItemType Directory -Force -Path $root | Out-Null
$statePath = Join-Path $root 'first-logon-state.json'

try { Start-Transcript -Path (Join-Path $root 'first-logon.log') -Append -Force | Out-Null } catch { }

$state = [ordered]@{
  stage        = 'first-logon'
  startedAt    = (Get-Date).ToString('o')
  computerName = $env:COMPUTERNAME
  ok           = $false
  errors       = @()
  notes        = @(
    'RDS-Connection-Broker intentionally not installed: single standalone session host.',
    'No activation, product key, CAL installation, grace reset or termsrv patch.'
  )
}

function Save-LabState {
  param($Path, $Value)
  $Value | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $Path -Encoding UTF8
}

try {
  $os = Get-CimInstance Win32_OperatingSystem
  $state.os = [ordered]@{
    caption = $os.Caption
    version = $os.Version
    build   = $os.BuildNumber
    arch    = $os.OSArchitecture
  }

  # --- WinRM / PowerShell remoting (guest-side only) -----------------------
  try {
    Enable-PSRemoting -SkipNetworkProfileCheck -Force -ErrorAction Stop
    Set-Service -Name WinRM -StartupType Automatic -ErrorAction Stop
    Start-Service -Name WinRM -ErrorAction Stop
    $listener = Get-ChildItem WSMan:\localhost\Listener -ErrorAction SilentlyContinue |
      ForEach-Object { $_.Keys } | Sort-Object -Unique
    $state.winrm = [ordered]@{
      service = (Get-Service WinRM).Status.ToString()
      listenerKeys = @($listener)
      enabled = $true
    }
  } catch {
    $state.winrm = [ordered]@{ enabled = $false; error = $_.Exception.Message }
    $state.errors += ('WinRM: ' + $_.Exception.Message)
  }

  # --- RDS Session Host role ----------------------------------------------
  Import-Module ServerManager -ErrorAction Stop
  $rdsBefore = Get-WindowsFeature -Name RDS-RD-Server
  $state.rdsFeatureBefore = [string]$rdsBefore.InstallState
  if (-not $rdsBefore.Installed) {
    $install = Install-WindowsFeature -Name RDS-RD-Server -IncludeManagementTools -ErrorAction Stop
    $state.rdsInstall = [ordered]@{
      success = [bool]$install.Success
      restartNeeded = [bool]$install.RestartNeeded
      exitCode = [string]$install.ExitCode
      featureResult = @($install.FeatureResult | ForEach-Object { [string]$_.Name })
    }
  } else {
    $state.rdsInstall = [ordered]@{ success = $true; alreadyInstalled = $true }
  }
  $rdsAfter = Get-WindowsFeature -Name RDS-RD-Server
  $state.rdsFeatureAfter = [string]$rdsAfter.InstallState
  $state.rdsInstalled = [bool]$rdsAfter.Installed
  $state.rdsConnectionBroker = [string](Get-WindowsFeature -Name RDS-Connection-Broker).InstallState

  # --- Read-only licensing/grace state (never activate/reset) --------------
  try {
    $license = Get-CimInstance SoftwareLicensingProduct -ErrorAction Stop |
      Where-Object { $_.Name -like 'Windows*' -and $_.PartialProductKey } |
      Select-Object -First 1
    if ($license) {
      $state.windowsLicense = [ordered]@{
        name = $license.Name
        status = [int]$license.LicenseStatus
        graceMinutes = [int64]$license.GracePeriodRemaining
        partialProductKeyPresent = [bool]$license.PartialProductKey
      }
    }
  } catch {
    $state.errors += ('License query: ' + $_.Exception.Message)
  }
  $gracePath = 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server\RCM\GracePeriod'
  $state.rdsGraceKeyPresent = Test-Path -LiteralPath $gracePath
  if ($state.rdsGraceKeyPresent) {
    try {
      $graceValue = Get-ItemProperty -LiteralPath $gracePath -ErrorAction Stop
      $bytes = $graceValue.GracePeriod
      if ($bytes -is [byte[]]) { $state.rdsGraceValueBytes = $bytes.Length }
    } catch {
      $state.errors += ('RDS grace query: ' + $_.Exception.Message)
    }
  }

  # --- Optional lab users (staged by the host operator, never logged) -----
  $usersFile = Join-Path $root 'lab-users.json'
  if (Test-Path -LiteralPath $usersFile) {
    try {
      $users = @(Get-Content -LiteralPath $usersFile -Raw | ConvertFrom-Json)
      $created = @()
      foreach ($user in $users) {
        $name = [string]$user.username
        if ($name -notmatch '^[A-Za-z0-9._-]{1,20}$') {
          $state.errors += ("Skipped invalid lab username: $name")
          continue
        }
        $password = [string]$user.password
        if (-not $password -or $password.Length -lt 12) {
          $state.errors += ("Skipped lab user ${name}: password shorter than 12 characters.")
          continue
        }
        if (-not (Get-LocalUser -Name $name -ErrorAction SilentlyContinue)) {
          $secure = ConvertTo-SecureString -String $password -AsPlainText -Force
          New-LocalUser -Name $name -Password $secure -PasswordNeverExpires -AccountNeverExpires -ErrorAction Stop | Out-Null
          $created += $name
        }
        foreach ($group in @($user.groups)) {
          if ($group) {
            Add-LocalGroupMember -Group ([string]$group) -Member $name -ErrorAction SilentlyContinue
          }
        }
      }
      $state.labUsersCreated = @($created)
      $state.labUsersFileProcessed = $true
    } catch {
      $state.errors += ('Lab users: ' + $_.Exception.Message)
    }
  }

  # --- Stage 2 startup task ------------------------------------------------
  $stage2 = Join-Path $root 'first-logon-stage2.ps1'
  if (-not (Test-Path -LiteralPath $stage2)) {
    throw "Stage 2 script is missing at $stage2"
  }
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $stage2)
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 45)
  Register-ScheduledTask -TaskName 'NetPlusLab-Stage2' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
  $state.stage2TaskRegistered = $true

  $state.ok = $true
  $state.finishedAt = (Get-Date).ToString('o')
  Save-LabState -Path $statePath -Value $state
  try { Stop-Transcript | Out-Null } catch { }

  # One deterministic reboot; stage 2 records the post-reboot state as SYSTEM.
  Restart-Computer -Force
} catch {
  $state.ok = $false
  $state.errors += $_.Exception.Message
  $state.finishedAt = (Get-Date).ToString('o')
  Save-LabState -Path $statePath -Value $state
  'FAILED: see first-logon.log and first-logon-state.json' | Set-Content -LiteralPath (Join-Path $root 'FAILED.txt') -Encoding UTF8
  try { Stop-Transcript | Out-Null } catch { }
  exit 1
}
