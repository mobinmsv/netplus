#requires -Version 5.1
<#
.SYNOPSIS
  NetPlus 0.1.0-beta.2 standalone installer payload script.

.DESCRIPTION
  Runs elevated after the Inno Setup files have been copied. It creates and
  starts an isolated PostgreSQL 16 cluster under C:\ProgramData\NetPlus,
  applies migrations, creates the first administrator from the wizard, writes
  the runtime configuration, installs WinSW services and performs health
  checks.

  Secrets are never printed. The administrator password exists only in the
  installer config file until the seed completes. Database credentials are
  stored in a SYSTEM/Administrators-only credentials file so a later upgrade
  can reconnect without asking for them again.

  This script is part of the installer, not the product build.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ConfigPath,
  [switch]$Repair,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# Inno Setup may launch [Run] entries with the original (filtered) user token
# even when Setup itself is elevated. Database/service installation needs the
# elevated token, so re-launch once and propagate the real exit code.
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-ConfigPath', ('"' + $ConfigPath + '"'))
  if ($Repair) { $argList += '-Repair' }
  if ($DryRun) { $argList += '-DryRun' }
  $elevated = Start-Process -FilePath 'powershell.exe' -ArgumentList $argList -Verb RunAs -Wait -PassThru
  exit $elevated.ExitCode
}

$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$script:LogPath = $null
$script:InstallDir = $null
$script:DataDir = $null
$script:PgBin = $null
$script:PgData = $null
$script:PgPort = 55432

function Write-Log {
  param([string]$Message, [string]$Level = 'INFO')
  $line = ('[{0}] [{1}] {2}' -f (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'), $Level, $Message)
  Write-Host $line
  if ($script:LogPath) {
    try { Add-Content -LiteralPath $script:LogPath -Value $line -Encoding UTF8 } catch { }
  }
}

function Get-ConfigValue {
  param($Object, [string]$Name, $Default = $null)
  if ($null -eq $Object) { return $Default }
  $prop = $Object.PSObject.Properties[$Name]
  if ($null -eq $prop -or $null -eq $prop.Value) { return $Default }
  return $prop.Value
}

function Resolve-FullPath {
  param([string]$Path)
  return [System.IO.Path]::GetFullPath($Path).TrimEnd([char[]]@('\', '/'))
}

function New-RandomHex {
  param([int]$ByteCount = 48)
  $bytes = New-Object byte[] $ByteCount
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

function Set-RestrictedAcl {
  param([string]$Path)
  if ($DryRun) {
    Write-Log "DRY RUN: would restrict ACL on $Path" 'DEBUG'
    return
  }
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $grant = 'F'
  if (Test-Path -LiteralPath $Path -PathType Container) { $grant = '(OI)(CI)F' }
  & icacls.exe $Path /inheritance:r /grant:r "*S-1-5-18:$grant" "*S-1-5-32-544:$grant" | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Write-Log "WARN: icacls failed for $Path (exit $LASTEXITCODE)" 'WARN'
  }
}

function Add-CurrentUserAcl {
  param([string]$Path)
  if ($DryRun) { return }
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $grant = 'F'
  if (Test-Path -LiteralPath $Path -PathType Container) { $grant = '(OI)(CI)F' }
  & icacls.exe $Path /grant:r "*${sid}:$grant" | Out-Null
}

function Remove-CurrentUserAcl {
  param([string]$Path)
  if ($DryRun) { return }
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  & icacls.exe $Path /remove:g "*${sid}" /T /C 2>&1 | Out-Null
  # Re-apply the intended root ACL after removing the temporary user grant.
  Set-RestrictedAcl $Path
}

function Invoke-Node {
  param([string[]]$Arguments, [string]$Label)
  Write-Log "Running $Label"
  Push-Location $script:ApiDir
  try {
    $output = & $script:NodePath @Arguments 2>&1
    $exitCode = $LASTEXITCODE
  } finally {
    Pop-Location
  }
  foreach ($line in $output) {
    $text = [string]$line
    if ($text.Trim().Length -gt 0) { Write-Log ("$Label`: " + $text) }
  }
  if ($exitCode -ne 0) {
    throw "$Label failed with exit code $exitCode. See $script:LogPath"
  }
}

function Quote-NativeArg {
  param([string]$Value)
  if ($Value -match '[\s"]') { return '"' + $Value.Replace('"', '\"') + '"' }
  return $Value
}

function Invoke-PgTool {
  param(
    [string]$Tool,
    [string[]]$Arguments,
    [string]$Label,
    [string]$Password = ''
  )
  $exe = Join-Path $script:PgBin ($Tool + '.exe')
  if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "PostgreSQL tool missing: $exe" }
  $hadPassword = $null -ne [Environment]::GetEnvironmentVariable('PGPASSWORD', 'Process')
  $oldPassword = [Environment]::GetEnvironmentVariable('PGPASSWORD', 'Process')
  if ($Password) { [Environment]::SetEnvironmentVariable('PGPASSWORD', $Password, 'Process') }
  $output = @()
  try {
    # pg_ctl start/restart spawns postgres.exe, which inherits the parent's
    # stdout handle. Capturing that handle through a PowerShell pipeline makes
    # the installer wait until PostgreSQL exits. Redirect to files instead.
    $usesLongLivedChild = ($Tool -eq 'pg_ctl') -and (($Arguments -contains 'start') -or ($Arguments -contains 'restart'))
    if ($usesLongLivedChild) {
      $outFile = Join-Path $env:TEMP ('netplus-pg-' + [guid]::NewGuid().ToString('N') + '.out')
      # Use cmd.exe for OS-level file redirection. PowerShell pipeline
      # redirection can wait for the long-lived postgres.exe child that
      # inherits the handle.
      $argLine = (($Arguments | ForEach-Object { Quote-NativeArg ([string]$_) }) -join ' ')
      $cmdLine = '"' + $exe + '" ' + $argLine + ' > "' + $outFile + '" 2>&1'
      & cmd.exe /d /c $cmdLine
      $exitCode = $LASTEXITCODE
      # Do not read the redirection file: postgres.exe keeps it open and a
      # blocking read can hang the installer. Exit code and pg_isready are the
      # authoritative checks.
      Remove-Item -LiteralPath $outFile -Force -ErrorAction SilentlyContinue
      if ($null -eq $exitCode) { $exitCode = 1 }
    } else {
      $output = & $exe @Arguments 2>&1
      $exitCode = $LASTEXITCODE
    }
  } finally {
    if ($hadPassword) { [Environment]::SetEnvironmentVariable('PGPASSWORD', $oldPassword, 'Process') }
    else { [Environment]::SetEnvironmentVariable('PGPASSWORD', $null, 'Process') }
  }
  foreach ($line in $output) {
    $text = [string]$line
    if ($text.Trim().Length -gt 0) { Write-Log ("$Label`: " + $text) }
  }
  if ($exitCode -ne 0) { throw "$Label failed with exit code $exitCode" }
}

function Get-EnvValue {
  param([string]$EnvPath, [string]$Name)
  if (-not (Test-Path -LiteralPath $EnvPath -PathType Leaf)) { return $null }
  foreach ($line in Get-Content -LiteralPath $EnvPath) {
    if ($line -match ('^' + [regex]::Escape($Name) + '=(.*)$')) {
      $value = $Matches[1].Trim()
      if ($value.StartsWith('"') -and $value.EndsWith('"') -and $value.Length -ge 2) {
        $value = $value.Substring(1, $value.Length - 2)
      }
      return $value
    }
  }
  return $null
}

function Write-EnvLine {
  param([System.Collections.Generic.List[string]]$Lines, [string]$Name, [string]$Value)
  if ($Value -match '[\s#"]') {
    $escaped = $Value.Replace('"', '\"')
    $Lines.Add(('{0}="{1}"' -f $Name, $escaped))
  } else {
    $Lines.Add(('{0}={1}' -f $Name, $Value))
  }
}

function Write-WinSWXml {
  param(
    [string]$Path,
    [string]$Id,
    [string]$DisplayName,
    [string]$Description,
    [string]$Executable,
    [string]$Arguments,
    [string]$WorkingDirectory,
    [string]$LogPath,
    [hashtable]$Environment = @{}
  )
  $xml = New-Object System.Text.StringBuilder
  [void]$xml.AppendLine('<?xml version="1.0" encoding="utf-8"?>')
  [void]$xml.AppendLine('<service>')
  [void]$xml.AppendLine(('  <id>{0}</id>' -f [System.Security.SecurityElement]::Escape($Id)))
  [void]$xml.AppendLine(('  <name>{0}</name>' -f [System.Security.SecurityElement]::Escape($DisplayName)))
  [void]$xml.AppendLine(('  <description>{0}</description>' -f [System.Security.SecurityElement]::Escape($Description)))
  [void]$xml.AppendLine(('  <executable>{0}</executable>' -f [System.Security.SecurityElement]::Escape($Executable)))
  [void]$xml.AppendLine(('  <arguments>{0}</arguments>' -f [System.Security.SecurityElement]::Escape($Arguments)))
  [void]$xml.AppendLine(('  <workingdirectory>{0}</workingdirectory>' -f [System.Security.SecurityElement]::Escape($WorkingDirectory)))
  [void]$xml.AppendLine(('  <logpath>{0}</logpath>' -f [System.Security.SecurityElement]::Escape($LogPath)))
  [void]$xml.AppendLine('  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>8</keepFiles></log>')
  [void]$xml.AppendLine('  <stoptimeout>20sec</stoptimeout>')
  [void]$xml.AppendLine('  <onfailure action="restart" delay="10 sec"/>')
  [void]$xml.AppendLine('  <resetfailure>1 hour</resetfailure>')
  foreach ($key in $Environment.Keys) {
    [void]$xml.AppendLine(('  <env name="{0}" value="{1}"/>' -f [System.Security.SecurityElement]::Escape($key), [System.Security.SecurityElement]::Escape([string]$Environment[$key])))
  }
  [void]$xml.AppendLine('</service>')
  [System.IO.File]::WriteAllText($Path, $xml.ToString(), $script:Utf8NoBom)
}

function Install-WinSWService {
  param([string]$Name, [string]$ExePath, [bool]$Start, [string]$Dependency = '')
  if ($DryRun) {
    Write-Log "DRY RUN: would install service $Name from $ExePath" 'WARN'
    return
  }
  if (-not (Test-Path -LiteralPath $ExePath -PathType Leaf)) {
    throw "Service wrapper not found: $ExePath"
  }
  Write-Log "Installing service $Name"
  & $ExePath stop 2>&1 | Out-Null
  & $ExePath uninstall 2>&1 | Out-Null
  $installOutput = & $ExePath install 2>&1
  $installExit = $LASTEXITCODE
  foreach ($line in $installOutput) { Write-Log ("$Name install: " + [string]$line) }
  if ($installExit -ne 0) { throw "Service $Name install failed with exit code $installExit" }
  if ($Dependency) {
    & sc.exe config $Name depend= $Dependency 2>&1 | ForEach-Object { Write-Log ("$Name dependency: " + [string]$_) }
  }
  & sc.exe failure $Name reset= 86400 actions= restart/5000/restart/15000/restart/30000 2>&1 | Out-Null
  if (-not $Start) {
    Write-Log "Service $Name installed but not started (StartService is off)"
    return
  }
  $startOutput = & $ExePath start 2>&1
  $startExit = $LASTEXITCODE
  foreach ($line in $startOutput) { Write-Log ("$Name start: " + [string]$line) }
  Start-Sleep -Seconds 2
  $status = & $ExePath status 2>&1
  Write-Log ("Service {0} status: {1}" -f $Name, (($status | ForEach-Object { [string]$_ }) -join ' '))
  if ($startExit -ne 0) { throw "Service $Name start failed with exit code $startExit" }
}

function Remove-WinSWService {
  param([string]$Name, [string]$ExePath)
  if ($DryRun) {
    Write-Log "DRY RUN: would remove service $Name" 'DEBUG'
    return
  }
  if (Test-Path -LiteralPath $ExePath -PathType Leaf) {
    & $ExePath stop 2>&1 | Out-Null
    & $ExePath uninstall 2>&1 | Out-Null
  } else {
    & sc.exe stop $Name 2>&1 | Out-Null
    & sc.exe delete $Name 2>&1 | Out-Null
  }
  Write-Log "Service $Name removed (if it existed)"
}

function Write-Caddyfile {
  param(
    [string]$Path,
    [string]$SiteHost,
    [int]$TlsPort,
    [int]$ApiPort,
    [bool]$BindAll,
    [string]$CertFile,
    [string]$KeyFile,
    [bool]$UseInternalCa
  )
  $storage = (Join-Path $script:DataDir 'caddy-data').Replace('\', '/')
  $site = $SiteHost
  if ($site.Contains(':')) { $site = '[' + $site + ']' }
  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add('{')
  $lines.Add('  admin off')
  $lines.Add('  auto_https disable_redirects')
  $lines.Add(('  storage file_system "{0}"' -f $storage))
  $lines.Add('}')
  $lines.Add(('https://{0}:{1} {{' -f $site, $TlsPort))
  if (-not $BindAll) { $lines.Add('  bind 127.0.0.1') }
  if ($UseInternalCa) {
    $lines.Add('  tls internal')
  } else {
    $lines.Add(('  tls "{0}" "{1}"' -f $CertFile.Replace('\', '/'), $KeyFile.Replace('\', '/')))
  }
  $lines.Add(('  reverse_proxy 127.0.0.1:{0}' -f $ApiPort))
  if (-not $UseInternalCa) {
    $lines.Add('  header {')
    $lines.Add('    Strict-Transport-Security "max-age=31536000"')
    $lines.Add('  }')
  }
  $lines.Add('}')
  [System.IO.File]::WriteAllLines($Path, [string[]]$lines, $script:Utf8NoBom)
}

function Write-InstallResult {
  param([string]$Status, [string]$Message)
  try {
    $result = [ordered]@{
      status        = $Status
      message       = $Message
      log           = $script:LogPath
      finishedAtUtc = [DateTime]::UtcNow.ToString('o')
      buildOnly     = $true
      unsigned      = $true
    }
    $json = $result | ConvertTo-Json -Depth 5
    [System.IO.File]::WriteAllText((Join-Path $script:InstallDir 'install-result.json'), $json + [Environment]::NewLine, $script:Utf8NoBom)
  } catch { }
}

function Wait-HttpOk {
  param([string]$Url, [int]$TimeoutSeconds = 60, [bool]$AllowSelfSigned = $false)
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $oldCallback = [System.Net.ServicePointManager]::ServerCertificateValidationCallback
  if ($AllowSelfSigned) {
    [System.Net.ServicePointManager]::ServerCertificateValidationCallback = { param($s, $c, $ch, $e) return $true }
  }
  try {
    while ((Get-Date) -lt $deadline) {
      try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 5
        if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 400) { return $true }
      } catch { }
      Start-Sleep -Seconds 2
    }
    return $false
  } finally {
    [System.Net.ServicePointManager]::ServerCertificateValidationCallback = $oldCallback
  }
}

function Wait-Postgres {
  param([int]$TimeoutSeconds = 60)
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $isReady = Join-Path $script:PgBin 'pg_isready.exe'
  while ((Get-Date) -lt $deadline) {
    & $isReady -h 127.0.0.1 -p $script:PgPort -d postgres 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0) { return $true }
    Start-Sleep -Seconds 1
  }
  return $false
}

function Start-TemporaryPostgres {
  param([string]$DataDir, [string]$LogDir)
  $pgCtl = Join-Path $script:PgBin 'pg_ctl.exe'
  $startLog = Join-Path $LogDir 'temporary-postgres.log'
  $stdout = Join-Path $LogDir 'temporary-pgctl.out.log'
  $stderr = Join-Path $LogDir 'temporary-pgctl.err.log'
  $argLine = '-D "' + $DataDir + '" -l "' + $startLog + '" -w start'
  # PostgreSQL refuses to run postgres.exe as an elevated administrator.
  # pg_ctl starts the server under a restricted token. Start pg_ctl
  # asynchronously: waiting for it can wait for the long-lived postgres child.
  $process = Start-Process -FilePath $pgCtl -ArgumentList $argLine -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  $script:TempPostgresPid = $process.Id
  if (-not (Wait-Postgres 90)) {
    if ($process.HasExited) { Write-Log ("pg_ctl exited with code " + $process.ExitCode) 'ERROR' }
    foreach ($file in @($stderr, $stdout, $startLog)) {
      if (Test-Path -LiteralPath $file) {
        try { Get-Content -LiteralPath $file -Tail 20 | ForEach-Object { Write-Log ("temporary postgres: " + [string]$_) } } catch { }
      }
    }
    throw 'The temporary PostgreSQL instance did not become ready.'
  }
  Write-Log ("Temporary PostgreSQL is ready (pg_ctl PID {0})" -f $process.Id)
}

function Set-PostgresConf {
  param([string]$ConfPath, [string]$Key, [string]$Value)
  $lines = @(Get-Content -LiteralPath $ConfPath)
  $pattern = '^\s*#?\s*' + [regex]::Escape($Key) + '\s*='
  $kept = New-Object System.Collections.Generic.List[string]
  foreach ($line in $lines) {
    if ($line -notmatch $pattern) { $kept.Add($line) }
  }
  $kept.Add(('{0} = {1}' -f $Key, $Value))
  [System.IO.File]::WriteAllLines($ConfPath, [string[]]$kept, $script:Utf8NoBom)
}

function Ensure-VCRuntime {
  $postgres = Join-Path $script:PgBin 'postgres.exe'
  $vcInstalled = $false
  try {
    $vc = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64' -ErrorAction Stop
    $vcInstalled = ([int]$vc.Installed -eq 1)
  } catch { }
  & $postgres --version 2>&1 | Out-Null
  $postgresRuns = ($LASTEXITCODE -eq 0)
  if ($vcInstalled -and $postgresRuns) { return }
  $redist = Join-Path $script:InstallDir 'redist\vc_redist.x64.exe'
  if (-not (Test-Path -LiteralPath $redist -PathType Leaf)) {
    throw 'PostgreSQL cannot start and the Visual C++ redistributable is missing from the payload.'
  }
  Write-Log 'Installing the Microsoft Visual C++ 2015-2022 x64 redistributable (required by PostgreSQL)'
  $process = Start-Process -FilePath $redist -ArgumentList @('/install', '/quiet', '/norestart') -Wait -PassThru -WindowStyle Hidden
  Write-Log ("vc_redist exit code: {0}" -f $process.ExitCode)
  if (@(0, 1638, 3010) -notcontains $process.ExitCode) {
    throw ("The Visual C++ redistributable failed with exit code {0}" -f $process.ExitCode)
  }
  & $postgres --version 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL still cannot run after installing the Visual C++ redistributable.' }
}

function Read-DatabaseCredentials {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
  try { return Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json } catch { return $null }
}

function Write-DatabaseCredentials {
  param([string]$Path, [string]$Username, [string]$Password, [string]$Database)
  $record = [ordered]@{ username = $Username; password = $Password; database = $Database }
  [System.IO.File]::WriteAllText($Path, (($record | ConvertTo-Json -Depth 4) + [Environment]::NewLine), $script:Utf8NoBom)
  Set-RestrictedAcl $Path
}

function Initialize-PostgresCluster {
  $dataDir = $script:PgData
  $credentialsPath = Join-Path $dataDir 'netplus-credentials.json'
  $versionFile = Join-Path $dataDir 'PG_VERSION'
  $confPath = Join-Path $dataDir 'postgresql.conf'

  if (Test-Path -LiteralPath $versionFile -PathType Leaf) {
    Write-Log 'Existing embedded PostgreSQL cluster found; preserving data'
    $credentials = Read-DatabaseCredentials $credentialsPath
    if ($null -eq $credentials -or -not $credentials.username -or -not $credentials.password) {
      $envUrl = Get-EnvValue $EnvPath 'DATABASE_URL'
      if ([string]::IsNullOrWhiteSpace($envUrl)) {
        throw "The existing database cluster at $dataDir has no recoverable NetPlus credentials. Restore the credentials file or the previous server/api/.env, or remove the cluster for a clean install."
      }
      return $envUrl
    }
    [Environment]::SetEnvironmentVariable('NETPLUS_DB_USER', [string]$credentials.username, 'Process')
    [Environment]::SetEnvironmentVariable('NETPLUS_DB_PASSWORD', [string]$credentials.password, 'Process')
    [Environment]::SetEnvironmentVariable('NETPLUS_DB_NAME', [string]$credentials.database, 'Process')
    Set-PostgresConf $confPath 'port' ([string]$script:PgPort)
    Set-PostgresConf $confPath 'listen_addresses' "'127.0.0.1'"
    return ('postgres://{0}:{1}@127.0.0.1:{2}/{3}' -f [uri]::EscapeDataString([string]$credentials.username), [uri]::EscapeDataString([string]$credentials.password), $script:PgPort, [string]$credentials.database)
  }

  if (Test-Path -LiteralPath $dataDir) {
    $existing = @(Get-ChildItem -LiteralPath $dataDir -Force -ErrorAction SilentlyContinue)
    if ($existing.Count -gt 0) {
      throw "The database directory $dataDir is not empty but is not a PostgreSQL cluster. Refusing to overwrite it."
    }
  }
  try {
  New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
  Set-RestrictedAcl $dataDir
  Add-CurrentUserAcl $dataDir

  # initdb on Windows may run its bootstrap child under a restricted token.
  # Avoid --pwfile (the restricted token cannot read an ACL-hardened file);
  # initialize with temporary localhost trust, set passwords through a
  # protected SQL file, then switch pg_hba.conf to SCRAM before the service
  # ever starts.
  Invoke-PgTool 'initdb' @('-D', $dataDir, '-U', 'netplus', '-A', 'trust', '--encoding=UTF8', '--locale=C') 'initdb'
  $logDir = Join-Path $dataDir 'log'
  New-Item -ItemType Directory -Path $logDir -Force | Out-Null
  Set-RestrictedAcl $logDir
  Add-CurrentUserAcl $logDir
  $superPassword = New-RandomHex 24

  Set-PostgresConf $confPath 'port' ([string]$script:PgPort)
  Set-PostgresConf $confPath 'listen_addresses' "'127.0.0.1'"
  Set-PostgresConf $confPath 'logging_collector' 'on'
  Set-PostgresConf $confPath 'log_directory' "'log'"
  Set-PostgresConf $confPath 'log_filename' "'postgresql-%Y-%m-%d.log'"
  Set-PostgresConf $confPath 'log_rotation_age' "'1d'"
  Set-PostgresConf $confPath 'log_rotation_size' "'20MB'"
  Set-PostgresConf $confPath 'log_min_messages' "'warning'"

  Write-Log 'Starting the temporary PostgreSQL instance for first-time provisioning'
  Start-TemporaryPostgres -DataDir $dataDir -LogDir $logDir
  try {
    $appPassword = New-RandomHex 24
    $sqlPassword = $appPassword.Replace("'", "''")
    $superSqlPassword = $superPassword.Replace("'", "''")
    $provisionSql = Join-Path $dataDir ('pg-provision-' + [guid]::NewGuid().ToString('N') + '.sql')
    try {
      $sql = @(
        "ALTER ROLE netplus PASSWORD '$superSqlPassword';",
        "CREATE ROLE netplus_app LOGIN PASSWORD '$sqlPassword' NOSUPERUSER NOCREATEDB NOCREATEROLE;",
        "CREATE DATABASE netplus OWNER netplus_app ENCODING 'UTF8';",
        "REVOKE ALL ON DATABASE netplus FROM PUBLIC;"
      ) -join [Environment]::NewLine
      [System.IO.File]::WriteAllText($provisionSql, $sql + [Environment]::NewLine, $script:Utf8NoBom)
      Set-RestrictedAcl $provisionSql
      Invoke-PgTool 'psql' @('-h', '127.0.0.1', '-p', [string]$script:PgPort, '-U', 'netplus', '-d', 'postgres', '-w', '-v', 'ON_ERROR_STOP=1', '-f', $provisionSql) 'provision database roles'
    } finally {
      Remove-Item -LiteralPath $provisionSql -Force -ErrorAction SilentlyContinue
    }
    if (-not $superPassword) { throw 'Superuser password generation failed.' }
    $superPasswordPath = Join-Path $dataDir '.superuser'
    [System.IO.File]::WriteAllText($superPasswordPath, $superPassword + [Environment]::NewLine, $script:Utf8NoBom)
    Set-RestrictedAcl $superPasswordPath
    Write-DatabaseCredentials $credentialsPath 'netplus_app' $appPassword 'netplus'
    $resultUrl = ('postgres://netplus_app:{0}@127.0.0.1:{1}/netplus' -f [uri]::EscapeDataString($appPassword), $script:PgPort)
  } finally {
    try { Invoke-PgTool 'pg_ctl' @('-D', $dataDir, '-m', 'fast', '-w', 'stop') 'stop temporary postgres' }
    catch {
      Write-Log ("WARN: could not stop the temporary PostgreSQL instance: " + $_.Exception.Message) 'WARN'
      if ($script:TempPostgresPid) { Stop-Process -Id $script:TempPostgresPid -Force -ErrorAction SilentlyContinue }
    }
  }
  $hbaPath = Join-Path $dataDir 'pg_hba.conf'
  $hbaLines = Get-Content -LiteralPath $hbaPath
  $hbaUpdated = foreach ($line in $hbaLines) {
    if ($line -match '^(host\s+all\s+all\s+\S+\s+)trust\s*$') { $line -replace 'trust', 'scram-sha-256' } else { $line }
  }
  [System.IO.File]::WriteAllLines($hbaPath, [string[]]$hbaUpdated, $script:Utf8NoBom)
  Write-Log 'PostgreSQL host authentication switched to SCRAM-SHA-256'
  Remove-CurrentUserAcl $dataDir
  return $resultUrl
  } catch {
    Write-Log ("First-time PostgreSQL provisioning failed: " + $_.Exception.Message) 'ERROR'
    if ($script:TempPostgresPid) { Stop-Process -Id $script:TempPostgresPid -Force -ErrorAction SilentlyContinue }
    try { Invoke-PgTool 'pg_ctl' @('-D', $dataDir, '-m', 'immediate', '-w', 'stop') 'stop failed temporary postgres' } catch { }
    Remove-Item -LiteralPath $dataDir -Recurse -Force -ErrorAction SilentlyContinue
    throw
  }
}

function Register-PostgresService {
  if ($DryRun) {
    Write-Log 'DRY RUN: would register NetPlusPostgres' 'WARN'
    return
  }
  $existing = Get-Service -Name 'NetPlusPostgres' -ErrorAction SilentlyContinue
  $pgCtl = Join-Path $script:PgBin 'pg_ctl.exe'
  if ($null -ne $existing) {
    Write-Log 'Reconfiguring existing NetPlusPostgres service'
    & sc.exe stop NetPlusPostgres 2>&1 | Out-Null
    try { (Get-Service -Name NetPlusPostgres).WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30)) } catch { }
    & $pgCtl unregister -N NetPlusPostgres 2>&1 | Out-Null
    Start-Sleep -Seconds 2
  }
  & $pgCtl register -N NetPlusPostgres -D $script:PgData -S auto -w 2>&1 | ForEach-Object { Write-Log ("pg_ctl register: " + [string]$_) }
  if ($LASTEXITCODE -ne 0) { throw 'Could not register the NetPlusPostgres Windows service.' }
  & sc.exe failure NetPlusPostgres reset= 86400 actions= restart/5000/restart/15000/restart/30000 2>&1 | Out-Null
  $postgresService = Get-Service -Name NetPlusPostgres -ErrorAction SilentlyContinue
  if ($null -eq $postgresService) { throw 'The NetPlusPostgres service registration did not create a service.' }
  if ($postgresService.Status -ne 'Running') { Start-Service -Name NetPlusPostgres }
  if (-not (Wait-Postgres 90)) {
    $tail = Get-ChildItem -LiteralPath (Join-Path $script:PgData 'log') -Filter '*.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($tail) { Get-Content -LiteralPath $tail.FullName -Tail 30 | ForEach-Object { Write-Log ("postgres: " + [string]$_) } }
    throw 'The NetPlusPostgres service did not become ready.'
  }
  Write-Log 'NetPlusPostgres service is ready'
}

function Stop-PostgresService {
  if ($DryRun) { return }
  $service = Get-Service -Name 'NetPlusPostgres' -ErrorAction SilentlyContinue
  if ($null -ne $service -and $service.Status -ne 'Stopped') {
    Write-Log 'Stopping NetPlusPostgres'
    Stop-Service -Name NetPlusPostgres -Force -ErrorAction SilentlyContinue
    try { (Get-Service -Name NetPlusPostgres).WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30)) } catch { }
  }
}

# ---------------------------------------------------------------------------
# Load and validate configuration
# ---------------------------------------------------------------------------

if (-not (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
  throw "Installer configuration not found: $ConfigPath"
}

$config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
$script:InstallDir = Resolve-FullPath (Get-ConfigValue $config 'installDir' 'C:\Program Files\NetPlus')
$script:DataDir = Resolve-FullPath (Get-ConfigValue $config 'dataDir' (Join-Path $env:ProgramData 'NetPlus'))

$LogDir = Join-Path $script:DataDir 'logs'
New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
$script:LogPath = Join-Path $LogDir ('install-' + (Get-Date).ToString('yyyyMMdd-HHmmss') + '.log')
Set-RestrictedAcl $script:DataDir
Set-RestrictedAcl $LogDir

$publicHost = [string](Get-ConfigValue $config 'publicHost' 'localhost')
$httpPort = [int](Get-ConfigValue $config 'httpPort' 8080)
$bindAll = [bool](Get-ConfigValue $config 'bindAll' $false)
$allowFirewall = [bool](Get-ConfigValue $config 'allowFirewall' $false)
$useHttps = [bool](Get-ConfigValue $config 'useHttps' $false)
$lanHttp = [bool](Get-ConfigValue $config 'lanHttp' $false)
$tlsPort = [int](Get-ConfigValue $config 'tlsPort' 8443)
$certFile = [string](Get-ConfigValue $config 'certFile' '')
$keyFile = [string](Get-ConfigValue $config 'keyFile' '')
$trustLocalCa = [bool](Get-ConfigValue $config 'trustLocalCa' $false)
$startService = [bool](Get-ConfigValue $config 'startService' $true)
$runSeed = [bool](Get-ConfigValue $config 'runSeed' $true)
$createDatabase = [bool](Get-ConfigValue $config 'createDatabase' $true)
$embeddedDatabase = [bool](Get-ConfigValue $config 'embeddedDatabase' $true)
$databasePort = [int](Get-ConfigValue $config 'databasePort' 55432)
$adminUsername = [string](Get-ConfigValue $config 'adminUsername' '')
$adminPassword = [string](Get-ConfigValue $config 'adminPassword' '')

if ($databasePort -lt 1 -or $databasePort -gt 65535) { throw 'databasePort must be between 1 and 65535' }
if ($httpPort -lt 1 -or $httpPort -gt 65535) { throw 'httpPort must be between 1 and 65535' }
if ($lanHttp -and $useHttps) { throw 'lanHttp and useHttps are mutually exclusive.' }
if ($lanHttp) { $bindAll = $true; $allowFirewall = $true }
if (-not $useHttps -and $databasePort -eq $httpPort) { throw 'The database port must differ from the API port in HTTP mode.' }

$script:PgPort = $databasePort
$script:PgBin = Join-Path $script:InstallDir 'postgres\bin'
$script:PgData = Join-Path $script:DataDir 'database'
$script:NodePath = Join-Path $script:InstallDir 'runtime\node\node.exe'
$ApiDir = Join-Path $script:InstallDir 'server\api'
$script:ApiDir = $ApiDir
$WebDir = Join-Path $script:InstallDir 'server\web\dist'
$Bootstrap = Join-Path $ApiDir 'dist\bootstrap.js'
$ServiceDir = Join-Path $script:InstallDir 'service'
$CaddyExe = Join-Path $script:InstallDir 'caddy\caddy.exe'
$KeysDir = Join-Path $script:DataDir 'keys'
$StateDir = Join-Path $script:DataDir 'state'
$RecordingsDir = Join-Path $script:DataDir 'recordings'
$TransfersDir = Join-Path $script:DataDir 'transfers'
$CaddyDataDir = Join-Path $script:DataDir 'caddy-data'
$Caddyfile = Join-Path $script:DataDir 'Caddyfile'
$EnvPath = Join-Path $ApiDir '.env'
$ManifestPath = Join-Path $script:InstallDir 'install-manifest.json'

$useInternalCa = $useHttps -and [string]::IsNullOrWhiteSpace($certFile) -and [string]::IsNullOrWhiteSpace($keyFile)

foreach ($path in @($script:NodePath, (Join-Path $ApiDir 'dist\index.js'), $Bootstrap, (Join-Path $WebDir 'index.html'), (Join-Path $script:PgBin 'postgres.exe'))) {
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
    throw "Installer payload is incomplete; missing $path"
  }
}
if ($useHttps -and -not (Test-Path -LiteralPath $CaddyExe -PathType Leaf)) {
  throw 'HTTPS mode was selected but caddy.exe is missing from the payload.'
}

foreach ($dir in @($KeysDir, $StateDir, $RecordingsDir, $TransfersDir, $CaddyDataDir, (Join-Path $script:DataDir 'logs'), $script:PgData)) {
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  Set-RestrictedAcl $dir
}

Write-Log 'NetPlus Beta installer started'
Write-Log ("Install directory: {0}" -f $script:InstallDir)
Write-Log ("Data directory: {0}" -f $script:DataDir)
Write-Log ("Mode: {0}; API port {1}; TLS port {2}; bindAll={3}; embeddedDB={4}; DB port {5}" -f $(if ($useHttps) { 'HTTPS (Caddy)' } elseif ($bindAll) { 'HTTP (LAN, insecure lab)' } else { 'HTTP (loopback evaluation)' }), $httpPort, $tlsPort, $bindAll, $embeddedDatabase, $databasePort)

$upgradeEnvPath = Join-Path $script:DataDir 'upgrade.env'
$legacyEnvPath = Join-Path $script:DataDir 'legacy-upgrade.env'

if (-not $Repair) {
  # Clean upgrade: stop any interactive launcher/agent and remove previous
  # NetPlus installations registered in other directories (for example an
  # older "NetPlus Server" install). Only the shared data directory
  # ({commonappdata}\NetPlus: database, keys, credentials) is preserved.
  Get-Process -Name 'NetPlusHostAgent' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  $uninstallRoots = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
  )
  $seenLegacy = @{}
  foreach ($root in $uninstallRoots) {
    foreach ($key in (Get-ChildItem -Path $root -ErrorAction SilentlyContinue)) {
      $item = Get-ItemProperty -Path $key.PSPath -ErrorAction SilentlyContinue
      if ($null -eq $item -or $null -eq $item.DisplayName) { continue }
      if ([string]$item.DisplayName -notmatch '^NetPlus(\s|$)') { continue }
      $loc = ''
      try {
        if ($item.InstallLocation) { $loc = [System.IO.Path]::GetFullPath([string]$item.InstallLocation).TrimEnd('\') }
      } catch { continue }
      if (-not $loc -or $loc -ieq $script:InstallDir) { continue }
      if ($seenLegacy.ContainsKey($loc.ToLowerInvariant())) { continue }
      $seenLegacy[$loc.ToLowerInvariant()] = $true
      $uninstaller = Join-Path $loc 'unins000.exe'
      if (-not (Test-Path -LiteralPath $uninstaller -PathType Leaf)) { continue }
      $legacyEnv = Join-Path $loc 'server\api\.env'
      if ((Test-Path -LiteralPath $legacyEnv -PathType Leaf) -and -not (Test-Path -LiteralPath $legacyEnvPath -PathType Leaf)) {
        Copy-Item -LiteralPath $legacyEnv -Destination $legacyEnvPath -Force
        Set-RestrictedAcl $legacyEnvPath
        Write-Log ("Preserved previous runtime settings from " + $loc)
      }
      Write-Log ("Removing previous NetPlus installation at " + $loc)
      try {
        $proc = Start-Process -FilePath $uninstaller -ArgumentList @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-') -Wait -PassThru
        Write-Log ("Previous uninstaller exit code: " + $proc.ExitCode)
      } catch {
        Write-Log ("Previous uninstaller failed: " + $_.Exception.Message) 'WARN'
      }
      if (Test-Path -LiteralPath $loc) {
        Write-Log ("Removing leftover files at " + $loc)
        Remove-Item -LiteralPath $loc -Recurse -Force -ErrorAction SilentlyContinue
      }
    }
  }
  # The legacy Session-0 host-agent service points at an old install and cannot
  # capture an interactive desktop; the current product uses the per-user
  # NetPlusHostAgent.exe launcher instead.
  $staleHostAgent = Get-Service -Name 'NetPlusHostAgent' -ErrorAction SilentlyContinue
  if ($null -ne $staleHostAgent) {
    Write-Log 'Removing stale NetPlusHostAgent service from a previous installation'
    & sc.exe stop NetPlusHostAgent 2>&1 | Out-Null
    Start-Sleep -Seconds 1
    & sc.exe delete NetPlusHostAgent 2>&1 | Out-Null
  }
  # Old per-user agent startup shortcuts referenced the removed PowerShell scripts.
  $startupPattern = Join-Path $env:SystemDrive 'Users\*\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\NetPlus Host Agent.lnk'
  foreach ($link in (Get-ChildItem -Path $startupPattern -ErrorAction SilentlyContinue)) {
    Remove-Item -LiteralPath $link.FullName -Force -ErrorAction SilentlyContinue
    Write-Log ('Removed legacy startup shortcut ' + $link.FullName)
  }
  # Legacy HKCU Run entries are migrated by the launcher to a Highest-privilege
  # Scheduled Task; remove stale values under loaded user hives.
  foreach ($runKey in (Get-ChildItem -Path 'Registry::HKEY_USERS' -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.PSPath 'Software\Microsoft\Windows\CurrentVersion\Run' })) {
    try {
      Remove-ItemProperty -LiteralPath $runKey -Name 'NetPlusHostAgent' -ErrorAction SilentlyContinue
    } catch { }
  }
  # Legacy Host Agent MSI data/service directory is not used by the per-user
  # launcher and is safe to remove during a clean upgrade.
  $legacyAgentData = Join-Path $env:ProgramData 'NetPlusHostAgent'
  if (Test-Path -LiteralPath $legacyAgentData) {
    Remove-Item -LiteralPath $legacyAgentData -Recurse -Force -ErrorAction SilentlyContinue
    Write-Log 'Removed legacy C:\ProgramData\NetPlusHostAgent data'
  }
}

$startedPostgres = $false
try {
  # -------------------------------------------------------------------------
  # Database and initial administrator
  # -------------------------------------------------------------------------
  if ($Repair) {
    $databaseUrl = Get-EnvValue $EnvPath 'DATABASE_URL'
    if ([string]::IsNullOrWhiteSpace($databaseUrl)) {
      throw 'Repair requires an existing server/api/.env with DATABASE_URL. Reinstall instead.'
    }
    $runSeed = $false
    $createDatabase = $false
    Write-Log 'Repair mode: keeping the existing database and administrator'
    if ($embeddedDatabase) {
      $pgService = Get-Service -Name 'NetPlusPostgres' -ErrorAction SilentlyContinue
      if ($null -eq $pgService) { throw 'The NetPlusPostgres service is missing. Reinstall NetPlus Beta.' }
      if ($pgService.Status -ne 'Running') { Start-Service -Name 'NetPlusPostgres' }
      if (-not (Wait-Postgres 90)) { throw 'The NetPlusPostgres service did not become ready during repair.' }
      $startedPostgres = $true
    }
  } elseif ($embeddedDatabase) {
    Ensure-VCRuntime
    $databaseUrl = Initialize-PostgresCluster
    Register-PostgresService
    $startedPostgres = $true
    Write-Log 'Embedded PostgreSQL is running on 127.0.0.1'
  } else {
    $databaseUrl = [string](Get-ConfigValue $config 'databaseUrl' '')
    if ([string]::IsNullOrWhiteSpace($databaseUrl)) { throw 'databaseUrl is required when embeddedDatabase is false' }
  }

  if (-not $databaseUrl.StartsWith('postgres://') -and -not $databaseUrl.StartsWith('postgresql://')) {
    throw 'The database URL must start with postgres:// or postgresql://'
  }

  if ($createDatabase) {
    Invoke-Node @('dist/bootstrap.js', '--create-database', '--database-url', $databaseUrl) 'create database'
  }
  Invoke-Node @('dist/bootstrap.js', '--check', '--database-url', $databaseUrl) 'database check'

  if ($runSeed) {
    if ([string]::IsNullOrWhiteSpace($adminUsername)) { throw 'Admin username is required when seeding the database' }
    if ($adminPassword.Length -lt 12) { throw 'The initial administrator password must be at least 12 characters' }
    $passwordFile = Join-Path $StateDir ('admin-' + [guid]::NewGuid().ToString('N') + '.tmp')
    try {
      [System.IO.File]::WriteAllText($passwordFile, $adminPassword + [Environment]::NewLine, $script:Utf8NoBom)
      Set-RestrictedAcl $passwordFile
      Invoke-Node @('dist/bootstrap.js', '--seed', '--database-url', $databaseUrl, '--admin-username', $adminUsername, '--admin-password-file', $passwordFile) 'database seed'
    } finally {
      Remove-Item -LiteralPath $passwordFile -Force -ErrorAction SilentlyContinue
    }
  }
  # Always apply pending migrations (idempotent) so upgrades preserve the
  # existing database and schema while adding new migrations.
  Invoke-Node @('dist/bootstrap.js', '--migrate', '--database-url', $databaseUrl) 'database migration'

  # -------------------------------------------------------------------------
  # Runtime configuration
  # -------------------------------------------------------------------------
  $sessionSecret = Get-EnvValue $EnvPath 'SESSION_SECRET'
  if ([string]::IsNullOrWhiteSpace($sessionSecret)) { $sessionSecret = Get-EnvValue $legacyEnvPath 'SESSION_SECRET' }
  if ([string]::IsNullOrWhiteSpace($sessionSecret)) { $sessionSecret = Get-EnvValue $upgradeEnvPath 'SESSION_SECRET' }
  if ([string]::IsNullOrWhiteSpace($sessionSecret)) { $sessionSecret = New-RandomHex 48 }
  if ($sessionSecret.Length -lt 32) { $sessionSecret = New-RandomHex 48 }

  $scheme = if ($useHttps) { 'https' } else { 'http' }
  $effectivePort = if ($useHttps) { $tlsPort } else { $httpPort }
  $hostForUrl = $publicHost
  if ($hostForUrl.Contains(':')) { $hostForUrl = '[' + $hostForUrl + ']' }
  $portSuffix = ''
  $defaultPort = if ($useHttps) { 443 } else { 80 }
  if ($effectivePort -ne $defaultPort) { $portSuffix = ':' + $effectivePort }
  $publicOrigin = '{0}://{1}{2}' -f $scheme, $hostForUrl, $portSuffix

  $apiHost = if ($lanHttp) { '0.0.0.0' } else { '127.0.0.1' }
  $nodeEnv = 'production'
  $cookieSecure = 'true'
  $trustProxy = 'true'
  if (-not $useHttps) {
    $nodeEnv = 'development'
    $cookieSecure = 'false'
    $trustProxy = 'false'
    if ($bindAll) {
      Write-Log 'WARNING: LAN HTTP mode is an insecure trusted-lab option. Do not expose this port to the public internet.' 'WARN'
    } else {
      Write-Log 'WARNING: HTTP loopback mode runs the API in development mode. Use it only on the evaluation machine.' 'WARN'
    }
  }

  $envLines = New-Object System.Collections.Generic.List[string]
  $envLines.Add('# Generated by NetPlus-Beta-Setup-x64.exe. Do not edit while services are running.')
  Write-EnvLine $envLines 'NODE_ENV' $nodeEnv
  Write-EnvLine $envLines 'PORT' ([string]$httpPort)
  Write-EnvLine $envLines 'HOST' $apiHost
  Write-EnvLine $envLines 'PUBLIC_ORIGIN' $publicOrigin
  Write-EnvLine $envLines 'DATABASE_URL' $databaseUrl
  Write-EnvLine $envLines 'SESSION_TTL_HOURS' '12'
  Write-EnvLine $envLines 'SESSION_SECRET' $sessionSecret
  Write-EnvLine $envLines 'CONTROL_KEY_DIR' ($KeysDir.Replace('\', '/'))
  Write-EnvLine $envLines 'TRUST_PROXY' $trustProxy
  Write-EnvLine $envLines 'COOKIE_SECURE' $cookieSecure
  Write-EnvLine $envLines 'REQUIRE_APP_ISOLATION' 'false'
  Write-EnvLine $envLines 'LOG_LEVEL' 'info'
  Write-EnvLine $envLines 'RECORDING_DIR' ($RecordingsDir.Replace('\', '/'))
  Write-EnvLine $envLines 'FILE_TRANSFER_DIR' ($TransfersDir.Replace('\', '/'))
  if (-not [string]::IsNullOrWhiteSpace($adminUsername)) { Write-EnvLine $envLines 'SEED_ADMIN_USERNAME' $adminUsername }

  # Preserve operator-only settings (OIDC, custom log levels, etc.) across
  # upgrades and repair. Managed keys are rewritten above; unknown keys survive.
  $managedKeys = @('NODE_ENV','PORT','HOST','PUBLIC_ORIGIN','DATABASE_URL','SESSION_TTL_HOURS','SESSION_SECRET','CONTROL_KEY_DIR','TRUST_PROXY','COOKIE_SECURE','REQUIRE_APP_ISOLATION','LOG_LEVEL','RECORDING_DIR','FILE_TRANSFER_DIR','SEED_ADMIN_USERNAME')
  $operatorKeys = @{}
  foreach ($sourceEnv in @($EnvPath, $legacyEnvPath, $upgradeEnvPath)) {
    if (-not (Test-Path -LiteralPath $sourceEnv -PathType Leaf)) { continue }
    foreach ($line in (Get-Content -LiteralPath $sourceEnv -ErrorAction SilentlyContinue)) {
      if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=') {
        $name = $matches[1]
        if (($managedKeys -notcontains $name) -and (-not $operatorKeys.ContainsKey($name))) {
          $operatorKeys[$name] = $true
          $envLines.Add($line)
        }
      }
    }
  }
  [System.IO.File]::WriteAllLines($EnvPath, [string[]]$envLines, $script:Utf8NoBom)
  Set-RestrictedAcl $EnvPath
  Write-Log "Wrote $EnvPath"

  # -------------------------------------------------------------------------
  # WinSW API service
  # -------------------------------------------------------------------------
  $apiServiceExe = Join-Path $ServiceDir 'NetPlusAPI.exe'
  $apiServiceXml = Join-Path $ServiceDir 'NetPlusAPI.xml'
  if (Test-Path -LiteralPath $apiServiceExe -PathType Leaf) {
    Write-WinSWXml -Path $apiServiceXml -Id 'NetPlusAPI' -DisplayName 'NetPlus API' `
      -Description 'NetPlus control plane, portal and WebSocket gateway' `
      -Executable $script:NodePath -Arguments 'dist/index.js' -WorkingDirectory $ApiDir `
      -LogPath $LogDir -Environment @{}
    Set-RestrictedAcl $apiServiceXml
    Install-WinSWService -Name 'NetPlusAPI' -ExePath $apiServiceExe -Start $startService -Dependency $(if ($embeddedDatabase) { 'NetPlusPostgres' } else { '' })
  } else {
    throw 'NetPlusAPI.exe service wrapper is missing from the payload.'
  }

  # -------------------------------------------------------------------------
  # Optional Caddy TLS termination
  # -------------------------------------------------------------------------
  $tlsServiceExe = Join-Path $ServiceDir 'NetPlusTLS.exe'
  if ($useHttps) {
    Write-Caddyfile -Path $Caddyfile -SiteHost $publicHost -TlsPort $tlsPort -ApiPort $httpPort `
      -BindAll $bindAll -CertFile $certFile -KeyFile $keyFile -UseInternalCa $useInternalCa
    Set-RestrictedAcl $Caddyfile
    Write-Log "Wrote $Caddyfile"
    if ($useInternalCa -and $trustLocalCa) {
      if ($DryRun) {
        Write-Log 'DRY RUN: would run caddy trust' 'WARN'
      } else {
        Write-Log 'Installing the Caddy local CA into the Windows machine trust store (explicitly requested)'
        & $CaddyExe trust --config $Caddyfile --adapter caddyfile 2>&1 | ForEach-Object { Write-Log ("caddy trust: " + [string]$_) }
        if ($LASTEXITCODE -ne 0) { Write-Log 'WARN: caddy trust failed; browsers will show a certificate warning' 'WARN' }
      }
    }
    if (Test-Path -LiteralPath $tlsServiceExe -PathType Leaf) {
      Write-WinSWXml -Path (Join-Path $ServiceDir 'NetPlusTLS.xml') -Id 'NetPlusTLS' -DisplayName 'NetPlus TLS' `
        -Description 'NetPlus HTTPS termination (Caddy)' `
        -Executable $CaddyExe -Arguments ('run --config "{0}" --adapter caddyfile' -f $Caddyfile) `
        -WorkingDirectory (Join-Path $script:InstallDir 'caddy') -LogPath $LogDir `
        -Environment @{ 'XDG_DATA_HOME' = $CaddyDataDir; 'XDG_CONFIG_HOME' = (Join-Path $script:DataDir 'caddy-config') }
      Set-RestrictedAcl (Join-Path $ServiceDir 'NetPlusTLS.xml')
      Install-WinSWService -Name 'NetPlusTLS' -ExePath $tlsServiceExe -Start $startService -Dependency 'NetPlusAPI'
      if (-not $DryRun) {
        # The Caddy root certificate is public material. The interactive agent
        # runs as a normal user and needs to read it for NODE_EXTRA_CA_CERTS.
        $rootCrt = Join-Path $CaddyDataDir 'pki\authorities\local\root.crt'
        for ($i = 0; $i -lt 20 -and -not (Test-Path -LiteralPath $rootCrt); $i++) { Start-Sleep -Milliseconds 500 }
        if (Test-Path -LiteralPath $rootCrt) {
          & icacls.exe $rootCrt /grant '*S-1-5-32-545:R' | Out-Null
          Write-Log 'Granted Users read access to the public Caddy root certificate'
        }
      }
    } else {
      throw 'NetPlusTLS.exe service wrapper is missing from the payload.'
    }
  } else {
    Remove-WinSWService -Name 'NetPlusTLS' -ExePath $tlsServiceExe
  }

  # -------------------------------------------------------------------------
  # Firewall (explicit LAN opt-in only, private/domain profiles only)
  # -------------------------------------------------------------------------
  if ($DryRun) {
    if ($allowFirewall) { Write-Log ("DRY RUN: would replace NetPlus Beta firewall rules for TCP " + $(if ($useHttps) { $tlsPort } else { $httpPort })) 'WARN' }
  } else {
    # Remove any rule from a previous mode/port before opening the current one.
    Get-NetFirewallRule -DisplayName 'NetPlus Beta*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
    if ($allowFirewall -and ($useHttps -or $bindAll)) {
      $rulePort = if ($useHttps) { $tlsPort } else { $httpPort }
      $ruleName = 'NetPlus Beta (TCP {0})' -f $rulePort
      try {
        # LAN HTTP/HTTPS must work even when Windows classifies Wi-Fi as Public.
        # Scope the rule to directly connected subnets instead of opening it to
        # the internet; this is the least surprising behavior for a LAN install.
        New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Action Allow -Protocol TCP -LocalPort $rulePort -Profile Any -RemoteAddress LocalSubnet | Out-Null
        Write-Log "Added firewall rule $ruleName (LocalSubnet only)"
      } catch {
        Write-Log ("WARN: could not add firewall rule: " + $_.Exception.Message) 'WARN'
      }
    }
  }

  # -------------------------------------------------------------------------
  # Health checks
  # -------------------------------------------------------------------------
  $healthOk = $true
  if ($startService) {
    $internalHealth = 'http://127.0.0.1:{0}/health' -f $httpPort
    $healthOk = Wait-HttpOk -Url $internalHealth -TimeoutSeconds 240
    if (-not $healthOk) {
      foreach ($logName in @('NetPlusAPI.out.log', 'NetPlusAPI.err.log', 'NetPlusAPI.wrapper.log')) {
        $p = Join-Path $LogDir $logName
        if (Test-Path -LiteralPath $p) {
          Get-Content -LiteralPath $p -Tail 30 | ForEach-Object { Write-Log ("api: " + [string]$_) }
        }
      }
      throw "The NetPlus API did not become healthy at $internalHealth"
    }
    $portalHealth = $publicOrigin.TrimEnd('/') + '/health'
    if (-not (Wait-HttpOk -Url $portalHealth -TimeoutSeconds 45 -AllowSelfSigned $true)) {
      Write-Log "WARN: portal health check failed at $portalHealth; the API is healthy but the reverse proxy may still be starting." 'WARN'
    }
    Write-Log 'API health check passed'
  } else {
    Stop-PostgresService
    $startedPostgres = $false
  }

  # -------------------------------------------------------------------------
  # Portal shortcut target, manifest and result
  # -------------------------------------------------------------------------
  $portalUrl = $publicOrigin.TrimEnd('/') + '/'
  $urlContent = "[InternetShortcut]`r`nURL=$portalUrl`r`n"
  [System.IO.File]::WriteAllText((Join-Path $script:InstallDir 'NetPlus Portal.url'), $urlContent, $script:Utf8NoBom)

  # Sanitized repair intent: no administrator password, token or session secret.
  # The Repair shortcut uses this to reapply services/configuration without a reinstall.
  $repairPath = Join-Path $script:DataDir 'repair.json'
  $repairConfig = [ordered]@{
    installDir       = $script:InstallDir
    dataDir          = $script:DataDir
    publicHost       = $publicHost
    httpPort         = $httpPort
    bindAll          = $bindAll
    allowFirewall    = $allowFirewall
    embeddedDatabase = $embeddedDatabase
    databasePort     = $databasePort
    useHttps         = $useHttps
    lanHttp          = $lanHttp
    tlsPort          = $tlsPort
    certFile         = $certFile
    keyFile          = $keyFile
    trustLocalCa     = $trustLocalCa
    startService     = $true
    createDatabase   = $false
    runSeed          = $false
    buildOnly        = $true
  }
  [System.IO.File]::WriteAllText($repairPath, ($repairConfig | ConvertTo-Json -Depth 4), $script:Utf8NoBom)
  Set-RestrictedAcl $repairPath

  $dbHost = ''
  $dbName = ''
  try {
    $dbUri = [System.Uri]$databaseUrl
    $dbHost = $dbUri.Host
    $dbName = $dbUri.AbsolutePath.TrimStart('/')
  } catch { }

  $manifest = [ordered]@{
    product          = 'NetPlus'
    version          = '0.1.0-beta.2'
    releaseType      = 'internal-evaluation-beta'
    buildOnly        = $true
    unsigned         = $true
    installedAtUtc   = [DateTime]::UtcNow.ToString('o')
    installDir       = $script:InstallDir
    dataDir          = $script:DataDir
    publicHost       = $publicHost
    publicOrigin     = $publicOrigin
    httpPort         = $httpPort
    bindAll          = $bindAll
    useHttps         = $useHttps
    lanHttp          = $lanHttp
    tlsPort          = $tlsPort
    certFile         = $certFile
    keyFile          = $keyFile
    trustLocalCa     = $trustLocalCa
    databaseMode     = $(if ($embeddedDatabase) { 'embedded-postgresql-16.9' } else { 'external' })
    databaseHost     = $dbHost
    databaseName     = $dbName
    databasePort     = $(if ($embeddedDatabase) { $databasePort } else { $null })
    allowFirewall    = $allowFirewall
    services         = @('NetPlusPostgres', 'NetPlusAPI') + $(if ($useHttps) { @('NetPlusTLS') } else { @() })
    adminUsername    = $adminUsername
    healthCheck      = $(if ($healthOk) { 'passed' } else { 'not-run' })
    notes            = 'Secrets are not stored in this manifest. Database credentials are in C:\ProgramData\NetPlus\database\netplus-credentials.json; runtime secrets are in server/api/.env.'
  }
  $manifestJson = $manifest | ConvertTo-Json -Depth 6
  [System.IO.File]::WriteAllText($ManifestPath, $manifestJson + [Environment]::NewLine, $script:Utf8NoBom)

  # The legacy environment backups contain secrets; remove them after the new
  # runtime configuration has been written successfully.
  Remove-Item -LiteralPath $upgradeEnvPath -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $legacyEnvPath -Force -ErrorAction SilentlyContinue

  Write-Log 'Installation completed successfully'
  Write-InstallResult 'ok' ("NetPlus Beta installed. Open " + $portalUrl)
  exit 0
}
catch {
  $message = $_.Exception.Message
  Write-Log ("INSTALL FAILED: " + $message) 'ERROR'
  Write-InstallResult 'failed' $message
  exit 1
}
finally {
  if ($startedPostgres -and -not $startService) { Stop-PostgresService }
  if (-not $Repair -and (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
    Remove-Item -LiteralPath $ConfigPath -Force -ErrorAction SilentlyContinue
  }
  if ($env:NETPLUS_DB_PASSWORD) { Remove-Item Env:\NETPLUS_DB_PASSWORD -ErrorAction SilentlyContinue }
}
