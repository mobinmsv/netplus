#requires -Version 5.1
<#
.SYNOPSIS
  Fixed, allowlisted local operations for the NetPlus Manager Electron app.

.DESCRIPTION
  Runs as the signed-in user for read-only status calls and is launched through
  a UAC-elevated PowerShell window for service, settings, super-admin and
  autostart changes. Inputs arrive in a JSON payload file; the result is
  written as JSON to the result file. Passwords never appear in argv or logs.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][ValidateSet('status', 'service', 'settings-get', 'settings-apply', 'admin-list', 'admin-reset', 'agent-autostart')][string]$Action,
  [Parameter(Mandatory = $true)][string]$PayloadFile,
  [Parameter(Mandatory = $true)][string]$ResultFile
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$script:InstallRoot = if (-not [string]::IsNullOrWhiteSpace($env:NETPLUS_INSTALL_ROOT)) {
  [System.IO.Path]::GetFullPath($env:NETPLUS_INSTALL_ROOT)
} else {
  Split-Path -Parent $PSScriptRoot
}
$script:DataDir = Join-Path $env:ProgramData 'NetPlus'
$script:ServiceNames = @('NetPlusPostgres', 'NetPlusAPI', 'NetPlusTLS', 'NetPlusHostAgent')
$script:TaskName = 'NetPlusHostAgent'

function Write-Result {
  param([System.Collections.IDictionary]$Result)
  $json = $Result | ConvertTo-Json -Depth 10 -Compress
  [System.IO.File]::WriteAllText($ResultFile, $json, $script:Utf8NoBom)
}

function Assert-Admin {
  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'این عملیات به دسترسی Administrator و تأیید پنجره UAC نیاز دارد.'
  }
}

function Get-Payload {
  if (-not (Test-Path -LiteralPath $PayloadFile -PathType Leaf)) { return @{} }
  $raw = [System.IO.File]::ReadAllText($PayloadFile, [System.Text.Encoding]::UTF8)
  if ([string]::IsNullOrWhiteSpace($raw)) { return @{} }
  $parsed = $raw | ConvertFrom-Json
  $result = @{}
  if ($null -ne $parsed) {
    foreach ($prop in $parsed.PSObject.Properties) { $result[$prop.Name] = $prop.Value }
  }
  return $result
}

function Get-StringValue {
  param([hashtable]$Payload, [string]$Name, [string]$Default = '')
  if (-not $Payload.ContainsKey($Name) -or $null -eq $Payload[$Name]) { return $Default }
  return ([string]$Payload[$Name])
}

function Get-BoolValue {
  param([hashtable]$Payload, [string]$Name, [bool]$Default = $false)
  if (-not $Payload.ContainsKey($Name) -or $null -eq $Payload[$Name]) { return $Default }
  return [bool]$Payload[$Name]
}

function Read-JsonFile {
  param([string]$Path)
  try {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
    $raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
  } catch {
    return $null
  }
  if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
  return ($raw | ConvertFrom-Json)
}

function Get-Manifest {
  return Read-JsonFile (Join-Path $script:InstallRoot 'install-manifest.json')
}

function Get-RepairPath {
  return (Join-Path $script:DataDir 'repair.json')
}

function Get-ServicesStatus {
  $items = @()
  foreach ($name in $script:ServiceNames) {
    $svc = Get-Service -Name $name -ErrorAction SilentlyContinue
    if ($null -eq $svc) {
      $items += [ordered]@{ name = $name; exists = $false; status = 'NotInstalled'; displayName = $name }
    } else {
      $items += [ordered]@{ name = $name; exists = $true; status = [string]$svc.Status; displayName = [string]$svc.DisplayName }
    }
  }
  return $items
}

function Get-HealthResult {
  $manifest = Get-Manifest
  $port = 8080
  if ($null -ne $manifest -and $null -ne $manifest.httpPort) { $port = [int]$manifest.httpPort }
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri ('http://127.0.0.1:' + $port + '/health') -TimeoutSec 3
    return [ordered]@{ ok = ($response.StatusCode -eq 200); status = [int]$response.StatusCode }
  } catch {
    return [ordered]@{ ok = $false; detail = $_.Exception.Message }
  }
}

function Write-StatusResult {
  Write-Result @{
    ok = $true
    services = @(Get-ServicesStatus)
    health = (Get-HealthResult)
    manifest = (Get-Manifest)
    installRoot = $script:InstallRoot
  }
}

function Get-SettingsResult {
  $manifest = Get-Manifest
  $repair = Read-JsonFile (Get-RepairPath)
  $source = if ($null -ne $repair) { $repair } else { $manifest }
  $settings = [ordered]@{
    publicHost = if ($null -ne $source -and $null -ne $source.publicHost) { [string]$source.publicHost } else { 'localhost' }
    httpPort = if ($null -ne $source -and $null -ne $source.httpPort) { [int]$source.httpPort } else { 8080 }
    tlsPort = if ($null -ne $source -and $null -ne $source.tlsPort) { [int]$source.tlsPort } else { 8443 }
    useHttps = if ($null -ne $source -and $null -ne $source.useHttps) { [bool]$source.useHttps } else { $false }
    lanHttp = if ($null -ne $source -and $null -ne $source.lanHttp) { [bool]$source.lanHttp } else { $false }
  }
  return [ordered]@{ settings = $settings; manifest = $manifest; installRoot = $script:InstallRoot }
}

function Read-DatabaseUrl {
  $envPath = Join-Path $script:InstallRoot 'server\api\.env'
  if (-not (Test-Path -LiteralPath $envPath -PathType Leaf)) { throw 'فایل تنظیمات سرور (server\api\.env) پیدا نشد.' }
  foreach ($line in [System.IO.File]::ReadAllLines($envPath)) {
    if ($line -match '^\s*DATABASE_URL\s*=\s*(.+?)\s*$') { return $matches[1] }
  }
  throw 'DATABASE_URL در تنظیمات سرور پیدا نشد.'
}

function ConvertTo-ProcessArgument {
  param([string]$Value)
  if ($null -eq $Value) { return '""' }
  if ($Value -notmatch '[\s"]') { return $Value }
  return '"' + ($Value -replace '"', '\"') + '"'
}

function Invoke-NodeBootstrap {
  param([string[]]$Arguments)
  $node = Join-Path $script:InstallRoot 'runtime\node\node.exe'
  $bootstrap = Join-Path $script:InstallRoot 'server\api\dist\bootstrap.js'
  if (-not (Test-Path -LiteralPath $node -PathType Leaf)) { throw 'اجرای Node نصب‌شده پیدا نشد.' }
  if (-not (Test-Path -LiteralPath $bootstrap -PathType Leaf)) { throw 'ابزار bootstrap سرور پیدا نشد.' }
  $databaseUrl = Read-DatabaseUrl
  $allArgs = @($bootstrap) + $Arguments + @('--database-url', $databaseUrl)
  $argLine = ($allArgs | ForEach-Object { ConvertTo-ProcessArgument $_ }) -join ' '
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $node
  $psi.Arguments = $argLine
  $psi.WorkingDirectory = (Join-Path $script:InstallRoot 'server\api')
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
  $psi.RedirectStandardInput = $true
  $process = New-Object System.Diagnostics.Process
  $process.StartInfo = $psi
  [void]$process.Start()
  $process.StandardInput.Close()
  $stdout = $process.StandardOutput.ReadToEnd()
  $stderr = $process.StandardError.ReadToEnd()
  $process.WaitForExit()
  if ($process.ExitCode -ne 0) {
    $detail = ($stderr + "`n" + $stdout).Trim()
    if ($detail.Length -gt 800) { $detail = $detail.Substring($detail.Length - 800) }
    throw ('ابزار مدیریت پایگاه‌داده خطا داد: ' + $detail)
  }
  return $stdout
}

function Set-RestrictedFileAcl {
  param([string]$Path)
  try {
    & icacls.exe $Path /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F' 2>&1 | Out-Null
  } catch { }
}

try {
switch ($Action) {
  'status' {
    Write-StatusResult
    break
  }
  'settings-get' {
    $r = Get-SettingsResult
    $out = @{ ok = $true; settings = $r.settings; manifest = $r.manifest; installRoot = $r.installRoot }
    Write-Result $out
    break
  }
  'service' {
    Assert-Admin
    $payload = Get-Payload
    $name = Get-StringValue $payload 'name'
    $serviceAction = Get-StringValue $payload 'action'
    if ($script:ServiceNames -notcontains $name) { throw 'سرویس انتخاب‌شده مجاز نیست.' }
    if (@('start', 'stop', 'restart') -notcontains $serviceAction) { throw 'عملیات سرویس مجاز نیست.' }
    $svc = Get-Service -Name $name -ErrorAction SilentlyContinue
    if ($null -eq $svc) { throw "سرویس $name روی این رایانه نصب نشده است." }
    if ($serviceAction -eq 'stop' -or $serviceAction -eq 'restart') {
      if ($name -eq 'NetPlusAPI') {
        $tls = Get-Service -Name 'NetPlusTLS' -ErrorAction SilentlyContinue
        if ($null -ne $tls -and $tls.Status -ne 'Stopped') {
          Stop-Service -Name 'NetPlusTLS' -Force -ErrorAction SilentlyContinue
        }
      }
      if ($svc.Status -ne 'Stopped') {
        if ($name -eq 'NetPlusPostgres') {
          $api = Get-Service -Name 'NetPlusAPI' -ErrorAction SilentlyContinue
          if ($null -ne $api -and $api.Status -ne 'Stopped') {
            Stop-Service -Name 'NetPlusAPI' -Force -ErrorAction SilentlyContinue
          }
        }
        Stop-Service -Name $name -Force -ErrorAction Stop
        $svc.WaitForStatus('Stopped', (New-Object TimeSpan 0, 0, 30))
      }
    }
    if ($serviceAction -eq 'start' -or $serviceAction -eq 'restart') {
      if ($name -eq 'NetPlusPostgres') {
        $api = Get-Service -Name 'NetPlusAPI' -ErrorAction SilentlyContinue
        if ($null -ne $api -and $serviceAction -eq 'restart') {
          if ($api.Status -ne 'Running') {
            Start-Service -Name 'NetPlusAPI' -ErrorAction Stop
            $api.WaitForStatus('Running', (New-Object TimeSpan 0, 0, 30))
          }
          $tls = Get-Service -Name 'NetPlusTLS' -ErrorAction SilentlyContinue
          if ($null -ne $tls -and $tls.Status -eq 'Stopped') {
            Start-Service -Name 'NetPlusTLS' -ErrorAction SilentlyContinue
          }
        }
      }
      if ($name -eq 'NetPlusAPI') {
        $pg = Get-Service -Name 'NetPlusPostgres' -ErrorAction SilentlyContinue
        if ($null -ne $pg -and $pg.Status -ne 'Running') {
          Start-Service -Name 'NetPlusPostgres' -ErrorAction Stop
          $pg.WaitForStatus('Running', (New-Object TimeSpan 0, 0, 30))
        }
      }
      if ($svc.Status -ne 'Running') {
        Start-Service -Name $name -ErrorAction Stop
        $svc.WaitForStatus('Running', (New-Object TimeSpan 0, 0, 30))
      }
      if ($name -eq 'NetPlusAPI') {
        $tls = Get-Service -Name 'NetPlusTLS' -ErrorAction SilentlyContinue
        if ($null -ne $tls -and $tls.Status -eq 'Stopped') {
          Start-Service -Name 'NetPlusTLS' -ErrorAction SilentlyContinue
        }
      }
    }
    Start-Sleep -Milliseconds 700
    Write-StatusResult
    break
  }
  'settings-apply' {
    Assert-Admin
    $payload = Get-Payload
    $manifest = Get-Manifest
    $repairPath = Get-RepairPath
    $repair = Read-JsonFile $repairPath
    if ($null -eq $repair) {
      if ($null -eq $manifest) { throw 'فایل تنظیمات نصب پیدا نشد.' }
      $repair = [pscustomobject]@{
        installDir = $script:InstallRoot
        dataDir = $script:DataDir
        publicHost = $manifest.publicHost
        httpPort = $manifest.httpPort
        bindAll = $manifest.bindAll
        allowFirewall = $manifest.allowFirewall
        embeddedDatabase = $true
        databasePort = $manifest.databasePort
        useHttps = $manifest.useHttps
        lanHttp = $manifest.lanHttp
        tlsPort = $manifest.tlsPort
        certFile = $manifest.certFile
        keyFile = $manifest.keyFile
        trustLocalCa = $manifest.trustLocalCa
        startService = $true
        createDatabase = $false
        runSeed = $false
        buildOnly = $true
      }
    }
    $existing = @{}
    foreach ($prop in $repair.PSObject.Properties) { $existing[$prop.Name] = $prop.Value }
    $publicHost = if ($payload.ContainsKey('publicHost')) { ([string]$payload['publicHost']).Trim() } else { [string]$existing['publicHost'] }
    if ([string]::IsNullOrWhiteSpace($publicHost) -or $publicHost.Length -gt 120 -or $publicHost -notmatch '^[A-Za-z0-9._:-]+$') {
      throw 'نشانی میزبان عمومی معتبر نیست (بدون http://، فاصله یا مسیر).'
    }
    $httpPort = if ($payload.ContainsKey('httpPort')) { [int]$payload['httpPort'] } else { [int]$existing['httpPort'] }
    $tlsPort = if ($payload.ContainsKey('tlsPort')) { [int]$payload['tlsPort'] } else { [int]$existing['tlsPort'] }
    if ($httpPort -lt 1 -or $httpPort -gt 65535 -or $tlsPort -lt 1 -or $tlsPort -gt 65535) { throw 'شماره‌ی پورت باید بین 1 تا 65535 باشد.' }
    $useHttps = if ($payload.ContainsKey('useHttps')) { [bool]$payload['useHttps'] } else { [bool]$existing['useHttps'] }
    $lanHttp = if ($payload.ContainsKey('lanHttp')) { [bool]$payload['lanHttp'] } else { [bool]$existing['lanHttp'] }
    if ($useHttps -and $lanHttp) { throw 'حالت HTTPS و دسترسی LAN با HTTP هم‌زمان ممکن نیست.' }
    $databasePort = if ($existing.ContainsKey('databasePort') -and $null -ne $existing['databasePort']) { [int]$existing['databasePort'] } else { 55432 }
    if (-not $useHttps -and $httpPort -eq $databasePort) { throw 'پورت API نباید با پورت پایگاه‌داده یکسان باشد.' }
    $existing['publicHost'] = $publicHost
    $existing['httpPort'] = $httpPort
    $existing['tlsPort'] = $tlsPort
    $existing['useHttps'] = $useHttps
    $existing['lanHttp'] = $lanHttp
    $existing['installDir'] = $script:InstallRoot
    $existing['dataDir'] = $script:DataDir
    $existing['startService'] = $true
    $existing['runSeed'] = $false
    $existing['createDatabase'] = $false

    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $backupDir = Join-Path $script:DataDir ('backups\settings-' + $stamp)
    New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
    $envPath = Join-Path $script:InstallRoot 'server\api\.env'
    $manifestPath = Join-Path $script:InstallRoot 'install-manifest.json'
    Copy-Item -LiteralPath $repairPath -Destination (Join-Path $backupDir 'repair.json') -Force -ErrorAction SilentlyContinue
    Copy-Item -LiteralPath $envPath -Destination (Join-Path $backupDir 'api.env') -Force -ErrorAction SilentlyContinue
    Copy-Item -LiteralPath $manifestPath -Destination (Join-Path $backupDir 'install-manifest.json') -Force -ErrorAction SilentlyContinue

    $tempConfig = Join-Path $script:DataDir ('manager-settings-' + $stamp + '.json')
    $logPath = Join-Path $script:DataDir ('logs\manager-settings-' + $stamp + '.log')
    New-Item -ItemType Directory -Path (Split-Path -Parent $logPath) -Force | Out-Null
    $configObject = [pscustomobject]$existing
    [System.IO.File]::WriteAllText($tempConfig, ($configObject | ConvertTo-Json -Depth 6), $script:Utf8NoBom)
    Set-RestrictedFileAcl $tempConfig
    $installScript = Join-Path $script:InstallRoot 'scripts\install-server.ps1'
    if (-not (Test-Path -LiteralPath $installScript -PathType Leaf)) { throw 'اسکریپت install-server.ps1 پیدا نشد.' }
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $psi.Arguments = '-NoProfile -ExecutionPolicy Bypass -File ' + (ConvertTo-ProcessArgument $installScript) + ' -ConfigPath ' + (ConvertTo-ProcessArgument $tempConfig) + ' -Repair'
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $psi
    [void]$process.Start()
    $stdout = $process.StandardOutput.ReadToEnd()
    $stderr = $process.StandardError.ReadToEnd()
    $process.WaitForExit()
    $combined = ($stdout + "`n" + $stderr).Trim()
    try { [System.IO.File]::WriteAllText($logPath, $combined, $script:Utf8NoBom) } catch { }
    Remove-Item -LiteralPath $tempConfig -Force -ErrorAction SilentlyContinue
    if ($process.ExitCode -ne 0) {
      Copy-Item -LiteralPath (Join-Path $backupDir 'repair.json') -Destination $repairPath -Force -ErrorAction SilentlyContinue
      Copy-Item -LiteralPath (Join-Path $backupDir 'api.env') -Destination $envPath -Force -ErrorAction SilentlyContinue
      Copy-Item -LiteralPath (Join-Path $backupDir 'install-manifest.json') -Destination $manifestPath -Force -ErrorAction SilentlyContinue
      $tail = if ($combined.Length -gt 700) { $combined.Substring($combined.Length - 700) } else { $combined }
      throw ('اعمال تنظیمات ناموفق بود؛ فایل‌های قبلی بازگردانی شدند. ' + $tail)
    }
    $result = Get-SettingsResult
    Write-Result @{ ok = $true; settings = $result.settings; manifest = $result.manifest; backup = $backupDir; log = $logPath }
    break
  }
  'admin-list' {
    $stdout = Invoke-NodeBootstrap @('--list-super-admins')
    $line = ($stdout -split "`r?`n" | Where-Object { $_ -like 'NETPLUS_SUPER_ADMINS *' } | Select-Object -Last 1)
    if ([string]::IsNullOrWhiteSpace($line)) { throw 'فهرست سوپرادمین‌ها دریافت نشد.' }
    $json = $line.Substring('NETPLUS_SUPER_ADMINS '.Length) | ConvertFrom-Json
    Write-Result @{ ok = $true; admins = @($json.admins) }
    break
  }
  'admin-reset' {
    Assert-Admin
    $payload = Get-Payload
    $create = Get-BoolValue $payload 'create' $false
    $username = Get-StringValue $payload 'username'
    $passwordFile = Get-StringValue $payload 'passwordFile'
    if ([string]::IsNullOrWhiteSpace($username)) { throw 'نام کاربری الزامی است.' }
    if ([string]::IsNullOrWhiteSpace($passwordFile) -or -not (Test-Path -LiteralPath $passwordFile -PathType Leaf)) { throw 'فایل موقت رمز عبور پیدا نشد.' }
    $args = @()
    if ($create) {
      $args += '--create-super-admin'
    } else {
      $userId = Get-StringValue $payload 'userId'
      if ($userId -notmatch '^[0-9a-fA-F-]{36}$') { throw 'شناسه‌ی حساب سوپرادمین معتبر نیست.' }
      $args += @('--reset-super-admin', '--user-id', $userId)
    }
    $args += @('--admin-username', $username, '--admin-password-file', $passwordFile)
    try {
      $stdout = Invoke-NodeBootstrap $args
    } finally {
      Remove-Item -LiteralPath $passwordFile -Force -ErrorAction SilentlyContinue
    }
    $line = ($stdout -split "`r?`n" | Where-Object { $_ -like 'NETPLUS_ADMIN_RESET *' } | Select-Object -Last 1)
    if ([string]::IsNullOrWhiteSpace($line)) { throw 'نتیجه‌ی تغییر سوپرادمین دریافت نشد.' }
    $json = $line.Substring('NETPLUS_ADMIN_RESET '.Length) | ConvertFrom-Json
    Write-Result @{ ok = $true; userId = [string]$json.userId; orgId = [string]$json.orgId; created = $create }
    break
  }
  'agent-autostart' {
    Assert-Admin
    $payload = Get-Payload
    $enabled = Get-BoolValue $payload 'enabled' $false
    $exePath = Get-StringValue $payload 'exePath'
    $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    $startupShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'NetPlus Host Agent.lnk'
    Remove-ItemProperty -Path $runKey -Name 'NetPlusHostAgent' -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $startupShortcut -Force -ErrorAction SilentlyContinue
    if ($enabled) {
      if ([string]::IsNullOrWhiteSpace($exePath) -or -not (Test-Path -LiteralPath $exePath -PathType Leaf)) { throw 'برنامه‌ی NetPlus Manager پیدا نشد.' }
      $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
      $taskArgs = '/Create /TN "' + $script:TaskName + '" /TR "\"' + $exePath + '\" --autostart" /SC ONLOGON /RL HIGHEST /RU "' + $user + '" /IT /F'
      $proc = Start-Process -FilePath 'schtasks.exe' -ArgumentList $taskArgs -Wait -PassThru -WindowStyle Hidden
      if ($proc.ExitCode -ne 0) { throw 'ثبت Scheduled Task ناموفق بود.' }
      $query = & schtasks.exe /Query /TN $script:TaskName 2>&1 | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'Scheduled Task پس از ثبت پیدا نشد.' }
      Write-Result @{ ok = $true; enabled = $true }
    } else {
      & schtasks.exe /Delete /TN $script:TaskName /F 2>&1 | Out-Null
      $stillExists = $false
      $query = & schtasks.exe /Query /TN $script:TaskName 2>&1 | Out-Null
      if ($LASTEXITCODE -eq 0) { $stillExists = $true }
      if ($stillExists) { throw 'حذف Scheduled Task ناموفق بود.' }
      Write-Result @{ ok = $true; enabled = $false }
    }
    break
  }
}
} catch {
  Write-Result @{ ok = $false; error = [string]$_.Exception.Message }
}
