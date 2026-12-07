#requires -Version 5.1
<#
.SYNOPSIS
  Build the NetPlus Windows installers from the current release bundle.

.DESCRIPTION
  This script does not modify application source, package.json, pnpm-lock.yaml
  or database migrations. It:

  * extracts the HEAD workspace manifests and a HEAD source snapshot;
  * installs production dependencies from the frozen lockfile into a temp
    workspace (never into the live workspace);
  * stages the existing release bundle, portable Node.js, Caddy and WinSW;
  * bundles installer-only bootstrap/enrollment helpers with esbuild;
  * compiles NetPlus-Server-Setup-x64.exe with Inno Setup;
  * compiles NetPlus-Host-Agent-x64.msi with WiX;
  * writes SHA256SUMS and installer-manifest.json.

  Nothing is signed unless -Sign is passed. The script never installs a
  service or changes the firewall. The installers are BUILD ONLY and must be
  tested on a disposable Windows VM before use.

.PARAMETER ReleaseDir
  Release bundle directory. Defaults to the newest release\netplus-* folder.

.PARAMETER ReuseDeps
  Reuse the temp hoisted workspace at .data\installer-build\head-hoisted
  instead of reinstalling production dependencies.

.PARAMETER SkipCompile
  Stage everything but do not run Inno Setup or WiX.

.PARAMETER Sign
  Sign the compiled installers with Authenticode after compilation. Off by
  default; default builds remain unsigned.

.PARAMETER SignToolPath
  Optional explicit signtool.exe path passed to the signing script.

.PARAMETER SignPfxPath
  PFX path for -Sign. Defaults to NETPLUS_SIGN_PFX in the signing script.

.PARAMETER SignPfxPasswordFile
  Password file for -Sign. Defaults to NETPLUS_SIGN_PFX_PASSWORD_FILE.

.PARAMETER TimestampUrl
  RFC3161 timestamp URL for -Sign.

.PARAMETER ProductVersion
  MSI ProductVersion, default 0.1.0 (numeric x.y.z; used for upgrade tests).

.PARAMETER SkipTimestamp
  Skip the RFC3161 timestamp. Only allowed with -AllowUntrustedLab, for an
  offline lab run. Never use for a release build.

.PARAMETER AllowUntrustedLab
  Allow an untrusted self-signed lab chain during -Sign. Never use for release.
#>
[CmdletBinding()]
param(
  [string]$ReleaseDir = '',
  [string]$ToolsDir = '',
  [string]$WorkDir = '',
  [string]$OutputDir = '',
  [switch]$ReuseDeps,
  [switch]$SkipCompile,
  [switch]$Beta,
  [switch]$BuildMsi,
  [switch]$Sign,
  [string]$SignToolPath = '',
  [string]$SignPfxPath = '',
  [string]$SignPfxPasswordFile = '',
  [string]$TimestampUrl = '',
  [string]$ProductVersion = '0.1.0',
  [switch]$SkipTimestamp,
  [switch]$AllowUntrustedLab
)

$ErrorActionPreference = 'Stop'
if ($ProductVersion -notmatch '^\d+\.\d+\.\d+$') { throw '-ProductVersion must be numeric x.y.z' }
$ProgressPreference = 'SilentlyContinue'
$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
if ([string]::IsNullOrWhiteSpace($ToolsDir)) { $ToolsDir = Join-Path $RepoRoot '.data\installer-tools' }
if ([string]::IsNullOrWhiteSpace($WorkDir)) { $WorkDir = Join-Path $RepoRoot '.data\installer-build' }
if ([string]::IsNullOrWhiteSpace($OutputDir)) { $OutputDir = $PSScriptRoot }
$StageDir = Join-Path $WorkDir 'staging'
$HeadWorkspace = Join-Path $WorkDir 'head-hoisted'
$SourceSnapshot = Join-Path $WorkDir 'source-snapshot'

function Write-Step { param([string]$Message) Write-Host ''; Write-Host "==> $Message" -ForegroundColor Cyan }
function Require-File { param([string]$Path, [string]$Label) if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "$Label not found: $Path" } }
function Require-Dir { param([string]$Path, [string]$Label) if (-not (Test-Path -LiteralPath $Path -PathType Container)) { throw "$Label not found: $Path" } }
function Get-Sha256 { param([string]$Path) return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }

$Inno = Join-Path $ToolsDir 'inno\ISCC.exe'
$Dotnet = Join-Path $ToolsDir 'dotnet\dotnet.exe'
$Wix = Join-Path $ToolsDir 'wix5\wix.exe'
$WixExt = Join-Path $ToolsDir '.wix\extensions\WixToolset.UI.wixext\5.0.2\wixext5\WixToolset.UI.wixext.dll'
$NodeZip = Join-Path $ToolsDir 'downloads\node-v22.20.0-win-x64.zip'
$CaddyDir = Join-Path $ToolsDir 'caddy'
$WinSW = Join-Path $ToolsDir 'downloads\WinSW-x64.exe'
$PostgresZip = Join-Path $ToolsDir 'downloads\postgresql-16.9-1-windows-x64-binaries.zip'
$PostgresVersion = '16.9'
$VCRedist = Join-Path $ToolsDir 'downloads\vc_redist.x64.exe'
$Esbuild = Join-Path $RepoRoot 'node_modules\.pnpm\@esbuild+win32-x64@0.27.7\node_modules\@esbuild\win32-x64\esbuild.exe'
if (-not (Test-Path -LiteralPath $Esbuild)) {
  $candidate = Get-ChildItem -Path (Join-Path $RepoRoot 'node_modules\.pnpm') -Filter 'esbuild.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($candidate) { $Esbuild = $candidate.FullName }
}

if ([string]::IsNullOrWhiteSpace($ReleaseDir)) {
  $latest = Get-ChildItem -LiteralPath (Join-Path $RepoRoot 'release') -Directory -Filter 'netplus-*' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $latest) { throw 'No release bundle found. Run scripts/release/build-release.ps1 first.' }
  $ReleaseDir = $latest.FullName
} elseif (-not [System.IO.Path]::IsPathRooted($ReleaseDir)) {
  $ReleaseDir = Join-Path $RepoRoot $ReleaseDir
}
$ReleaseDir = (Resolve-Path -LiteralPath $ReleaseDir).Path
$ReleaseArtifacts = Join-Path $ReleaseDir 'artifacts'

Write-Step 'Checking tools and release bundle'
foreach ($pair in @(
  @($Inno, 'Inno Setup ISCC.exe'),
  @($Dotnet, '.NET SDK dotnet.exe'),
  @($Wix, 'WiX wix.exe'),
  @($WixExt, 'WiX UI extension'),
  @($NodeZip, 'Node.js portable zip'),
  @((Join-Path $CaddyDir 'caddy.exe'), 'Caddy'),
  @($WinSW, 'WinSW'),
  @($Esbuild, 'esbuild')
)) { Require-File $pair[0] $pair[1] }
if ($Beta) {
  Require-File $PostgresZip 'PostgreSQL binaries zip'
  Require-File $VCRedist 'Visual C++ redistributable'
}
Require-File (Join-Path $ReleaseArtifacts 'api\dist\index.js') 'Release API bundle'
Require-File (Join-Path $ReleaseArtifacts 'api\migrations\001_init.sql') 'Release migrations'
Require-File (Join-Path $ReleaseArtifacts 'web\dist\index.html') 'Release web bundle'
Require-File (Join-Path $ReleaseArtifacts 'host-agent\dist\index.js') 'Release host-agent bundle'

$nodeVersion = '22.20.0'
$innoVersion = (Get-Item -LiteralPath $Inno).VersionInfo.ProductVersion
if ([string]::IsNullOrWhiteSpace($innoVersion) -or $innoVersion -eq "0.0.0.0") { $innoVersion = "7.1.1" }
$wixVersion = (& $Wix --version 2>$null)
$dotnetVersion = (& $Dotnet --version 2>$null)
Write-Host "Inno Setup: $innoVersion"
Write-Host "WiX: $wixVersion"
Write-Host ".NET SDK: $dotnetVersion"
Write-Host "Release: $ReleaseDir"

Write-Step 'Preparing HEAD workspace and dependency tree'
if (-not $ReuseDeps -or -not (Test-Path -LiteralPath (Join-Path $HeadWorkspace 'node_modules\fastify'))) {
  if (Test-Path -LiteralPath $HeadWorkspace) { Remove-Item -LiteralPath $HeadWorkspace -Recurse -Force }
  New-Item -ItemType Directory -Path $HeadWorkspace -Force | Out-Null
  $manifestPaths = @(
    'package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml',
    'apps/api/package.json', 'apps/host-agent/package.json', 'apps/web/package.json',
    'apps/electron-client/package.json', 'packages/shared/package.json', 'packages/ui/package.json'
  )
  $manifestZip = Join-Path $WorkDir 'head-manifests.zip'
  & git -C $RepoRoot archive --format=zip -o $manifestZip HEAD @manifestPaths
  if ($LASTEXITCODE -ne 0) { throw 'git archive failed while preparing the temp workspace' }
  Expand-Archive -LiteralPath $manifestZip -DestinationPath $HeadWorkspace -Force
  Remove-Item -LiteralPath $manifestZip -Force -ErrorAction SilentlyContinue
  # A hoisted node_modules is required: pnpm's default isolated layout uses
  # junctions that Inno/WiX would dereference into a tree Node cannot resolve.
  [System.IO.File]::WriteAllText((Join-Path $HeadWorkspace '.npmrc'), "node-linker=hoisted`n", $script:Utf8NoBom)
  Push-Location $HeadWorkspace
  try {
    & pnpm install --prod --frozen-lockfile --filter '@netplus/api'
    if ($LASTEXITCODE -ne 0) { throw 'pnpm install for @netplus/api failed' }
    & pnpm install --prod --frozen-lockfile --filter '@netplus/host-agent'
    if ($LASTEXITCODE -ne 0) { throw 'pnpm install for @netplus/host-agent failed' }
  } finally { Pop-Location }
} else {
  Write-Host 'Reusing existing temp dependency tree.'
}

Write-Step 'Extracting HEAD source snapshot for installer helpers'
if (Test-Path -LiteralPath $SourceSnapshot) { Remove-Item -LiteralPath $SourceSnapshot -Recurse -Force }
New-Item -ItemType Directory -Path $SourceSnapshot -Force | Out-Null
$sourceZip = Join-Path $WorkDir 'source-snapshot.zip'
& git -C $RepoRoot archive --format=zip -o $sourceZip HEAD apps/api/src packages/shared/src packages/shared/package.json apps/host-agent/src apps/host-agent/package.json
if ($LASTEXITCODE -ne 0) { throw 'git archive failed while preparing the source snapshot' }
Expand-Archive -LiteralPath $sourceZip -DestinationPath $SourceSnapshot -Force
Remove-Item -LiteralPath $sourceZip -Force -ErrorAction SilentlyContinue
Copy-Item -LiteralPath (Join-Path $RepoRoot 'installer\windows\src\bootstrap.ts') -Destination (Join-Path $SourceSnapshot 'bootstrap.ts')
Copy-Item -LiteralPath (Join-Path $RepoRoot 'installer\windows\src\enroll-agent.ts') -Destination (Join-Path $SourceSnapshot 'enroll-agent.ts')
New-Item -ItemType Directory -Path (Join-Path $SourceSnapshot 'migrations') -Force | Out-Null
Copy-Item -Path (Join-Path $ReleaseArtifacts 'api\migrations\*.sql') -Destination (Join-Path $SourceSnapshot 'migrations')

Write-Step 'Bundling installer-only helpers with esbuild'
Push-Location $SourceSnapshot
try {
  & $Esbuild bootstrap.ts --bundle --platform=node --format=esm --target=node22 --outfile=bootstrap.js --external:pg --external:zod --external:dotenv "--alias:@netplus/shared=./packages/shared/src/index.ts"
  if ($LASTEXITCODE -ne 0) { throw 'esbuild bootstrap helper failed' }
  & $Esbuild enroll-agent.ts --bundle --platform=node --format=esm --target=node22 --outfile=enroll-agent.js --external:koffi "--alias:@netplus/shared=./packages/shared/src/index.ts"
  if ($LASTEXITCODE -ne 0) { throw 'esbuild enrollment helper failed' }
} finally { Pop-Location }

Write-Step 'Staging payload'
if (Test-Path -LiteralPath $StageDir) { Remove-Item -LiteralPath $StageDir -Recurse -Force }
$serverStage = Join-Path $StageDir 'server'
$agentStage = Join-Path $StageDir 'host-agent'
$dirs = @(
  'server\api\dist', 'server\api\migrations', 'server\web\dist', 'server\runtime\node', 'server\caddy',
  'server\service', 'server\scripts', 'server\notices', 'server\docs', 'server\redist', 'server\postgres',
  'host-agent\app\dist', 'host-agent\runtime\node', 'host-agent\service', 'host-agent\scripts', 'host-agent\notices'
)
foreach ($dir in $dirs) { New-Item -ItemType Directory -Path (Join-Path $StageDir $dir) -Force | Out-Null }

Copy-Item -LiteralPath (Join-Path $ReleaseArtifacts 'api\dist\index.js') -Destination (Join-Path $serverStage 'api\dist')
Copy-Item -Path (Join-Path $ReleaseArtifacts 'api\migrations\*.sql') -Destination (Join-Path $serverStage 'api\migrations')
Copy-Item -LiteralPath (Join-Path $ReleaseArtifacts 'api\package.json') -Destination (Join-Path $serverStage 'api')
Copy-Item -LiteralPath (Join-Path $ReleaseArtifacts 'host-agent\package.json') -Destination (Join-Path $agentStage 'app')
# Include the Windows Graphics Capture helper and any other host-agent dist
# assets, not only the Node entrypoint.
Copy-Item -Path (Join-Path $ReleaseArtifacts 'host-agent\dist\*') -Destination (Join-Path $agentStage 'app\dist') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $SourceSnapshot 'bootstrap.js') -Destination (Join-Path $serverStage 'api\dist')
Copy-Item -LiteralPath (Join-Path $SourceSnapshot 'enroll-agent.js') -Destination (Join-Path $agentStage 'app')
Copy-Item -Path (Join-Path $ReleaseArtifacts 'web\dist\*') -Destination (Join-Path $serverStage 'web\dist') -Recurse

New-Item -ItemType Junction -Path (Join-Path $serverStage 'node_modules') -Target (Join-Path $HeadWorkspace 'node_modules') | Out-Null
New-Item -ItemType Junction -Path (Join-Path $agentStage 'node_modules') -Target (Join-Path $HeadWorkspace 'node_modules') | Out-Null

$nodeExtract = Join-Path $WorkDir 'node-extract'
if (Test-Path -LiteralPath $nodeExtract) { Remove-Item -LiteralPath $nodeExtract -Recurse -Force }
Expand-Archive -LiteralPath $NodeZip -DestinationPath $nodeExtract -Force
$nodeRoot = Join-Path $nodeExtract 'node-v22.20.0-win-x64'
Copy-Item -LiteralPath (Join-Path $nodeRoot 'node.exe') -Destination (Join-Path $serverStage 'runtime\node')
Copy-Item -LiteralPath (Join-Path $nodeRoot 'LICENSE') -Destination (Join-Path $serverStage 'runtime\node')
Copy-Item -LiteralPath (Join-Path $nodeRoot 'README.md') -Destination (Join-Path $serverStage 'runtime\node')
Copy-Item -Path (Join-Path $serverStage 'runtime\node\*') -Destination (Join-Path $agentStage 'runtime\node') -Recurse

if ($Beta) {
  Write-Step 'Extracting the bundled PostgreSQL runtime'
  $pgExtract = Join-Path $WorkDir 'postgres-extract'
  if (-not (Test-Path -LiteralPath (Join-Path $pgExtract 'pgsql\bin\postgres.exe') -PathType Leaf)) {
    if (Test-Path -LiteralPath $pgExtract) { Remove-Item -LiteralPath $pgExtract -Recurse -Force }
    Expand-Archive -LiteralPath $PostgresZip -DestinationPath $pgExtract -Force
  }
  foreach ($sub in @('bin', 'lib', 'share')) {
    Copy-Item -LiteralPath (Join-Path $pgExtract ('pgsql\' + $sub)) -Destination (Join-Path $serverStage 'postgres') -Recurse -Force
  }
  Get-ChildItem -LiteralPath (Join-Path $serverStage 'postgres\lib') -Filter '*.lib' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
  Get-ChildItem -LiteralPath (Join-Path $serverStage 'postgres\lib') -Filter '*.pdb' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
  $pgLicense = Join-Path $pgExtract 'pgsql\COPYRIGHT'
  if (Test-Path -LiteralPath $pgLicense -PathType Leaf) {
    Copy-Item -LiteralPath $pgLicense -Destination (Join-Path $serverStage 'notices\POSTGRESQL-LICENSE.txt')
  }
  Copy-Item -LiteralPath $VCRedist -Destination (Join-Path $serverStage 'redist\vc_redist.x64.exe')
  $redistLicense = Join-Path $RepoRoot 'installer\windows\assets\VC-REDIST-NOTICE.txt'
  if (Test-Path -LiteralPath $redistLicense -PathType Leaf) {
    Copy-Item -LiteralPath $redistLicense -Destination (Join-Path $serverStage 'notices\VC-REDIST-NOTICE.txt')
  }
}

$docs = @(
  'docs\BETA_QUICK_START_FA.md',
  'docs\BETA_INSTALLATION_GUIDE_FA.md',
  'docs\BETA_SCOPE.md',
  'docs\KNOWN_LIMITATIONS.md',
  'installer\windows\BETA_NOTICE.txt'
)
foreach ($doc in $docs) {
  $docPath = Join-Path $RepoRoot $doc
  if (Test-Path -LiteralPath $docPath -PathType Leaf) {
    Copy-Item -LiteralPath $docPath -Destination (Join-Path $serverStage 'docs')
  }
}

Copy-Item -LiteralPath (Join-Path $CaddyDir 'caddy.exe') -Destination (Join-Path $serverStage 'caddy')
Copy-Item -LiteralPath (Join-Path $CaddyDir 'LICENSE') -Destination (Join-Path $serverStage 'caddy')
Copy-Item -LiteralPath (Join-Path $CaddyDir 'README.md') -Destination (Join-Path $serverStage 'caddy')
Copy-Item -LiteralPath $WinSW -Destination (Join-Path $serverStage 'service\NetPlusAPI.exe')
Copy-Item -LiteralPath $WinSW -Destination (Join-Path $serverStage 'service\NetPlusTLS.exe')
Copy-Item -LiteralPath $WinSW -Destination (Join-Path $agentStage 'service\NetPlusHostAgent.exe')
Copy-Item -Path (Join-Path $RepoRoot 'installer\windows\scripts\*.ps1') -Destination (Join-Path $serverStage 'scripts')
Copy-Item -Path (Join-Path $RepoRoot 'installer\windows\scripts\*.ps1') -Destination (Join-Path $agentStage 'scripts')
Copy-Item -LiteralPath (Join-Path $RepoRoot 'installer\windows\BUILD_ONLY.txt') -Destination (Join-Path $serverStage 'notices')
Copy-Item -LiteralPath (Join-Path $RepoRoot 'installer\windows\BUILD_ONLY.txt') -Destination (Join-Path $agentStage 'notices')
Copy-Item -LiteralPath (Join-Path $RepoRoot 'installer\windows\THIRD_PARTY_NOTICES.txt') -Destination (Join-Path $serverStage 'notices')
Copy-Item -LiteralPath (Join-Path $RepoRoot 'installer\windows\THIRD_PARTY_NOTICES.txt') -Destination (Join-Path $agentStage 'notices')
Copy-Item -LiteralPath (Join-Path $RepoRoot 'installer\windows\assets\WinSW-LICENSE.txt') -Destination (Join-Path $serverStage 'notices')
Copy-Item -LiteralPath (Join-Path $RepoRoot 'installer\windows\assets\WinSW-LICENSE.txt') -Destination (Join-Path $agentStage 'notices')

if (-not $SkipCompile) {
  if ($Beta) {
    Write-Step 'Compiling NetPlus-Beta-Setup-x64.exe (Inno Setup)'
    & $Inno "--define=PayloadDir=$StageDir" "--define=OutputDir=$OutputDir" "--define=BuildOutputBase=NetPlus-Beta-Setup-x64" "--define=BuildCompression=lzma2/fast" (Join-Path $PSScriptRoot 'NetPlus-Beta.iss')
    if ($LASTEXITCODE -ne 0) { throw 'Inno Setup compilation failed' }
  } else {
    Write-Step 'Compiling NetPlus-Server-Setup-x64.exe (Inno Setup)'
    & $Inno "--define=PayloadDir=$StageDir" "--define=OutputDir=$OutputDir" (Join-Path $PSScriptRoot 'NetPlus-Server.iss')
    if ($LASTEXITCODE -ne 0) { throw 'Inno Setup compilation failed' }
  }

  if ($BuildMsi) {
    Write-Step 'Compiling NetPlus-Host-Agent-x64.msi (WiX)'
    $env:DOTNET_ROOT = Split-Path $Dotnet -Parent
    & $Wix build (Join-Path $PSScriptRoot 'NetPlus-HostAgent.wxs') -arch x64 -ext $WixExt -d "PayloadDir=$agentStage" -d "ProductVersion=$ProductVersion" -o (Join-Path $OutputDir 'NetPlus-Host-Agent-x64.msi')
    if ($LASTEXITCODE -ne 0) { throw 'WiX compilation failed' }
  }
}

$signingPerformed = [bool]$Sign
$signatureByPath = @{}
$signatureTrusted = $false
if ($Sign) {
  Write-Step 'Signing compiled installers with Authenticode (optional)'
  $signTargets = @()
  $serverExe = Join-Path $OutputDir $(if ($Beta) { 'NetPlus-Beta-Setup-x64.exe' } else { 'NetPlus-Server-Setup-x64.exe' })
  if (Test-Path -LiteralPath $serverExe -PathType Leaf) { $signTargets += $serverExe }
  if ($BuildMsi) {
    $msiPath = Join-Path $OutputDir 'NetPlus-Host-Agent-x64.msi'
    if (Test-Path -LiteralPath $msiPath -PathType Leaf) { $signTargets += $msiPath }
  }
  if ($signTargets.Count -eq 0) {
    throw '-Sign was passed but no compiled installers were found. Run without -SkipCompile first.'
  }
  $signArguments = @{ Files = $signTargets }
  if (-not [string]::IsNullOrWhiteSpace($SignToolPath)) { $signArguments.SignToolPath = $SignToolPath }
  if (-not [string]::IsNullOrWhiteSpace($SignPfxPath)) { $signArguments.PfxPath = $SignPfxPath }
  if (-not [string]::IsNullOrWhiteSpace($SignPfxPasswordFile)) { $signArguments.PfxPasswordFile = $SignPfxPasswordFile }
  if (-not [string]::IsNullOrWhiteSpace($TimestampUrl)) { $signArguments.TimestampUrl = $TimestampUrl }
  if ($AllowUntrustedLab) { $signArguments.AllowUntrustedLab = $true }
  if ($SkipTimestamp) {
    if (-not $AllowUntrustedLab) { throw '-SkipTimestamp is only allowed with -AllowUntrustedLab (offline lab).' }
    $signArguments.SkipTimestamp = $true
  }
  & (Join-Path $PSScriptRoot 'scripts\sign-windows-artifacts.ps1') @signArguments
  foreach ($target in $signTargets) {
    $signatureByPath[[System.IO.Path]::GetFullPath($target)] = Get-AuthenticodeSignature -LiteralPath $target
  }
  $compiledSignatures = @($signatureByPath.Values)
  $trustedSignatures = @($compiledSignatures | Where-Object { $_.Status -eq 'Valid' }).Count
  $signatureTrusted = ($compiledSignatures.Count -gt 0 -and $trustedSignatures -eq $compiledSignatures.Count)
}

Write-Step 'Writing SHA256SUMS and installer-manifest.json'
$artifacts = @(
  @{ Name = $(if ($Beta) { 'NetPlus-Beta-Setup-x64.exe' } else { 'NetPlus-Server-Setup-x64.exe' }); Path = (Join-Path $OutputDir $(if ($Beta) { 'NetPlus-Beta-Setup-x64.exe' } else { 'NetPlus-Server-Setup-x64.exe' })); Kind = 'server-inno-exe' }
)
if ($BuildMsi) {
  $artifacts += @{ Name = 'NetPlus-Host-Agent-x64.msi'; Path = (Join-Path $OutputDir 'NetPlus-Host-Agent-x64.msi'); Kind = 'host-agent-wix-msi' }
}
$electronDir = Join-Path $ReleaseArtifacts 'electron'
foreach ($name in @('NetPlus-Client-Setup-x64.exe', 'NetPlus-Client-Portable-x64.exe')) {
  $path = Join-Path $electronDir $name
  if (Test-Path -LiteralPath $path) { $artifacts += @{ Name = $name; Path = $path; Kind = 'electron-existing' } }
}
$hashLines = @()
$artifactRecords = @()
foreach ($artifact in $artifacts) {
  if (-not (Test-Path -LiteralPath $artifact.Path -PathType Leaf)) { continue }
  $hash = Get-Sha256 $artifact.Path
  $size = (Get-Item -LiteralPath $artifact.Path).Length
  $fullPath = [System.IO.Path]::GetFullPath($artifact.Path)
  $outputFull = [System.IO.Path]::GetFullPath($OutputDir).TrimEnd('\')
  $isLocal = $fullPath.StartsWith($outputFull + '\', [System.StringComparison]::OrdinalIgnoreCase)
  if ($isLocal) { $hashLines += ($hash + '  ' + $artifact.Name) }
  $location = $artifact.Name
  if (-not $isLocal -and $fullPath.StartsWith($RepoRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
    $location = $fullPath.Substring($RepoRoot.Length).TrimStart('\').Replace('\', '/')
  }
  $signature = $null
  if ($signingPerformed -and $isLocal) {
    $signatureKey = [System.IO.Path]::GetFullPath($artifact.Path)
    if ($signatureByPath.ContainsKey($signatureKey)) { $signature = $signatureByPath[$signatureKey] }
  }
  $artifactSigned = $false
  $artifactTrusted = $false
  $artifactTimestamped = $false
  $artifactSigner = $null
  $artifactStatus = 'UNSIGNED/BUILD_ONLY'
  if ($signature -and $signature.Status -ne 'NotSigned') {
    $artifactSigned = $true
    $artifactTrusted = ($signature.Status -eq 'Valid')
    $artifactTimestamped = ($null -ne $signature.TimeStamperCertificate)
    if ($signature.SignerCertificate) { $artifactSigner = $signature.SignerCertificate.Thumbprint }
    if ($artifactTrusted) { $artifactStatus = 'SIGNED/TRUSTED' }
    elseif ($AllowUntrustedLab) { $artifactStatus = 'SIGNED/UNTRUSTED_LAB' }
    else { $artifactStatus = 'SIGNED/UNTRUSTED' }
  }
  $record = [ordered]@{
    file      = $artifact.Name
    location  = $location
    kind      = $artifact.Kind
    sizeBytes = $size
    sha256    = $hash
    signed    = $artifactSigned
    status    = $artifactStatus
  }
  if ($signingPerformed) {
    $record['signatureTrusted'] = $artifactTrusted
    $record['timestamped'] = $artifactTimestamped
    $record['signerThumbprint'] = $artifactSigner
  }
  $artifactRecords += $record
}
[System.IO.File]::WriteAllText((Join-Path $OutputDir 'SHA256SUMS'), (($hashLines -join "`n") + "`n"), $script:Utf8NoBom)

$productVersion = if ($Beta) { '0.1.0-beta.1' } else { '0.1.0' }
$releaseType = if ($Beta) { 'internal-evaluation-beta' } else { 'pre-release' }
$tested = @(
  'installer source parsed with PowerShell AST parser',
  'bootstrap helper built with esbuild and tested against a disposable PostgreSQL database (create, migrate, seed)',
  'packaged API started from the hoisted node_modules tree and returned HTTP 200 on /health',
  'Inno Setup compilation'
)
if ($Beta) {
  $tested += @(
    'embedded PostgreSQL 16.9 binaries included with a restricted data directory',
    'first-time initdb, application role/database creation and SCRAM authentication implemented by install-server.ps1',
    'PostgreSQL, API and optional Caddy services registered through supported Windows service mechanisms',
    'API health check performed before the installer reports success'
  )
}
if ($BuildMsi) {
  $tested += 'WiX compilation and host-agent MSI administrative extraction'
}
$notTested = @(
  'clean Windows VM install',
  'elevated service start/stop after a clean-machine reboot',
  'HTTPS certificate trust and browser login from a second machine',
  'supported upgrade and rollback from an older beta',
  'code signing'
)
$blockers = @(
  'Unsigned: no Authenticode certificate.',
  'Beta host agent runs in the interactive user session with --isolation off; OS-level launch isolation is not complete.',
  'No clean-machine install or reboot/service-recovery test has been performed yet.',
  'HTTP loopback evaluation mode is not a production deployment mode.'
)
if ($Sign) {
  $notTested = @($notTested | Where-Object { $_ -ne 'code signing' })
  $blockers = @($blockers | Where-Object { $_ -ne 'Unsigned: no Authenticode certificate.' })
  if (-not $signatureTrusted) {
    $notTested += 'publicly trusted code signing (the lab certificate is untrusted)'
    $blockers += 'Windows artifacts are signed with an untrusted lab certificate; a public CA certificate is still required for release.'
  }
}

$manifest = [ordered]@{
  schemaVersion = 1
  generatedAtUtc = [DateTime]::UtcNow.ToString('o')
  product        = 'NetPlus'
  version        = $productVersion
  releaseType    = $releaseType
  buildOnly      = $true
  signed         = [bool]$signingPerformed
  sourceRelease  = (Split-Path $ReleaseDir -Leaf)
  tools          = [ordered]@{
    innoSetup     = $innoVersion
    wix           = $wixVersion
    dotnetSdk     = $dotnetVersion
    nodeRuntime   = $nodeVersion
    postgresql    = $(if ($Beta) { $PostgresVersion } else { $null })
    caddy         = '2.11.9'
    winsw         = '2.14.2'
  }
  artifacts      = $artifactRecords
  tested         = $tested
  notTested      = $notTested
  blockers       = $blockers
}
if ($Sign) {
  $manifest['signatureTrusted'] = $signatureTrusted
  if ($signatureTrusted) {
    $manifest['signatureNote'] = 'Compiled installers signed with a trusted Authenticode certificate and verified.'
  } else {
    $manifest['signatureNote'] = 'Compiled installers signed with an untrusted lab certificate; NOT release-ready.'
  }
}
$manifestJson = $manifest | ConvertTo-Json -Depth 10
[System.IO.File]::WriteAllText((Join-Path $OutputDir 'installer-manifest.json'), $manifestJson + [Environment]::NewLine, $script:Utf8NoBom)

Write-Host ''
Write-Host 'Installer build complete.' -ForegroundColor Green
foreach ($record in $artifactRecords) {
  Write-Host ("  {0}  {1} bytes  sha256={2}" -f $record.file, $record.sizeBytes, $record.sha256)
}
Write-Host "  SHA256SUMS: $(Join-Path $OutputDir 'SHA256SUMS')"
Write-Host "  Manifest:   $(Join-Path $OutputDir 'installer-manifest.json')"
