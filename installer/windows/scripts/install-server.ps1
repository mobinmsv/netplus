#requires -Version 5.1
<#
.SYNOPSIS
  NetPlus Server installer payload script.

.DESCRIPTION
  Runs elevated from NetPlus-Server-Setup-x64.exe after the Inno Setup files
  have been copied. It writes the runtime configuration, bootstraps the
  PostgreSQL schema and first administrator, installs WinSW services and
  optionally opens the Windows firewall.

  This script is part of the installer, not the product build. It never prints
  the database URL, the session secret or the administrator password.

.PARAMETER ConfigPath
  JSON file written by the Inno Setup wizard. It is removed after use.

.PARAMETER Repair
  Read install-manifest.json from the install directory and repair services
  and configuration without creating a database or administrator.

.PARAMETER DryRun
  Write files and run database checks, but do not install services, change the
  firewall or trust certificates. Used by the installer build test.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ConfigPath,
  [switch]$Repair,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$script:LogPath = $null
$script:InstallDir = $null
$script:DataDir = $null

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
  # Quote only when dotenv needs it. Do not escape backslashes: dotenv keeps
  # them literally, and Windows paths are safer unquoted or with forward
  # slashes (the caller converts paths).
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
  param([string]$Name, [string]$ExePath, [bool]$Start)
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
  if (-not $Start) {
    Write-Log "Service $Name installed but not started (StartService is off)"
    return
  }
  $startOutput = & $ExePath start 2>&1
  $startExit = $LASTEXITCODE
  foreach ($line in $startOutput) { Write-Log ("$Name start: " + [string]$line) }
  Start-Sleep -Seconds 3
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
      status         = $Status
      message        = $Message
      log            = $script:LogPath
      finishedAtUtc  = [DateTime]::UtcNow.ToString('o')
      buildOnly      = $true
      unsigned       = $true
    }
    $json = $result | ConvertTo-Json -Depth 5
    [System.IO.File]::WriteAllText((Join-Path $script:InstallDir 'install-result.json'), $json + [Environment]::NewLine, $script:Utf8NoBom)
  } catch { }
}

# ---------------------------------------------------------------------------
# Load and validate configuration
# ---------------------------------------------------------------------------

if (-not (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
  throw "Installer configuration not found: $ConfigPath"
}

$config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
$script:InstallDir = Resolve-FullPath (Get-ConfigValue $config 'installDir' 'C:\Program Files\NetPlus Server')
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
$useHttps = [bool](Get-ConfigValue $config 'useHttps' $true)
$tlsPort = [int](Get-ConfigValue $config 'tlsPort' 443)
$certFile = [string](Get-ConfigValue $config 'certFile' '')
$keyFile = [string](Get-ConfigValue $config 'keyFile' '')
$trustLocalCa = [bool](Get-ConfigValue $config 'trustLocalCa' $false)
$startService = [bool](Get-ConfigValue $config 'startService' $true)
$runSeed = [bool](Get-ConfigValue $config 'runSeed' $true)
$createDatabase = [bool](Get-ConfigValue $config 'createDatabase' $true)
$adminEmail = [string](Get-ConfigValue $config 'adminEmail' '')
$adminPassword = [string](Get-ConfigValue $config 'adminPassword' '')

$useInternalCa = $useHttps -and [string]::IsNullOrWhiteSpace($certFile) -and [string]::IsNullOrWhiteSpace($keyFile)

$script:NodePath = Join-Path $script:InstallDir 'runtime\node\node.exe'
$ApiDir = Join-Path $script:InstallDir 'server\api'
$script:ApiDir = $ApiDir
$WebDir = Join-Path $script:InstallDir 'server\web\dist'
$Bootstrap = Join-Path $ApiDir 'dist\bootstrap.js'
$ServiceDir = Join-Path $script:InstallDir 'service'
$CaddyExe = Join-Path $script:InstallDir 'caddy\caddy.exe'
$KeysDir = Join-Path $script:DataDir 'keys'
$StateDir = Join-Path $script:DataDir 'state'
$CaddyDataDir = Join-Path $script:DataDir 'caddy-data'
$Caddyfile = Join-Path $script:DataDir 'Caddyfile'
$EnvPath = Join-Path $ApiDir '.env'
$ManifestPath = Join-Path $script:InstallDir 'install-manifest.json'

foreach ($path in @($script:NodePath, (Join-Path $ApiDir 'dist\index.js'), $Bootstrap, (Join-Path $WebDir 'index.html'))) {
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
    throw "Installer payload is incomplete; missing $path"
  }
}
if ($useHttps -and -not (Test-Path -LiteralPath $CaddyExe -PathType Leaf)) {
  throw "HTTPS mode was selected but caddy.exe is missing from the payload"
}

foreach ($dir in @($KeysDir, $StateDir, $CaddyDataDir, (Join-Path $script:DataDir 'logs'))) {
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  Set-RestrictedAcl $dir
}

Write-Log 'NetPlus Server installer started'
Write-Log ("Install directory: {0}" -f $script:InstallDir)
Write-Log ("Data directory: {0}" -f $script:DataDir)
Write-Log ("Mode: {0}; HTTP port {1}; TLS port {2}; bindAll={3}" -f $(if ($useHttps) { 'HTTPS (Caddy)' } else { 'HTTP (insecure)' }), $httpPort, $tlsPort, $bindAll)

try {
  # -------------------------------------------------------------------------
  # Database and initial administrator
  # -------------------------------------------------------------------------
  $databaseUrl = [string](Get-ConfigValue $config 'databaseUrl' '')
  if ($Repair) {
    $databaseUrl = Get-EnvValue $EnvPath 'DATABASE_URL'
    if ([string]::IsNullOrWhiteSpace($databaseUrl)) {
      throw 'Repair requires an existing server/api/.env with DATABASE_URL. Reinstall instead.'
    }
    $runSeed = $false
    $createDatabase = $false
    Write-Log 'Repair mode: keeping the existing database and administrator'
  }
  if ([string]::IsNullOrWhiteSpace($databaseUrl)) { throw 'databaseUrl is required' }
  if (-not $databaseUrl.StartsWith('postgres://') -and -not $databaseUrl.StartsWith('postgresql://')) {
    throw 'databaseUrl must start with postgres:// or postgresql://'
  }

  if ($createDatabase) {
    Invoke-Node @('dist/bootstrap.js', '--create-database', '--database-url', $databaseUrl) 'create database'
  }
  Invoke-Node @('dist/bootstrap.js', '--check', '--database-url', $databaseUrl) 'database check'

  if ($runSeed) {
    if ([string]::IsNullOrWhiteSpace($adminEmail)) { throw 'Admin email is required when seeding the database' }
    if ($adminPassword.Length -lt 12) { throw 'The initial administrator password must be at least 12 characters' }
    $passwordFile = Join-Path $StateDir ('admin-' + [guid]::NewGuid().ToString('N') + '.tmp')
    try {
      [System.IO.File]::WriteAllText($passwordFile, $adminPassword + [Environment]::NewLine, $script:Utf8NoBom)
      Set-RestrictedAcl $passwordFile
      Invoke-Node @('dist/bootstrap.js', '--seed', '--database-url', $databaseUrl, '--admin-email', $adminEmail, '--admin-password-file', $passwordFile) 'database seed'
    } finally {
      Remove-Item -LiteralPath $passwordFile -Force -ErrorAction SilentlyContinue
    }
  } else {
    Invoke-Node @('dist/bootstrap.js', '--migrate', '--database-url', $databaseUrl) 'database migration'
  }

  # -------------------------------------------------------------------------
  # Runtime configuration
  # -------------------------------------------------------------------------
  $sessionSecret = $null
  if ($Repair) { $sessionSecret = Get-EnvValue $EnvPath 'SESSION_SECRET' }
  if ([string]::IsNullOrWhiteSpace($sessionSecret)) { $sessionSecret = New-RandomHex 48 }
  if ($sessionSecret.Length -lt 32) { $sessionSecret = New-RandomHex 48 }

  $scheme = if ($useHttps) { 'https' } else { 'http' }
  $defaultPort = if ($useHttps) { 443 } else { 80 }
  $effectivePort = if ($useHttps) { $tlsPort } else { $httpPort }
  $hostForUrl = $publicHost
  if ($hostForUrl.Contains(':')) { $hostForUrl = '[' + $hostForUrl + ']' }
  $portSuffix = ''
  if ($effectivePort -ne $defaultPort) { $portSuffix = ':' + $effectivePort }
  $publicOrigin = '{0}://{1}{2}' -f $scheme, $hostForUrl, $portSuffix

  $apiHost = '127.0.0.1'
  $nodeEnv = 'production'
  $cookieSecure = 'true'
  $trustProxy = 'true'
  if (-not $useHttps) {
    # The API refuses to disable secure cookies in production. HTTP mode is
    # therefore an explicit evaluation mode, not a production configuration.
    $nodeEnv = 'development'
    $cookieSecure = 'false'
    $trustProxy = 'false'
    if ($bindAll) { $apiHost = '0.0.0.0' } else { $apiHost = '127.0.0.1' }
    Write-Log 'WARNING: HTTP mode is insecure and runs the API in development mode. Use HTTPS for any real deployment.' 'WARN'
  }

  $envLines = New-Object System.Collections.Generic.List[string]
  $envLines.Add('# Generated by NetPlus-Server-Setup-x64.exe. Do not edit while services are running.')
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
  Write-EnvLine $envLines 'LOG_LEVEL' 'info'
  if (-not [string]::IsNullOrWhiteSpace($adminEmail)) { Write-EnvLine $envLines 'SEED_ADMIN_EMAIL' $adminEmail }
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
      -LogPath (Join-Path $script:DataDir 'logs') -Environment @{}
    Install-WinSWService -Name 'NetPlusAPI' -ExePath $apiServiceExe -Start $startService
  } else {
    Write-Log 'WARN: NetPlusAPI.exe service wrapper is missing; API service was not installed' 'WARN'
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
        Write-Log 'Installing the Caddy local CA into the Windows trust store (explicitly requested)'
        & $CaddyExe trust --config $Caddyfile --adapter caddyfile 2>&1 | ForEach-Object { Write-Log ("caddy trust: " + [string]$_) }
        if ($LASTEXITCODE -ne 0) { Write-Log 'WARN: caddy trust failed; browsers will show a certificate warning' 'WARN' }
      }
    }
    if (Test-Path -LiteralPath $tlsServiceExe -PathType Leaf) {
      Write-WinSWXml -Path (Join-Path $ServiceDir 'NetPlusTLS.xml') -Id 'NetPlusTLS' -DisplayName 'NetPlus TLS' `
        -Description 'NetPlus HTTPS termination (Caddy)' `
        -Executable $CaddyExe -Arguments ('run --config "{0}" --adapter caddyfile' -f $Caddyfile) `
        -WorkingDirectory (Join-Path $script:InstallDir 'caddy') -LogPath (Join-Path $script:DataDir 'logs') `
        -Environment @{ 'XDG_DATA_HOME' = $CaddyDataDir; 'XDG_CONFIG_HOME' = (Join-Path $script:DataDir 'caddy-config') }
      Install-WinSWService -Name 'NetPlusTLS' -ExePath $tlsServiceExe -Start $startService
    } else {
      Write-Log 'WARN: NetPlusTLS.exe service wrapper is missing; HTTPS termination was not installed' 'WARN'
    }
  } else {
    Remove-WinSWService -Name 'NetPlusTLS' -ExePath $tlsServiceExe
  }

  # -------------------------------------------------------------------------
  # Firewall (explicit opt-in only, private/domain profiles only)
  # -------------------------------------------------------------------------
  if ($allowFirewall -and $bindAll) {
    $rulePort = if ($useHttps) { $tlsPort } else { $httpPort }
    $ruleName = 'NetPlus Server (TCP {0})' -f $rulePort
    if ($DryRun) {
      Write-Log "DRY RUN: would add firewall rule $ruleName" 'WARN'
    } else {
      try {
        Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
        New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Action Allow -Protocol TCP -LocalPort $rulePort -Profile Domain,Private | Out-Null
        Write-Log "Added firewall rule $ruleName (Domain, Private profiles only)"
      } catch {
        Write-Log ("WARN: could not add firewall rule: " + $_.Exception.Message) 'WARN'
      }
    }
  }

  # -------------------------------------------------------------------------
  # Portal shortcut target, manifest and result
  # -------------------------------------------------------------------------
  $portalUrl = $publicOrigin.TrimEnd('/') + '/'
  $urlContent = "[InternetShortcut]`r`nURL=$portalUrl`r`n"
  [System.IO.File]::WriteAllText((Join-Path $script:InstallDir 'NetPlus Portal.url'), $urlContent, $script:Utf8NoBom)

  $dbHost = ''
  $dbName = ''
  try {
    $dbUri = [System.Uri]$databaseUrl
    $dbHost = $dbUri.Host
    $dbName = $dbUri.AbsolutePath.TrimStart('/')
  } catch { }

  $manifest = [ordered]@{
    product          = 'NetPlus Server'
    version          = '0.1.0'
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
    tlsPort          = $tlsPort
    certFile         = $certFile
    keyFile          = $keyFile
    trustLocalCa     = $trustLocalCa
    databaseHost     = $dbHost
    databaseName     = $dbName
    allowFirewall    = $allowFirewall
    services         = @('NetPlusAPI') + $(if ($useHttps) { @('NetPlusTLS') } else { @() })
    adminEmail       = $adminEmail
    notes            = 'Secrets are not stored in this manifest. The database URL and session secret are in server/api/.env.'
  }
  $manifestJson = $manifest | ConvertTo-Json -Depth 6
  [System.IO.File]::WriteAllText($ManifestPath, $manifestJson + [Environment]::NewLine, $script:Utf8NoBom)

  Write-Log 'Installation completed successfully'
  Write-InstallResult 'ok' ("NetPlus Server installed. Open " + $portalUrl)
  exit 0
}
catch {
  $message = $_.Exception.Message
  Write-Log ("INSTALL FAILED: " + $message) 'ERROR'
  Write-InstallResult 'failed' $message
  exit 1
}
finally {
  if (Test-Path -LiteralPath $ConfigPath -PathType Leaf) {
    Remove-Item -LiteralPath $ConfigPath -Force -ErrorAction SilentlyContinue
  }
}
