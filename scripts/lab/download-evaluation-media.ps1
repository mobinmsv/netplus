#requires -Version 5.1
<#
.SYNOPSIS
Download the official Windows Server 2022 Evaluation ISO (Desktop Experience,
en-us) from Microsoft to the NetPlus lab media directory.

.DESCRIPTION
This script downloads only Microsoft's official Windows Server 2022 evaluation
ISO. It resolves the Microsoft Evaluation Center fwlink at runtime, verifies
the final host is a microsoft.com host, checks the advertised size against the
known official size (5,044,094,976 bytes), and refuses to use a partial or
wrong-sized file.

It is idempotent: if the ISO already exists with the correct size it exits
without downloading again. A partial .part file is resumed with curl. It never
downloads Windows 11 client media, never uses third-party mirrors, never enters
a product key and never bypasses activation or licensing.

The script requires -Confirm before creating the media directory or writing any
file. -ResolveOnly performs a read-only HEAD request and does not require
-Confirm.

.EXAMPLE
# Read-only: resolve and verify the current official URL/size.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\download-evaluation-media.ps1 -ResolveOnly

.EXAMPLE
# Download after reviewing the resolved URL and free space.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\download-evaluation-media.ps1 -Confirm -HashMedia

.EXAMPLE
# Verify an existing file against an operator-supplied SHA-256.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\download-evaluation-media.ps1 -Confirm -ExpectedSha256 <sha256>
#>
[CmdletBinding()]
param(
  [switch]$Confirm,
  [switch]$ResolveOnly,
  [string]$LabRoot = 'D:\NetPlusLab',
  [string]$Destination = '',
  [long]$ExpectedBytes = 5044094976,
  [string]$ExpectedSha256 = '',
  [switch]$HashMedia,
  [switch]$Force,
  [int]$MinimumFreeGB = 8
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptDir '_common.ps1')

function Resolve-LabEvaluationMedia {
  param(
    [Parameter(Mandatory = $true)][string]$Fwlink,
    [Parameter(Mandatory = $true)][string]$ExpectedFileName
  )
  $request = [System.Net.WebRequest]::Create($Fwlink)
  $request.Method = 'HEAD'
  $request.AllowAutoRedirect = $true
  $request.MaximumAutomaticRedirections = 10
  $request.Timeout = 60000
  $request.UserAgent = 'NetPlus-Lab-MediaResolver/1.0'
  $response = $null
  try {
    $response = $request.GetResponse()
    $finalUri = $response.ResponseUri
    if (-not $finalUri) { throw 'The Microsoft fwlink response did not include a final URI.' }
    $hostName = $finalUri.Host.ToLowerInvariant()
    if (-not ($hostName -eq 'microsoft.com' -or $hostName.EndsWith('.microsoft.com', [StringComparison]::OrdinalIgnoreCase))) {
      throw "Resolved host '$hostName' is not a microsoft.com host. Refusing to download from an unofficial source."
    }
    $fileName = [IO.Path]::GetFileName($finalUri.AbsolutePath)
    if ($fileName -ine $ExpectedFileName) {
      throw "Resolved file name '$fileName' does not match the expected official '$ExpectedFileName'."
    }
    $etag = ''
    try { $etag = [string]$response.Headers['ETag'] } catch { }
    return [pscustomobject]@{
      FinalUrl      = $finalUri.AbsoluteUri
      Host          = $hostName
      FileName      = $fileName
      ContentLength = [int64]$response.ContentLength
      ContentType   = [string]$response.ContentType
      LastModified  = $response.LastModified
      ETag          = $etag
    }
  } finally {
    if ($response) { $response.Close() }
  }
}

try {
  if ($ExpectedBytes -le 0) { throw 'ExpectedBytes must be positive.' }
  Assert-LabPathSafe -Path $LabRoot

  if (-not $Destination) {
    $Destination = Join-Path $LabRoot (Join-Path 'media' $script:NetPlusLabDefaults.WindowsServer2022EvalIsoName)
  }
  if (-not [IO.Path]::IsPathRooted($Destination)) {
    throw "Destination '$Destination' must be an absolute path."
  }
  $Destination = [IO.Path]::GetFullPath($Destination)
  if (-not (Test-LabPathUnderRoot -Path $Destination -Root $LabRoot)) {
    throw "Destination '$Destination' must be under LabRoot '$LabRoot'."
  }
  if ([IO.Path]::GetFileName($Destination) -ine $script:NetPlusLabDefaults.WindowsServer2022EvalIsoName) {
    throw "Destination file name must be '$($script:NetPlusLabDefaults.WindowsServer2022EvalIsoName)'."
  }

  Write-Host ''
  Write-Host 'Official Windows Server 2022 evaluation media' -ForegroundColor Cyan
  Write-Host ("Evaluation page: {0}" -f $script:NetPlusLabDefaults.WindowsServer2022EvalUrl)
  Write-Host ("Fwlink:          {0}" -f $script:NetPlusLabDefaults.WindowsServer2022EvalIsoFwlink)
  Write-Host ("Expected bytes:  {0:N0} ({1:N2} GiB)" -f $ExpectedBytes, ($ExpectedBytes / 1GB))
  Write-Host ''

  Write-Host 'Resolving the current Microsoft download URL (HEAD request)...'
  $resolved = Resolve-LabEvaluationMedia `
    -Fwlink $script:NetPlusLabDefaults.WindowsServer2022EvalIsoFwlink `
    -ExpectedFileName $script:NetPlusLabDefaults.WindowsServer2022EvalIsoName
  Write-Host ("Final URL:       {0}" -f $resolved.FinalUrl)
  Write-Host ("HTTP size:       {0:N0} bytes" -f $resolved.ContentLength)
  Write-Host ("ETag:            {0}" -f $(if ($resolved.ETag) { $resolved.ETag } else { '<none>'}))
  if ($resolved.ContentLength -gt 0 -and $resolved.ContentLength -ne $ExpectedBytes) {
    throw "Microsoft advertises $($resolved.ContentLength) bytes, but the known official size is $ExpectedBytes. Refusing to download an unexpected file."
  }
  Write-Host 'Resolved URL and size match the official Windows Server 2022 evaluation ISO.' -ForegroundColor Green

  if ($ResolveOnly) {
    Write-Host ''
    Write-Host 'RESULT: RESOLVED (read-only; no media directory was created and no file was downloaded).' -ForegroundColor Green
    exit 0
  }

  if (-not $Confirm) {
    Write-Host ''
    Write-Host 'REFUSED: downloading a multi-GB ISO and writing it to disk requires -Confirm.' -ForegroundColor Red
    Write-Host ("Review the resolved URL above, then re-run with -Confirm. Destination: {0}" -f $Destination)
    Write-Host 'No directory was created and no file was downloaded.'
    exit 2
  }

  $mediaDir = Split-Path -Parent $Destination
  if (-not (Test-Path -LiteralPath $mediaDir -PathType Container)) {
    Write-Host ("Creating media directory: {0}" -f $mediaDir)
    New-Item -ItemType Directory -Force -Path $mediaDir | Out-Null
  }

  $freeGB = Get-LabFreeSpaceGB -Path $LabRoot
  $requiredGB = [math]::Max([double]$MinimumFreeGB, (($ExpectedBytes / 1GB) + 2.0))
  if ($freeGB -eq $null) {
    throw "Cannot determine free space for LabRoot '$LabRoot'. Refusing to download."
  }
  if ($freeGB -lt $requiredGB) {
    throw ("LabRoot free space is {0:N2} GB; the download needs at least {1:N2} GB free. Free space and retry." -f $freeGB, $requiredGB)
  }
  Write-Host ("Free space on LabRoot: {0:N2} GB (need at least {1:N2} GB)." -f $freeGB, $requiredGB)

  $partPath = $Destination + '.part'
  $existing = $null
  if (Test-Path -LiteralPath $Destination -PathType Leaf) {
    $existing = Get-Item -LiteralPath $Destination
    if ($existing.Length -eq $ExpectedBytes) {
      Write-Host ("ISO already exists with the correct size: {0}" -f $Destination) -ForegroundColor Green
      if ($ExpectedSha256 -or $HashMedia) {
        $hash = Get-LabFileSha256 -Path $Destination
        if (-not $hash) { throw 'Could not compute the ISO SHA-256.' }
        if ($ExpectedSha256 -and $hash -ne $ExpectedSha256) {
          throw "Existing ISO SHA-256 mismatch. Expected $ExpectedSha256; actual $hash. Refusing to use it."
        }
        Write-Host ("SHA-256: {0}" -f $hash)
      } else {
        Write-Host 'Size verified. SHA-256 not computed (use -HashMedia or -ExpectedSha256).'
      }
      Write-Host 'No download was performed.'
      exit 0
    }
    if (-not $Force) {
      throw ("Existing file has the wrong size ({0:N0} bytes, expected {1:N0}). Refusing to overwrite. Re-run with -Force to quarantine it and download again." -f $existing.Length, $ExpectedBytes)
    }
    $quarantine = $Destination + '.corrupt-' + (Get-Date -Format 'yyyyMMddHHmmss')
    Write-Host ("Quarantining wrong-sized existing file to: {0}" -f $quarantine) -ForegroundColor Yellow
    Move-Item -LiteralPath $Destination -Destination $quarantine -Force
  }

  if (Test-Path -LiteralPath $partPath -PathType Leaf) {
    $part = Get-Item -LiteralPath $partPath
    if ($part.Length -gt $ExpectedBytes) {
      if (-not $Force) {
        throw ("Partial file '{0}' is larger than the official ISO ({1:N0} > {2:N0} bytes). Refusing to resume. Re-run with -Force to quarantine it." -f $partPath, $part.Length, $ExpectedBytes)
      }
      $quarantine = $partPath + '.corrupt-' + (Get-Date -Format 'yyyyMMddHHmmss')
      Move-Item -LiteralPath $partPath -Destination $quarantine -Force
      Write-Host ("Quarantined oversized partial file to: {0}" -f $quarantine) -ForegroundColor Yellow
    } else {
      Write-Host ("Resuming partial download at {0:N0} bytes." -f $part.Length)
    }
  }

  $curl = Get-Command 'curl.exe' -ErrorAction SilentlyContinue
  if (-not $curl) { $curl = Get-Command 'curl' -ErrorAction SilentlyContinue }
  if (-not $curl) {
    throw 'curl was not found. Windows 11 normally includes C:\Windows\System32\curl.exe. Install/repair curl or download the ISO manually from the official Microsoft page; do not use a third-party mirror.'
  }

  Write-Host ''
  Write-Host ("Downloading to: {0}" -f $partPath)
  Write-Host 'This can take a long time on a slow connection. Do not close the window.'
  $curlArgs = @(
    '--location',
    '--fail',
    '--retry', '3',
    '--retry-delay', '5',
    '--continue-at', '-',
    '--output', $partPath,
    $resolved.FinalUrl
  )
  & $curl.Source @curlArgs
  $curlExit = $LASTEXITCODE
  if ($curlExit -ne 0) {
    throw ("curl failed with exit code {0}. The partial file was kept at '{1}' so a later run can resume." -f $curlExit, $partPath)
  }

  if (-not (Test-Path -LiteralPath $partPath -PathType Leaf)) {
    throw "Download finished but the partial file '$partPath' is missing."
  }
  $downloaded = Get-Item -LiteralPath $partPath
  if ($downloaded.Length -ne $ExpectedBytes) {
    throw ("Downloaded file size is {0:N0} bytes, expected {1:N0}. The file was kept at '{2}' for inspection; do not use it." -f $downloaded.Length, $ExpectedBytes, $partPath)
  }

  Move-Item -LiteralPath $partPath -Destination $Destination -Force
  $final = Get-Item -LiteralPath $Destination
  Write-Host ''
  Write-Host ("Downloaded: {0}" -f $final.FullName) -ForegroundColor Green
  Write-Host ("Size:       {0:N0} bytes ({1:N2} GiB)" -f $final.Length, ($final.Length / 1GB))

  $sha256 = ''
  if ($ExpectedSha256 -or $HashMedia) {
    Write-Host 'Computing SHA-256...'
    $sha256 = Get-LabFileSha256 -Path $Destination
    if (-not $sha256) { throw 'Could not compute the ISO SHA-256.' }
    if ($ExpectedSha256 -and $sha256 -ne $ExpectedSha256) {
      $quarantine = $Destination + '.sha256-mismatch-' + (Get-Date -Format 'yyyyMMddHHmmss')
      Move-Item -LiteralPath $Destination -Destination $quarantine -Force
      throw ("SHA-256 mismatch. Expected {0}; actual {1}. The file was quarantined at '{2}' and must not be used." -f $ExpectedSha256, $sha256, $quarantine)
    }
    Write-Host ("SHA-256:    {0}" -f $sha256)
  } else {
    Write-Host 'SHA-256:    not computed (use -HashMedia or -ExpectedSha256).'
  }

  $verificationPath = $Destination + '.verification.json'
  $verification = [pscustomobject]@{
    product            = 'Windows Server 2022 Evaluation (Desktop Experience, en-us)'
    officialPage       = $script:NetPlusLabDefaults.WindowsServer2022EvalUrl
    fwlink             = $script:NetPlusLabDefaults.WindowsServer2022EvalIsoFwlink
    finalUrl           = $resolved.FinalUrl
    path               = $Destination
    bytes              = $final.Length
    expectedBytes      = $ExpectedBytes
    sha256             = $sha256
    sha256Source       = if ($ExpectedSha256) { 'operator-supplied' } elseif ($sha256) { 'computed-local' } else { '' }
    httpETag           = $resolved.ETag
    downloadedAt       = (Get-Date).ToString('o')
    evaluationTerms    = '180-day evaluation; activate over the internet within 10 days; no activation or licensing bypass.'
    verificationStatus = if ($ExpectedSha256) { 'size-and-sha256' } elseif ($sha256) { 'size-and-local-sha256' } else { 'size-only' }
  }
  $verification | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $verificationPath -Encoding UTF8
  Write-Host ("Verification record: {0}" -f $verificationPath)

  Write-Host ''
  Write-Host 'Next steps (manual):' -ForegroundColor Cyan
  Write-Host '  1. Compare the SHA-256 with a hash obtained from Microsoft or another trusted Microsoft channel; do not trust third-party mirrors.'
  Write-Host '  2. Close memory-heavy applications so preflight reports at least 2.5 GB free RAM.'
  Write-Host '  3. Run: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1 -IsoPath <iso-path> -HashMedia'
  Write-Host ("     ISO path: {0}" -f $Destination)
  Write-Host '  4. In an elevated PowerShell, run provision-windows-lab.ps1 with -Confirm to create the VM.'
  Write-Host '  5. Install Windows Server 2022 Evaluation with Desktop Experience manually; activation/licensing is never bypassed.'
  exit 0
} catch {
  Write-Error ("download-evaluation-media.ps1 failed: {0}" -f $_.Exception.Message)
  exit 1
}
