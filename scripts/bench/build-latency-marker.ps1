#requires -Version 5.1
<#
.SYNOPSIS
Compile the deterministic input-to-display marker used by input-latency.mjs.
This is a local benchmark fixture, not a product installer.
#>
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$source = Join-Path $root 'apps\host-agent\native\latency-marker\LatencyMarker.cs'
$outDir = Join-Path $root '.data\phase7-demo\latency-marker'
$out = Join-Path $outDir 'LatencyMarker.exe'
$cscCandidates = @(
  (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
  (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
)
$csc = $cscCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $csc) { throw 'In-box C# compiler (csc.exe) not found.' }
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
& $csc /nologo /optimize+ /target:winexe "/out:$out" $source
if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }
Write-Host "OK $out"
