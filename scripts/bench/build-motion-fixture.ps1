#requires -Version 5.1
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$source = Join-Path $root 'apps\host-agent\native\motion-fixture\NetPlusMotionFixture.cs'
$outDir = Join-Path $root '.data\bench'
$out = Join-Path $outDir 'NetPlusMotionFixture.exe'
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
