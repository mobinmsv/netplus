#requires -Version 5.1
[CmdletBinding()]
param([switch]$Confirm)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$source = Join-Path $root 'docker'
$releaseDir = Join-Path $root 'release'
$outDir = Join-Path $releaseDir 'docker'
$zip = Join-Path $releaseDir 'NetPlus-Docker-Deployment.zip'
if (-not $Confirm) { Write-Host 'Refusing to write release artifacts without -Confirm.'; exit 2 }
if (-not (Test-Path $source)) { throw "docker source missing: $source" }
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
if (Test-Path $zip) { Remove-Item -LiteralPath $zip -Force }
Compress-Archive -Path (Join-Path $source '*') -DestinationPath $zip -CompressionLevel Optimal
$hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -LiteralPath ($zip + '.sha256') -Encoding ASCII -Value ("{0}  NetPlus-Docker-Deployment.zip" -f $hash)
Write-Host ("Wrote {0} ({1} bytes, sha256 {2})" -f $zip, (Get-Item $zip).Length, $hash)
