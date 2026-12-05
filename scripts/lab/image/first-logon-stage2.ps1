#requires -Version 5.1
<#
  NetPlus lab stage 2 (startup task after the stage-1 reboot).

  Records the post-reboot RDS/WinRM/network state, writes
  C:\NetPlusLab\lab-state.json and READY.txt when RDS-RD-Server is installed,
  and removes the one-shot startup task. It does not activate Windows, claim
  CALs, reset RDS grace or change licensing.
#>
$ErrorActionPreference = 'Stop'
$root = 'C:\NetPlusLab'
New-Item -ItemType Directory -Force -Path $root | Out-Null
try { Start-Transcript -Path (Join-Path $root 'stage2.log') -Append -Force | Out-Null } catch { }

$state = [ordered]@{
  stage        = 'stage2'
  startedAt    = (Get-Date).ToString('o')
  computerName = $env:COMPUTERNAME
  ok           = $false
  errors       = @()
}

try {
  $os = Get-CimInstance Win32_OperatingSystem
  $state.os = [ordered]@{ caption = $os.Caption; version = $os.Version; build = $os.BuildNumber; arch = $os.OSArchitecture }
  $state.winrmService = (Get-Service WinRM -ErrorAction SilentlyContinue).Status.ToString()
  $state.winrmListeners = @(Get-ChildItem WSMan:\localhost\Listener -ErrorAction SilentlyContinue | ForEach-Object { $_.Keys } | Sort-Object -Unique)

  $state.rdsFeature = [string](Get-WindowsFeature -Name RDS-RD-Server).InstallState
  $state.rdsInstalled = [bool](Get-WindowsFeature -Name RDS-RD-Server).Installed
  $state.rdsConnectionBroker = [string](Get-WindowsFeature -Name RDS-Connection-Broker).InstallState

  $state.pendingReboot = [bool](
    (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending') -or
    (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired')
  )

  $state.network = @(Get-NetIPConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPv4Address } | ForEach-Object {
    [ordered]@{
      interface = $_.InterfaceAlias
      addresses = @($_.IPv4Address | ForEach-Object { $_.IPAddress })
      gateway   = @($_.IPv4DefaultGateway | ForEach-Object { $_.NextHop })
    }
  })

  try {
    $license = Get-CimInstance SoftwareLicensingProduct -ErrorAction Stop |
      Where-Object { $_.Name -like 'Windows*' -and $_.PartialProductKey } |
      Select-Object -First 1
    if ($license) {
      $state.windowsLicense = [ordered]@{
        name         = $license.Name
        status       = [int]$license.LicenseStatus
        graceMinutes = [int64]$license.GracePeriodRemaining
      }
    }
  } catch { $state.errors += ('License query: ' + $_.Exception.Message) }

  $gracePath = 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server\RCM\GracePeriod'
  $state.rdsGraceKeyPresent = Test-Path -LiteralPath $gracePath
  if ($state.rdsGraceKeyPresent) {
    try {
      $bytes = (Get-ItemProperty -LiteralPath $gracePath -ErrorAction Stop).GracePeriod
      if ($bytes -is [byte[]]) { $state.rdsGraceValueBytes = $bytes.Length }
    } catch { $state.errors += ('RDS grace query: ' + $_.Exception.Message) }
  }

  $state.ok = [bool]$state.rdsInstalled
  $state.completedAt = (Get-Date).ToString('o')
  $state | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $root 'lab-state.json') -Encoding UTF8

  if ($state.rdsInstalled) {
    @(
      'NetPlus lab is RDS-ready (evaluation/lab only).',
      ('Computer: ' + $env:COMPUTERNAME),
      ('OS: ' + $state.os.caption + ' ' + $state.os.version + ' build ' + $state.os.build),
      ('RDS-RD-Server: ' + $state.rdsFeature),
      'RDS-Connection-Broker: intentionally not installed (single host).',
      'No activation, product key, RDS CAL installation, grace reset or termsrv patch.',
      ('Recorded: ' + $state.completedAt)
    ) | Set-Content -LiteralPath (Join-Path $root 'READY.txt') -Encoding UTF8
  } else {
    @(
      'RDS-RD-Server is not installed; see lab-state.json and stage2.log.',
      'No licensing bypass will be attempted.'
    ) | Set-Content -LiteralPath (Join-Path $root 'FAILED.txt') -Encoding UTF8
  }
} catch {
  $state.ok = $false
  $state.errors += $_.Exception.Message
  $state.completedAt = (Get-Date).ToString('o')
  $state | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $root 'lab-state.json') -Encoding UTF8
  ('FAILED: ' + $_.Exception.Message) | Set-Content -LiteralPath (Join-Path $root 'FAILED.txt') -Encoding UTF8
} finally {
  try { Unregister-ScheduledTask -TaskName 'NetPlusLab-Stage2' -Confirm:$false -ErrorAction SilentlyContinue | Out-Null } catch { }
  try { Stop-Transcript | Out-Null } catch { }
}
