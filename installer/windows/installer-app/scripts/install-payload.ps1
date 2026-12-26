#requires -Version 5.1
<#
.SYNOPSIS
  Custom NetPlus installer payload stage. Invoked elevated by the Electron installer.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$PayloadRoot,
  [Parameter(Mandatory = $true)][string]$RuntimeRoot,
  [Parameter(Mandatory = $true)][ValidateSet('full', 'server', 'hostagent')][string]$Mode,
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [Parameter(Mandatory = $true)][string]$DataDir,
  [string]$ConfigPath = '',
  [string]$ResultPath = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-Result {
  param([hashtable]$Value)
  if (-not [string]::IsNullOrWhiteSpace($ResultPath)) {
    try { [System.IO.File]::WriteAllText($ResultPath, ($Value | ConvertTo-Json -Depth 6), $script:Utf8NoBom) } catch { }
  }
}

function Write-Step {
  param([string]$Message)
  Write-Output ('[installer] ' + $Message)
}

function Copy-Tree {
  param([string]$Source, [string]$Destination)
  if (-not (Test-Path -LiteralPath $Source -PathType Container)) { throw "Payload folder missing: $Source" }
  New-Item -ItemType Directory -Path $Destination -Force | Out-Null
  $copyLog = Join-Path $env:TEMP ('netplus-copy-' + [guid]::NewGuid().ToString('N') + '.log')
  try {
    & robocopy.exe $Source $Destination /E /NFL /NDL /NJH /NJS /NP /R:1 /W:1 /MT:8 "/LOG:$copyLog" | Out-Null
    $copyCode = $LASTEXITCODE
    if ($copyCode -ge 8) {
      $detail = ''
      try {
        $lines = Get-Content -LiteralPath $copyLog -ErrorAction SilentlyContinue | Where-Object { $_.Trim() -ne '' } | Select-Object -Last 12
        if ($lines) { $detail = "`n" + ($lines -join "`n") }
      } catch { }
      throw ("Copy failed ({0}): {1} -> {2}{3}" -f $copyCode, $Source, $Destination, $detail)
    }
  } finally {
    Remove-Item -LiteralPath $copyLog -Force -ErrorAction SilentlyContinue
  }
}

function Copy-FileChecked {
  param([string]$Source, [string]$DestinationDir)
  if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) { throw "Payload file missing: $Source" }
  New-Item -ItemType Directory -Path $DestinationDir -Force | Out-Null
  Copy-Item -LiteralPath $Source -Destination $DestinationDir -Force
}

$script:RdpWrapperResult = @{ applicable = $false; reason = 'not-run' }

function Invoke-RdpWrapperInstallCheck {
  if ($Mode -eq 'server') {
    Write-Step 'RDP Wrapper skipped: server-only mode does not install the host agent'
    $script:RdpWrapperResult = @{ applicable = $false; reason = 'server-only-mode' }
    return
  }
  $wrapperScript = Join-Path $InstallDir 'scripts\install-rdpwrap.ps1'
  if (-not (Test-Path -LiteralPath $wrapperScript -PathType Leaf)) {
    throw 'RDP Wrapper installer script is missing from the payload.'
  }
  $productType = (Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\ProductOptions' -Name ProductType -ErrorAction SilentlyContinue).ProductType
  if ($productType -ne 'WinNT') {
    Write-Step 'RDP Wrapper skipped: not a Windows client edition (Windows Server manages sessions natively)'
    $script:RdpWrapperResult = @{ applicable = $false; reason = 'non-client-windows' }
    return
  }
  Write-Step 'Testing RDP Wrapper state before install (-Status)'
  & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $wrapperScript -Status 2>&1 | ForEach-Object { Write-Output $_ }
  $beforeExit = $LASTEXITCODE
  $beforeActive = ($beforeExit -eq 0)
  Write-Step ("RDP Wrapper before install: " + $(if ($beforeActive) { 'active' } else { 'not active' }))
  $installedNow = $false
  if (-not $beforeActive) {
    Write-Step 'Installing RDP Wrapper Library automatically'
    & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $wrapperScript 2>&1 | ForEach-Object { Write-Output $_ }
    $installExit = $LASTEXITCODE
    if ($installExit -ne 0) {
      throw ("RDP Wrapper installation failed with exit code " + $installExit)
    }
    $installedNow = $true
  } else {
    Write-Step 'RDP Wrapper is already active; install step not needed'
  }
  Write-Step 'Verifying RDP Wrapper state after install (-Status)'
  & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $wrapperScript -Status 2>&1 | ForEach-Object { Write-Output $_ }
  $afterExit = $LASTEXITCODE
  $afterActive = ($afterExit -eq 0)
  Write-Step ("RDP Wrapper after install: " + $(if ($afterActive) { 'active' } else { 'not active' }))
  if (-not $afterActive) {
    throw 'RDP Wrapper verification failed after installation: TermService is not loading rdpwrap.dll for this Windows build.'
  }
  $script:RdpWrapperResult = @{ applicable = $true; beforeActive = $beforeActive; afterActive = $afterActive; installed = $installedNow }
}

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Result @{ ok = $false; error = 'Administrator privileges are required.' }
  throw 'Administrator privileges are required.'
}

$InstallDir = [System.IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
$DataDir = [System.IO.Path]::GetFullPath($DataDir).TrimEnd('\')
$PayloadRoot = [System.IO.Path]::GetFullPath($PayloadRoot)
$RuntimeRoot = [System.IO.Path]::GetFullPath($RuntimeRoot)
$scriptDir = Split-Path -Parent $PSCommandPath

try {
  Write-Step "Mode: $Mode"
  Write-Step "Install directory: $InstallDir"
  if ($Mode -ne 'hostagent') {
    if ([string]::IsNullOrWhiteSpace($ConfigPath) -or -not (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
      throw 'Installer configuration is missing.'
    }
  }
  if (-not (Test-Path -LiteralPath (Join-Path $PayloadRoot 'manager-app') -PathType Container)) {
    throw 'Payload is incomplete (manager-app missing).'
  }

  # Stop running NetPlus services/processes before replacing files. The
  # interactive host agent runs as node.exe from {app}\runtime\node, not as
  # NetPlusHostAgent.exe, and keeps native .node modules mapped from
  # {app}\node_modules; every process whose executable lives under the install
  # directory must be stopped or files cannot be replaced.
  Write-Step 'Stopping existing NetPlus processes and services'
  foreach ($svc in @('NetPlusTLS', 'NetPlusAPI', 'NetPlusPostgres')) {
    $service = Get-Service -Name $svc -ErrorAction SilentlyContinue
    if ($null -ne $service -and $service.Status -ne 'Stopped') {
      try { & sc.exe stop $svc 2>&1 | Out-Null } catch { }
      try { $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(45)) } catch { }
    }
  }
  $installPrefix = $InstallDir.TrimEnd('\') + '\'
  try {
    $targets = Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object {
      $_.ProcessId -ne $PID -and (
        ($_.ExecutablePath -and ([string]$_.ExecutablePath).StartsWith($installPrefix, [System.StringComparison]::OrdinalIgnoreCase)) -or
        (@('NetPlusManager.exe', 'NetPlusHostAgent.exe') -contains [string]$_.Name)
      )
    }
    foreach ($target in $targets) {
      try { & taskkill.exe /PID $target.ProcessId /T /F 2>&1 | Out-Null } catch { }
    }
  } catch {
    foreach ($procName in @('NetPlusManager', 'NetPlusHostAgent')) {
      Get-Process -Name $procName -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    }
  }
  Start-Sleep -Milliseconds 800

  # Clean previous application payload while keeping %ProgramData%\NetPlus data.
  if (Test-Path -LiteralPath $InstallDir -PathType Container) {
    Write-Step 'Cleaning previous application files'
    foreach ($dir in @('server', 'host-agent', 'node_modules', 'runtime', 'postgres', 'caddy', 'service', 'scripts', 'redist', 'notices', 'docs', 'manager')) {
      $path = Join-Path $InstallDir $dir
      if (Test-Path -LiteralPath $path) {
        Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue
      }
      if (Test-Path -LiteralPath $path) {
        Start-Sleep -Milliseconds 500
        Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue
      }
      if (Test-Path -LiteralPath $path) {
        throw "Could not remove locked path: $path. Close NetPlus Manager/Host Agent or any process using it and retry."
      }
    }
    foreach ($file in @('NetPlusHostAgent.exe', 'NetPlus Portal.url', 'install-manifest.json', 'install-result.json')) {
      $path = Join-Path $InstallDir $file
      if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue }
    }
  }
  New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null

  # Manager: reuse this installer's Electron runtime and swap the app layer for
  # the staged NetPlus Manager app. This keeps one copy of Electron in the bundle.
  Write-Step 'Installing NetPlus Manager runtime'
  $managerDir = Join-Path $InstallDir 'manager'
  New-Item -ItemType Directory -Path $managerDir -Force | Out-Null
  foreach ($item in (Get-ChildItem -LiteralPath $RuntimeRoot -Force)) {
    if ($item.Name -ieq 'resources') { continue }
    if ($item.Name -ieq 'NetPlusInstaller.exe') { continue }
    $target = Join-Path $managerDir $item.Name
    if ($item.PSIsContainer) {
      Copy-Tree $item.FullName $target
    } else {
      Copy-Item -LiteralPath $item.FullName -Destination $target -Force
    }
  }
  $srcResources = Join-Path $RuntimeRoot 'resources'
  if (Test-Path -LiteralPath $srcResources -PathType Container) {
    foreach ($item in (Get-ChildItem -LiteralPath $srcResources -Force)) {
      if ($item.Name -ieq 'payload' -or $item.Name -ieq 'app') { continue }
      $target = Join-Path (Join-Path $managerDir 'resources') $item.Name
      if ($item.PSIsContainer) {
        Copy-Tree $item.FullName $target
      } else {
        New-Item -ItemType Directory -Path (Join-Path $managerDir 'resources') -Force | Out-Null
        Copy-Item -LiteralPath $item.FullName -Destination $target -Force
      }
    }
  }
  $managerApp = Join-Path $managerDir 'resources\app'
  New-Item -ItemType Directory -Path $managerApp -Force | Out-Null
  Copy-Tree (Join-Path $PayloadRoot 'manager-app') $managerApp
  $runtimeExe = Join-Path $RuntimeRoot 'NetPlusInstaller.exe'
  if (-not (Test-Path -LiteralPath $runtimeExe -PathType Leaf)) {
    throw "Installer runtime executable not found: $runtimeExe"
  }
  Copy-Item -LiteralPath $runtimeExe -Destination (Join-Path $managerDir 'NetPlusManager.exe') -Force
  $defaultAsar = Join-Path $managerDir 'resources\default_app.asar'
  if (Test-Path -LiteralPath $defaultAsar) { Remove-Item -LiteralPath $defaultAsar -Force -ErrorAction SilentlyContinue }

  # Common runtime/scripts/notices.
  Write-Step 'Copying installer runtime and scripts'
  Copy-Tree (Join-Path $PayloadRoot 'server\scripts') (Join-Path $InstallDir 'scripts')
  Copy-Tree (Join-Path $PayloadRoot 'server\runtime') (Join-Path $InstallDir 'runtime')
  Copy-Tree (Join-Path $PayloadRoot 'server\notices') (Join-Path $InstallDir 'notices')
  # Both API and host agent resolve production dependencies from {app}\node_modules.
  Copy-Tree (Join-Path $PayloadRoot 'server\node_modules') (Join-Path $InstallDir 'node_modules')
  $uninstallScript = Join-Path $scriptDir 'uninstall-netplus.ps1'
  if (Test-Path -LiteralPath $uninstallScript -PathType Leaf) {
    Copy-Item -LiteralPath $uninstallScript -Destination (Join-Path $InstallDir 'scripts\uninstall-netplus.ps1') -Force
  }

  if ($Mode -ne 'hostagent') {
    Write-Step 'Copying server payload (PostgreSQL, API, portal, services)'
    Copy-Tree (Join-Path $PayloadRoot 'server\api') (Join-Path $InstallDir 'server\api')
    Copy-Tree (Join-Path $PayloadRoot 'server\web') (Join-Path $InstallDir 'server\web')
    Copy-Tree (Join-Path $PayloadRoot 'server\postgres') (Join-Path $InstallDir 'postgres')
    Copy-Tree (Join-Path $PayloadRoot 'server\caddy') (Join-Path $InstallDir 'caddy')
    Copy-Tree (Join-Path $PayloadRoot 'server\service') (Join-Path $InstallDir 'service')
    Copy-Tree (Join-Path $PayloadRoot 'server\redist') (Join-Path $InstallDir 'redist')
    Copy-Tree (Join-Path $PayloadRoot 'server\docs') (Join-Path $InstallDir 'docs')
  }
  if ($Mode -ne 'server') {
    Write-Step 'Copying host agent payload'
    Copy-Tree (Join-Path $PayloadRoot 'host-agent\app') (Join-Path $InstallDir 'host-agent')
  }

  # Legacy cleanup/migration (Session-0 service, old shortcuts, scheduled task binary path).
  $cleanupScript = Join-Path $InstallDir 'scripts\cleanup-legacy-host-agent.ps1'
  if (Test-Path -LiteralPath $cleanupScript -PathType Leaf) {
    Write-Step 'Migrating legacy host-agent entries'
    & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $cleanupScript -InstallDir $InstallDir 2>&1 | ForEach-Object { Write-Output $_ }
  }

  $publicOrigin = ''
  if ($Mode -ne 'hostagent') {
    Write-Step 'Installing server services, database and portal'
    $installServer = Join-Path $InstallDir 'scripts\install-server.ps1'
    if (-not (Test-Path -LiteralPath $installServer -PathType Leaf)) { throw 'install-server.ps1 is missing from payload.' }
    & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $installServer -ConfigPath $ConfigPath 2>&1 | ForEach-Object { Write-Output $_ }
    $installExit = $LASTEXITCODE
    $installResultPath = Join-Path $InstallDir 'install-result.json'
    $installResult = $null
    if (Test-Path -LiteralPath $installResultPath -PathType Leaf) {
      try { $installResult = Get-Content -LiteralPath $installResultPath -Raw | ConvertFrom-Json } catch { }
    }
    if ($installExit -ne 0 -or $null -eq $installResult -or [string]$installResult.status -ne 'ok') {
      $detail = if ($null -ne $installResult) { [string]$installResult.message } else { "install-server exit code $installExit" }
      throw ("Server installation failed: " + $detail)
    }
    $manifestPath = Join-Path $InstallDir 'install-manifest.json'
    if (Test-Path -LiteralPath $manifestPath -PathType Leaf) {
      try {
        $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
        $publicOrigin = [string]$manifest.publicOrigin
      } catch { }
    }
  } else {
    $hostResult = [ordered]@{
      status = 'ok'
      mode = 'hostagent'
      installedAtUtc = [DateTime]::UtcNow.ToString('o')
      installDir = $InstallDir
      dataDir = $DataDir
      message = 'Host agent runtime and NetPlus Manager installed. Open NetPlus Manager to pair this computer.'
    }
    [System.IO.File]::WriteAllText((Join-Path $InstallDir 'install-result.json'), ($hostResult | ConvertTo-Json -Depth 5) + [Environment]::NewLine, $script:Utf8NoBom)
  }

  # Enable RDP Wrapper automatically on Windows client hosts and verify the
  # real TermService state before/after, so multi-session hosts are ready.
  Invoke-RdpWrapperInstallCheck
  $rdpWrapper = $script:RdpWrapperResult

  # Shortcuts and Windows Apps uninstall registration (custom HTML installer UI; only OS-owned shell surfaces).
  Write-Step 'Creating Start Menu shortcuts and uninstall entry'
  $shell = New-Object -ComObject WScript.Shell
  $programs = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\NetPlus'
  New-Item -ItemType Directory -Path $programs -Force | Out-Null
  $managerExe = Join-Path $InstallDir 'manager\NetPlusManager.exe'
  $shortcut = $shell.CreateShortcut((Join-Path $programs 'NetPlus Manager.lnk'))
  $shortcut.TargetPath = $managerExe
  $shortcut.WorkingDirectory = $InstallDir
  $shortcut.Description = 'NetPlus Manager'
  $shortcut.Save()
  if ($Mode -ne 'server') {
    $shortcut = $shell.CreateShortcut((Join-Path $programs 'NetPlus Host Agent.lnk'))
    $shortcut.TargetPath = $managerExe
    $shortcut.Arguments = '--host-agent'
    $shortcut.WorkingDirectory = $InstallDir
    $shortcut.Description = 'NetPlus Host Agent'
    $shortcut.Save()
  }
  if ($Mode -ne 'hostagent' -and $publicOrigin) {
    $urlPath = Join-Path $InstallDir 'NetPlus Portal.url'
    [System.IO.File]::WriteAllText($urlPath, "[InternetShortcut]`r`nURL=$publicOrigin`r`n", $script:Utf8NoBom)
    Copy-Item -LiteralPath $urlPath -Destination (Join-Path $programs 'NetPlus Portal.url') -Force
  }
  $uninstallPath = Join-Path $InstallDir 'scripts\uninstall-netplus.ps1'
  if (Test-Path -LiteralPath $uninstallPath -PathType Leaf) {
    $shortcut = $shell.CreateShortcut((Join-Path $programs 'Uninstall NetPlus.lnk'))
    $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $shortcut.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $uninstallPath + '"'
    $shortcut.WorkingDirectory = $InstallDir
    $shortcut.Description = 'Uninstall NetPlus'
    $shortcut.Save()
  }
  $uninstallKey = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\NetPlus'
  New-Item -Path $uninstallKey -Force | Out-Null
  $version = if ($env:NETPLUS_INSTALLER_APP_VERSION) { [string]$env:NETPLUS_INSTALLER_APP_VERSION } else { '0.1.0-beta.6' }
  Set-ItemProperty -Path $uninstallKey -Name 'DisplayName' -Value 'NetPlus'
  Set-ItemProperty -Path $uninstallKey -Name 'DisplayVersion' -Value $version
  Set-ItemProperty -Path $uninstallKey -Name 'Publisher' -Value 'NetPlus'
  Set-ItemProperty -Path $uninstallKey -Name 'InstallLocation' -Value $InstallDir
  Set-ItemProperty -Path $uninstallKey -Name 'DisplayIcon' -Value $managerExe
  Set-ItemProperty -Path $uninstallKey -Name 'UninstallString' -Value ('"' + (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') + '" -NoProfile -ExecutionPolicy Bypass -File "' + $uninstallPath + '"')
  Set-ItemProperty -Path $uninstallKey -Name 'NoModify' -Value 1 -Type DWord
  Set-ItemProperty -Path $uninstallKey -Name 'NoRepair' -Value 1 -Type DWord

  $summary = if ($Mode -eq 'hostagent') { 'NetPlus host agent and Manager installed.' } else { 'NetPlus installed successfully.' + $(if ($publicOrigin) { ' Portal: ' + $publicOrigin } else { '' }) }
  if ($rdpWrapper -and $rdpWrapper.applicable) {
    $summary += $(if ($rdpWrapper.afterActive) { ' RDP Wrapper active.' } else { ' RDP Wrapper not active.' })
  }
  Write-Step $summary
  Write-Result @{ ok = $true; mode = $Mode; installDir = $InstallDir; publicOrigin = $publicOrigin; rdpWrapper = $rdpWrapper; message = $summary }
  exit 0
} catch {
  $message = $_.Exception.Message
  Write-Output ('[installer] ERROR: ' + $message)
  Write-Result @{ ok = $false; error = $message }
  exit 1
}
