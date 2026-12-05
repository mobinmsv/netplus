#requires -Version 5.1
<#
.SYNOPSIS
Apply a Windows Server evaluation image offline to the blank NP-LAB-BASE VHDX.

.DESCRIPTION
Requires an elevated administrator token because Hyper-V VHD mounting and
DISM image application are blocked in a UAC-filtered token (Mount-VHD returns
0x80070522 and DISM returns error 740). It never elevates itself and never
bypasses UAC.

Work performed, all confined to one existing NP-LAB- VM/VHDX:
  1. Validate the VM is Off, has no clean-os checkpoint and one lab VHDX.
  2. Use either the official ISO (mounted read-only) or a pre-extracted
     install.wim supplied with -WimPath. The WIM mode avoids Mount-DiskImage
     entirely and requires a recorded SHA-256 metadata file beside the WIM.
  3. Select the Desktop Experience image index (or a caller-supplied index).
  4. Mount the VHDX, create GPT EFI/MSR/Windows partitions only if RAW, format
     them, apply the WIM with DISM and write UEFI boot files with bcdboot.
  5. Place unattend.xml (password substituted from a gitignored file), the
     first-logon RDS setup scripts and optional lab-users.json inside the image.
  6. Set the hard disk first. In ISO mode also eject the installation ISO so a
     later boot continues the applied OS instead of restarting Windows Setup.

It does not start the VM, activate Windows, enter a product key, install or
claim RDS CALs, reset the RDS grace period or patch termsrv.dll.

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\prepare-image.ps1 -Confirm -VerifyHash

.EXAMPLE
# Fallback when Mount-DiskImage fails: use a pre-extracted install.wim and its
# recorded <WimPath>.sha256.json metadata. No ISO mount is attempted.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\prepare-image.ps1 `
  -Confirm -WimPath D:\NetPlusLab\media\wim\sources\install.wim
#>
[CmdletBinding()]
param(
  [switch]$Confirm,
  [string]$LabRoot = 'D:\NetPlusLab',
  [string]$VmName = 'NP-LAB-BASE',
  [string]$VmPrefix = 'NP-LAB-',
  [string]$IsoPath = 'D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso',
  [string]$WimPath = '',
  [string]$ExpectedSha256 = '',
  [int]$ImageIndex = 0,
  [string]$AdminPasswordFile = '',
  [string]$ComputerName = 'NP-LAB-RDS',
  [string]$TimeZone = 'UTC',
  [string]$UnattendTemplate = '',
  [string]$FirstLogonScript = '',
  [string]$Stage2Script = '',
  [switch]$VerifyHash,
  [switch]$Force,
  [switch]$AllowNonDesktopImage
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptDir '_common.ps1')

if (-not $Confirm) {
  Write-Host 'REFUSED: prepare-image.ps1 mounts a VHDX, partitions/formats it and applies a WIM.' -ForegroundColor Red
  Write-Host 'Re-run with -Confirm. No changes were made.'
  exit 2
}
if (-not (Test-IsElevated)) {
  Write-Host 'REFUSED: offline image preparation requires an elevated administrator token.' -ForegroundColor Red
  Write-Host 'This filtered token cannot mount the VHDX (Mount-VHD: 0x80070522) or run DISM (error 740).'
  Write-Host 'Open an elevated PowerShell (UAC approved by the human operator) and re-run the same command.'
  Write-Host 'No UAC bypass, scheduled-task trick or silent elevation is used. No changes were made.'
  exit 2
}

$isoMounted = $false
$vhdMounted = $false
try {
  Assert-LabPathSafe -Path $LabRoot
  if ([string]::IsNullOrWhiteSpace($VmName) -or -not $VmName.StartsWith($VmPrefix, [StringComparison]::OrdinalIgnoreCase) -or $VmName -eq $VmPrefix) {
    throw "VM name '$VmName' is outside the lab prefix '$VmPrefix'."
  }
  if ($ComputerName -notmatch '^[A-Za-z0-9-]{1,15}$') {
    throw "ComputerName '$ComputerName' is not a valid NetBIOS name (1-15 alphanumeric/hyphen characters)."
  }

  $vm = Get-LabVM -Name $VmName
  if (-not $vm) { throw "Lab VM '$VmName' was not found. Run provision.ps1 -Confirm first; this worker only services an existing VM." }
  if ($vm.State -ne 'Off') { throw "VM '$VmName' is '$($vm.State)'. Shut it down cleanly before offline servicing." }
  $cleanOs = Get-VMSnapshot -VMName $VmName -Name 'clean-os' -ErrorAction SilentlyContinue
  if ($cleanOs) {
    throw "VM '$VmName' already has a clean-os checkpoint. Refusing to modify a snapshotted lab baseline; use a fresh VM/VHDX for a new image."
  }
  $disks = @(Get-LabVMHardDiskPaths -Name $VmName)
  if ($disks.Count -ne 1) { throw "VM '$VmName' must have exactly one hard disk; found $($disks.Count)." }
  $vhdPath = $disks[0]
  if (-not (Test-LabPathUnderRoot -Path $vhdPath -Root $LabRoot)) { throw "VHDX '$vhdPath' is outside LabRoot '$LabRoot'." }
  if (-not (Test-Path -LiteralPath $vhdPath -PathType Leaf)) { throw "VHDX '$vhdPath' does not exist." }
  $vhd = Get-VHD -Path $vhdPath -ErrorAction Stop
  if ($vhd.VhdFormat -ne 'VHDX' -or $vhd.VhdType -ne 'Dynamic') { throw "Expected a dynamic VHDX; found $($vhd.VhdFormat)/$($vhd.VhdType)." }
  if ($vhd.Size -lt 32GB) { throw "VHDX is smaller than the 32 GB Windows Server minimum." }

  $useWim = -not [string]::IsNullOrWhiteSpace($WimPath)
  $isoItem = $null
  $isoPathForState = ''
  $isoBytes = 0
  $isoSha256 = ''
  $wimBytes = 0
  $wimSha256 = ''
  $wimHashRecordPath = ''
  $wimHashVerified = $false
  $sourceIso = ''
  $sourceIsoSha256 = ''
  $sourceKind = ''

  function Get-LabJsonField {
    param($Object, [string[]]$Names)
    foreach ($name in $Names) {
      $property = $Object.PSObject.Properties[$name]
      if ($property -and $null -ne $property.Value -and [string]$property.Value -ne '') { return $property.Value }
    }
    return $null
  }

  function Get-LabWimHashRecord {
    param([Parameter(Mandatory = $true)][string]$Path)
    foreach ($candidate in @(($Path + '.sha256.json'), ($Path + '.metadata.json'), ($Path + '.verification.json'), ($Path + '.sha256'))) {
      if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
      $raw = Get-Content -LiteralPath $candidate -Raw -ErrorAction Stop
      $hash = ''
      $bytes = 0
      $sourceIso = ''
      $sourceIsoSha256 = ''
      if ($candidate -match '\.json$') {
        $obj = $raw | ConvertFrom-Json
        $hash = [string](Get-LabJsonField -Object $obj -Names @('sha256', 'Sha256', 'SHA256', 'hash', 'Hash'))
        $bytesValue = Get-LabJsonField -Object $obj -Names @('bytes', 'Bytes', 'size', 'Size')
        if ($bytesValue) { $bytes = [int64]$bytesValue }
        $sourceIso = [string](Get-LabJsonField -Object $obj -Names @('sourceIso', 'sourceIsoPath', 'isoPath'))
        $sourceIsoSha256 = [string](Get-LabJsonField -Object $obj -Names @('sourceIsoSha256', 'isoSha256', 'sourceIsoHash'))
      } else {
        $match = [regex]::Match($raw, '(?i)\b[0-9a-f]{64}\b')
        if ($match.Success) { $hash = $match.Value }
      }
      if ($hash -match '^[0-9a-fA-F]{64}$') {
        return [pscustomobject]@{
          Hash = $hash.ToUpperInvariant()
          Bytes = $bytes
          SourceIso = $sourceIso
          SourceIsoSha256 = $sourceIsoSha256
          RecordPath = $candidate
        }
      }
    }
    return $null
  }

  if ($useWim) {
    if (-not (Test-Path -LiteralPath $WimPath -PathType Leaf)) { throw "WIM '$WimPath' was not found." }
    $wimItem = Get-Item -LiteralPath $WimPath
    if ($wimItem.Extension -ine '.wim') { throw "WIM '$WimPath' is not a .wim file." }
    if ($wimItem.Length -le 1GB) { throw "WIM '$WimPath' is not larger than 1 GB." }
    $wimPath = $wimItem.FullName
    $wimBytes = $wimItem.Length
    $wimRecord = Get-LabWimHashRecord -Path $wimPath
    if (-not $wimRecord) {
      throw ("No SHA-256 metadata file found for '{0}'. Expected '{0}.sha256.json' (or .metadata.json/.verification.json/.sha256) containing a 64-hex sha256. Record it after extraction; refusing to apply an unverified WIM." -f $wimPath)
    }
    if ($wimRecord.Bytes -gt 0 -and [int64]$wimRecord.Bytes -ne $wimBytes) {
      throw "WIM size $wimBytes does not match the metadata record $($wimRecord.Bytes)."
    }
    $wimSha256 = $wimRecord.Hash
    $wimHashRecordPath = $wimRecord.RecordPath
    $sourceIso = [string]$wimRecord.SourceIso
    $sourceIsoSha256 = [string]$wimRecord.SourceIsoSha256
    if ($ExpectedSha256) {
      Write-Warning 'WIM mode: -ExpectedSha256 is ignored; the recorded WIM metadata file is authoritative. Use -VerifyHash to recompute.'
    }
    if ($VerifyHash) {
      Write-Host 'Computing WIM SHA-256 (this can take several minutes on this HDD)...'
      $actualHash = Get-LabFileSha256 -Path $wimPath
      if (-not $actualHash) { throw 'Could not compute the WIM SHA-256.' }
      if ($actualHash.ToUpperInvariant() -ne $wimSha256) { throw "WIM SHA-256 mismatch. Expected $wimSha256; actual $actualHash." }
      $wimHashVerified = $true
      Write-Host "WIM SHA-256 verified: $wimSha256" -ForegroundColor Green
    } else {
      Write-Host "Using recorded WIM SHA-256 $wimSha256 from $wimHashRecordPath (pass -VerifyHash to recompute)."
    }
    $sourceKind = 'wim-extracted-from-verified-iso'
  } else {
    if ([string]::IsNullOrWhiteSpace($IsoPath)) {
      throw 'Supply -IsoPath with an existing verified ISO or -WimPath with a recorded SHA-256 metadata file.'
    }
    if (-not (Test-Path -LiteralPath $IsoPath -PathType Leaf)) { throw "ISO '$IsoPath' was not found." }
    $isoItem = Get-Item -LiteralPath $IsoPath
    if ($isoItem.Extension -ne '.iso') { throw "Media '$IsoPath' is not an ISO." }
    $verificationPath = $isoItem.FullName + '.verification.json'
    $verification = $null
    if (Test-Path -LiteralPath $verificationPath) {
      $verification = Get-Content -LiteralPath $verificationPath -Raw | ConvertFrom-Json
      if ($verification.bytes -and [int64]$verification.bytes -ne $isoItem.Length) {
        throw "ISO size $($isoItem.Length) does not match the verification record $($verification.bytes)."
      }
    }
    $recordedHash = ''
    if ($verification -and $verification.sha256) { $recordedHash = [string]$verification.sha256 }
    if ($ExpectedSha256 -and $recordedHash -and ($ExpectedSha256.ToUpperInvariant() -ne $recordedHash.ToUpperInvariant())) {
      throw "Supplied -ExpectedSha256 does not match the ISO verification record ($recordedHash)."
    }
    $expected = if ($ExpectedSha256) { $ExpectedSha256 } elseif ($recordedHash) { $recordedHash } else { '' }
    if ($VerifyHash) {
      Write-Host 'Computing ISO SHA-256 (this can take several minutes on this HDD)...'
      $actualHash = Get-LabFileSha256 -Path $isoItem.FullName
      if (-not $actualHash) { throw 'Could not compute the ISO SHA-256.' }
      if (-not $expected) { throw 'No expected SHA-256 supplied or recorded; cannot verify the ISO hash.' }
      if ($actualHash.ToUpperInvariant() -ne $expected.ToUpperInvariant()) { throw "ISO SHA-256 mismatch. Expected $expected; actual $actualHash." }
      $recordedHash = $actualHash
      Write-Host "ISO SHA-256 verified: $actualHash" -ForegroundColor Green
    } elseif ($recordedHash) {
      Write-Host "Using recorded ISO SHA-256 $recordedHash (pass -VerifyHash to recompute)."
    } else {
      throw 'No ISO SHA-256 expected value or verification record exists. Supply -ExpectedSha256 and -VerifyHash; refusing to apply unverified media.'
    }
    $isoPathForState = $isoItem.FullName
    $isoBytes = $isoItem.Length
    $isoSha256 = $recordedHash
    $sourceKind = 'iso-mounted'
  }

  # --- Admin password (gitignored; never printed or stored in the repo) ---
  if (-not $AdminPasswordFile) {
    $repoRoot = [IO.Path]::GetFullPath((Join-Path $scriptDir '..\..'))
    $AdminPasswordFile = Join-Path $repoRoot '.data\windows-lab\admin-password.txt'
  }
  if (-not (Test-Path -LiteralPath $AdminPasswordFile -PathType Leaf)) {
    throw "Admin password file '$AdminPasswordFile' is missing. Create it locally (gitignored) with a 12+ character lab-only password; never commit it."
  }
  $password = (Get-Content -LiteralPath $AdminPasswordFile -Raw).TrimEnd("`r", "`n")
  if ([string]::IsNullOrWhiteSpace($password) -or $password.Length -lt 12) {
    $password = $null
    throw 'The admin password file must contain at least 12 characters.'
  }
  if ($password -match '[\r\n]') {
    $password = $null
    throw 'The admin password must be a single line; embedded newlines are not supported.'
  }

  if (-not $UnattendTemplate) { $UnattendTemplate = Join-Path $scriptDir 'image\unattend.xml.template' }
  if (-not $FirstLogonScript) { $FirstLogonScript = Join-Path $scriptDir 'image\first-logon.ps1' }
  if (-not $Stage2Script) { $Stage2Script = Join-Path $scriptDir 'image\first-logon-stage2.ps1' }
  foreach ($required in @($UnattendTemplate, $FirstLogonScript, $Stage2Script)) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw "Required image artifact '$required' was not found." }
  }

  # --- Choose the Desktop Experience image --------------------------------
  if ($useWim) {
    Write-Host "Using pre-extracted WIM $wimPath; no ISO mount, ISO verification or ISO eject is attempted."
    $wimBytes = (Get-Item -LiteralPath $wimPath).Length
  } else {
    $vds = Get-Service -Name vds -ErrorAction SilentlyContinue
    if ($vds -and $vds.Status -ne 'Running') {
      Write-Warning ("Virtual Disk Service (vds) is {0}. If ISO mounting hangs, an approved elevated operator can run 'Start-Service vds'; this script does not start host services." -f $vds.Status)
    }
    Mount-DiskImage -ImagePath $isoItem.FullName -ErrorAction Stop | Out-Null
    $isoMounted = $true
    Start-Sleep -Seconds 2
    $isoVolume = Get-DiskImage -ImagePath $isoItem.FullName | Get-Volume
    if (-not $isoVolume -or -not $isoVolume.DriveLetter) { throw 'Mounted ISO has no drive letter.' }
    $isoDrive = ([string]$isoVolume.DriveLetter) + ':'
    $wimPath = Join-Path $isoDrive 'sources\install.wim'
    if (-not (Test-Path -LiteralPath $wimPath -PathType Leaf)) { throw "install.wim not found at $wimPath." }
    $wimBytes = (Get-Item -LiteralPath $wimPath).Length
  }
  $images = @(Get-WindowsImage -ImagePath $wimPath -ErrorAction Stop)
  if ($images.Count -eq 0) { throw 'install.wim contains no images.' }

  $selected = $null
  if ($ImageIndex -gt 0) {
    $selected = $images | Where-Object { $_.ImageIndex -eq $ImageIndex } | Select-Object -First 1
    if (-not $selected) { throw "ImageIndex $ImageIndex does not exist in install.wim." }
    if (-not $AllowNonDesktopImage -and $selected.ImageName -notmatch '(?i)Desktop Experience') {
      throw "ImageIndex $ImageIndex is '$($selected.ImageName)', not a Desktop Experience image."
    }
  } else {
    $desktop = @($images | Where-Object { $_.ImageName -match '(?i)Desktop Experience' -and $_.ImageName -notmatch '(?i)Core' })
    if ($desktop.Count -eq 0) { throw 'No Desktop Experience image was found in install.wim.' }
    $selected = @($desktop | Where-Object { $_.ImageName -match '(?i)Standard' } | Select-Object -First 1)
    if (-not $selected) { $selected = $desktop | Select-Object -First 1 }
  }
  Write-Host ("Selected image index {0}: {1}" -f $selected.ImageIndex, $selected.ImageName) -ForegroundColor Green
  $imageIndex = [int]$selected.ImageIndex
  $imageName = [string]$selected.ImageName

  # --- Mount the lab VHDX (never a non-lab disk) --------------------------
  Write-Host "Mounting $vhdPath..."
  $mounted = Mount-VHD -Path $vhdPath -Passthru -ErrorAction Stop
  $vhdMounted = $true
  $disk = Get-Disk -Number $mounted.DiskNumber -ErrorAction Stop
  $location = [string]$disk.Location
  if ($location -and $location -notmatch [regex]::Escape($vhdPath)) {
    throw "Mounted disk location '$location' does not match the lab VHDX '$vhdPath'. Refusing to touch it."
  }
  if ($disk.Size -ne $vhd.Size) { throw "Mounted disk size $($disk.Size) does not match VHDX size $($vhd.Size)." }
  Write-Host ("Mounted disk {0}: style={1} size={2} GB" -f $disk.Number, $disk.PartitionStyle, [math]::Round($disk.Size/1GB,2))

  $efiType = '{c12a7328-f81f-11d2-ba4b-00a0c93ec93b}'
  $msrType = '{e3c9e316-0b5c-4db8-817d-f92df00215ae}'
  $basicType = '{ebd0a0a2-b9e5-4433-87c0-68b6b72699c7}'
  function Set-LabPartitionDriveLetter {
    param($Partition)
    if ($Partition.DriveLetter) { return [string]$Partition.DriveLetter }
    $letter = Get-LabFreeDriveLetter
    if (-not $letter) { throw 'No free drive letter is available to service the VHDX.' }
    Set-Partition -DiskNumber $Partition.DiskNumber -PartitionNumber $Partition.PartitionNumber -NewDriveLetter $letter -ErrorAction Stop
    return [string]$letter
  }

  if ($disk.PartitionStyle -eq 'RAW') {
    Initialize-Disk -Number $disk.Number -PartitionStyle GPT -Confirm:$false | Out-Null
    $efiPart = New-Partition -DiskNumber $disk.Number -Size 100MB -GptType $efiType -ErrorAction Stop
    $msrPart = New-Partition -DiskNumber $disk.Number -Size 16MB -GptType $msrType -ErrorAction Stop
    $winPart = New-Partition -DiskNumber $disk.Number -UseMaximumSize -GptType $basicType -ErrorAction Stop
    Format-Volume -Partition $efiPart -FileSystem FAT32 -NewFileSystemLabel 'System' -Confirm:$false -Force -ErrorAction Stop | Out-Null
    Format-Volume -Partition $winPart -FileSystem NTFS -NewFileSystemLabel 'Windows' -Confirm:$false -Force -ErrorAction Stop | Out-Null
    $efiLetter = Set-LabPartitionDriveLetter -Partition $efiPart
    $winLetter = Set-LabPartitionDriveLetter -Partition $winPart
  } elseif ($disk.PartitionStyle -eq 'GPT') {
    $efiPart = Get-Partition -DiskNumber $disk.Number -ErrorAction Stop | Where-Object { $_.GptType -eq $efiType } | Select-Object -First 1
    $winPart = Get-Partition -DiskNumber $disk.Number -ErrorAction Stop | Where-Object { $_.GptType -eq $basicType } | Sort-Object Size -Descending | Select-Object -First 1
    if (-not $efiPart -or -not $winPart) { throw 'GPT disk does not contain the expected EFI and Windows basic-data partitions.' }
    $efiLetter = Set-LabPartitionDriveLetter -Partition $efiPart
    $winLetter = Set-LabPartitionDriveLetter -Partition $winPart
    Start-Sleep -Seconds 1
    $efiVolume = Get-Volume -DriveLetter $efiLetter -ErrorAction Stop
    if ($efiVolume.FileSystem -ne 'FAT32') { throw "EFI partition is '$($efiVolume.FileSystem)', expected FAT32." }
    $winVolume = Get-Volume -DriveLetter $winLetter -ErrorAction Stop
    if (-not $winVolume.FileSystem) {
      Format-Volume -DriveLetter $winLetter -FileSystem NTFS -NewFileSystemLabel 'Windows' -Confirm:$false -Force -ErrorAction Stop | Out-Null
    } elseif ($winVolume.FileSystem -ne 'NTFS') {
      throw "Windows partition is '$($winVolume.FileSystem)', expected NTFS."
    }
  } else {
    throw "Disk partition style is '$($disk.PartitionStyle)'; Gen2 lab VHDX must be GPT."
  }
  $winDrive = $winLetter + ':'
  $efiDrive = $efiLetter + ':'
  Start-Sleep -Seconds 1
  Write-Host ("Partitions ready: EFI={0} Windows={1}" -f $efiDrive, $winDrive)

  # --- Apply only to a blank Windows partition, or report idempotently -----
  $systemHive = Join-Path $winDrive 'Windows\System32\config\SYSTEM'
  $imageMarker = Join-Path $winDrive 'NetPlusLab\image-info.json'
  $skipApply = $false
  if (Test-Path -LiteralPath $systemHive) {
    if (Test-Path -LiteralPath $imageMarker) {
      $existingInfo = Get-Content -LiteralPath $imageMarker -Raw | ConvertFrom-Json
      $existingSource = if ($existingInfo.source) { [string]$existingInfo.source } elseif ($existingInfo.isoPath) { 'iso-mounted' } else { '' }
      $sameSource = $false
      if ($existingSource -eq $sourceKind) {
        if ($useWim) {
          $sameSource = (([string]$existingInfo.wimSha256).ToUpperInvariant() -eq $wimSha256) -and ([int64]$existingInfo.wimBytes -eq $wimBytes)
        } else {
          $sameSource = (([string]$existingInfo.isoSha256).ToUpperInvariant() -eq $isoSha256.ToUpperInvariant()) -and ([int64]$existingInfo.isoBytes -eq $isoBytes)
        }
      }
      if ($existingInfo.imageIndex -and [int]$existingInfo.imageIndex -eq $imageIndex -and $sameSource) {
        Write-Host ('Image already prepared (index {0}, source {1}). No WIM re-apply.' -f $imageIndex, $sourceKind) -ForegroundColor Green
        $skipApply = $true
      } else {
        throw 'An existing prepared image marker does not match this source/index. Refusing to overwrite it without an explicit reset.'
      }
    } else {
      throw 'A Windows installation already exists on the lab VHDX without a NetPlus image marker. Refusing to overwrite a manually installed OS.'
    }
  }

  $logDir = Join-Path $LabRoot 'logs'
  New-Item -ItemType Directory -Force -Path $logDir | Out-Null
  $timestamp = Get-Date -Format 'yyyyMMddTHHmmss'
  if (-not $skipApply) {
    if ((Test-Path -LiteralPath $winDrive) -and (Get-ChildItem -LiteralPath $winDrive -Force -ErrorAction SilentlyContinue | Select-Object -First 1)) {
      if (-not $Force) { throw "Windows partition $winDrive is not empty but has no SYSTEM hive. Re-run with -Force only to re-format this lab VHDX." }
      Format-Volume -DriveLetter $winLetter -FileSystem NTFS -NewFileSystemLabel 'Windows' -Confirm:$false -Force -ErrorAction Stop | Out-Null
    }
    $applyLog = Join-Path $logDir ("dism-apply-{0}.log" -f $timestamp)
    Write-Host ("Applying WIM index {0} to {1} (log: {2})..." -f $imageIndex, $winDrive, $applyLog)
    & dism.exe /English /Apply-Image "/ImageFile:$wimPath" "/Index:$imageIndex" "/ApplyDir:$winDrive\" "/LogPath:$applyLog" /LogLevel:2
    if ($LASTEXITCODE -ne 0) { throw "DISM apply failed with exit code $LASTEXITCODE. See $applyLog." }
    if (-not (Test-Path -LiteralPath $systemHive)) { throw 'DISM reported success but the applied image has no SYSTEM hive.' }

    Write-Host 'Writing UEFI boot files with bcdboot...'
    $bcdLog = Join-Path $logDir ("bcdboot-{0}.log" -f $timestamp)
    & bcdboot.exe (Join-Path $winDrive 'Windows') /s $efiDrive /f UEFI /v 2>&1 | Tee-Object -FilePath $bcdLog
    if ($LASTEXITCODE -ne 0) { throw "bcdboot failed with exit code $LASTEXITCODE. See $bcdLog." }
    $bootMgr = Join-Path $efiDrive 'EFI\Microsoft\Boot\bootmgfw.efi'
    if (-not (Test-Path -LiteralPath $bootMgr)) { throw "bcdboot did not create $bootMgr." }
  }

  # --- Unattend + first-logon scripts inside the image --------------------
  $escapedPassword = [System.Security.SecurityElement]::Escape($password)
  $unattendText = Get-Content -LiteralPath $UnattendTemplate -Raw
  $unattendText = $unattendText.Replace('__ADMIN_PASSWORD__', $escapedPassword).Replace('__COMPUTER_NAME__', $ComputerName).Replace('__TIME_ZONE__', $TimeZone)
  try { [xml]$null = $unattendText } catch { throw "Generated unattend.xml is not valid XML: $($_.Exception.Message)" }
  $pantherDir = Join-Path $winDrive 'Windows\Panther'
  New-Item -ItemType Directory -Force -Path $pantherDir | Out-Null
  $unattendPath = Join-Path $pantherDir 'unattend.xml'
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [IO.File]::WriteAllText($unattendPath, $unattendText, $utf8NoBom)
  $unattendHash = (Get-FileHash -LiteralPath $unattendPath -Algorithm SHA256).Hash

  $imageLabDir = Join-Path $winDrive 'NetPlusLab'
  New-Item -ItemType Directory -Force -Path $imageLabDir | Out-Null
  Copy-Item -LiteralPath $FirstLogonScript -Destination (Join-Path $imageLabDir 'first-logon.ps1') -Force
  Copy-Item -LiteralPath $Stage2Script -Destination (Join-Path $imageLabDir 'first-logon-stage2.ps1') -Force
  $labUsersSource = Join-Path ([IO.Path]::GetFullPath((Join-Path $scriptDir '..\..'))) '.data\windows-lab\lab-users.json'
  $labUsersCopied = $false
  if (Test-Path -LiteralPath $labUsersSource -PathType Leaf) {
    Copy-Item -LiteralPath $labUsersSource -Destination (Join-Path $imageLabDir 'lab-users.json') -Force
    $labUsersCopied = $true
  }
  $firstLogonHash = (Get-FileHash -LiteralPath (Join-Path $imageLabDir 'first-logon.ps1') -Algorithm SHA256).Hash
  $stage2Hash = (Get-FileHash -LiteralPath (Join-Path $imageLabDir 'first-logon-stage2.ps1') -Algorithm SHA256).Hash

  $imageInfo = [ordered]@{
    preparedAt       = (Get-Date).ToString('o')
    host             = $env:COMPUTERNAME
    vmName           = $VmName
    source           = $sourceKind
    imageIndex       = $imageIndex
    imageName        = $imageName
    computerName     = $ComputerName
    unattendSha256   = $unattendHash
    firstLogonSha256 = $firstLogonHash
    stage2Sha256     = $stage2Hash
    labUsersCopied   = $labUsersCopied
    licensingNote    = 'Evaluation media only. No activation, product key, CAL installation, grace reset or termsrv patch.'
    wimPath          = if ($useWim) { $wimPath } else { 'sources\install.wim (inside ISO)' }
    wimBytes         = $wimBytes
    wimSha256        = $wimSha256
    wimHashRecord    = $wimHashRecordPath
    wimHashVerified  = $wimHashVerified
    isoMounted       = $false
    isoVerified      = $false
  }
  if ($useWim) {
    $imageInfo.sourceIso = $sourceIso
    $imageInfo.sourceIsoSha256 = $sourceIsoSha256
  } else {
    $imageInfo.isoPath = $isoPathForState
    $imageInfo.isoBytes = $isoBytes
    $imageInfo.isoSha256 = $isoSha256
    $imageInfo.isoMounted = $true
    $imageInfo.isoVerified = $true
  }
  $imageInfo | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $imageLabDir 'image-info.json') -Encoding UTF8

  # --- Eject install media and boot the disk, not Setup again --------------
  $hardDisk = Get-VMHardDiskDrive -VMName $VmName -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($hardDisk) {
    Set-VMFirmware -VMName $VmName -FirstBootDevice $hardDisk -ErrorAction Stop | Out-Null
  }
  if (-not $useWim) {
    $dvd = Get-VMDvdDrive -VMName $VmName -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($dvd -and $dvd.Path) {
      try {
        Set-VMDvdDrive -VMName $VmName -ControllerNumber $dvd.ControllerNumber -ControllerLocation $dvd.ControllerLocation -Path $null -ErrorAction Stop | Out-Null
        Write-Host 'Ejected the installation ISO and set the hard disk first in boot order.'
      } catch {
        Write-Warning ("Could not eject the ISO automatically: {0}. The hard disk is first; verify boot order before starting." -f $_.Exception.Message)
      }
    }
  } else {
    Write-Host 'WIM mode: no ISO mount or eject was attempted; the hard disk is first in boot order.'
  }

  $password = $null
  $escapedPassword = $null

  $vhdAfter = Get-Item -LiteralPath $vhdPath
  $marker = [ordered]@{
    preparedAt      = (Get-Date).ToString('o')
    vmName          = $VmName
    vhdPath         = $vhdPath
    vhdFileBytes    = $vhdAfter.Length
    source          = $sourceKind
    imageIndex      = $imageIndex
    imageName       = $imageName
    wimPath         = if ($useWim) { $wimPath } else { 'sources\install.wim (inside ISO)' }
    wimBytes        = $wimBytes
    wimSha256       = $wimSha256
    wimHashRecord   = $wimHashRecordPath
    wimHashVerified = $wimHashVerified
    unattendSha256  = $unattendHash
    firstLogonSha256= $firstLogonHash
    stage2Sha256    = $stage2Hash
    isoMounted      = $false
    isoVerified     = $false
    started         = $false
    note            = 'Offline image prepared. Start the VM only after free host RAM is at least 2.5 GB; first logon installs RDS and reboots.'
  }
  if ($useWim) {
    $marker.sourceIso = $sourceIso
    $marker.sourceIsoSha256 = $sourceIsoSha256
  } else {
    $marker.isoPath = $isoPathForState
    $marker.isoBytes = $isoBytes
    $marker.isoSha256 = $isoSha256
    $marker.isoMounted = $true
    $marker.isoVerified = $true
  }
  $marker | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $logDir 'image-prepared.json') -Encoding UTF8

  Write-Host ''
  Write-Host ("IMAGE PREPARED: {0}" -f $VmName) -ForegroundColor Green
  Write-Host ("VHDX allocated: {0:N0} bytes" -f $vhdAfter.Length)
  Write-Host ("Image: index {0} {1}" -f $imageIndex, $imageName)
  Write-Host ("Source: {0}" -f $sourceKind)
  if ($useWim) {
    Write-Host ("WIM SHA-256: {0} (verified={1})" -f $wimSha256, $wimHashVerified)
  }
  Write-Host ("Unattend SHA-256: {0}" -f $unattendHash)
  if ($useWim) {
    Write-Host 'The VM was NOT started. WIM mode: no ISO was mounted, verified or ejected.'
  } else {
    Write-Host 'The VM was NOT started and the ISO was ejected after apply.'
  }
  Write-Host ''
  Write-Host 'Next steps (manual, licensing terms apply):'
  Write-Host '  1. Confirm at least 2.5 GB free RAM; do not start while another agent is building/testing.'
  Write-Host ('  2. Start-VM -Name {0}' -f $VmName)
  Write-Host '  3. First logon runs C:\NetPlusLab\first-logon.ps1: WinRM + RDS-RD-Server, then one reboot.'
  Write-Host '  4. After the reboot confirm C:\NetPlusLab\READY.txt and lab-state.json (VMConnect or PowerShell Direct).'
  Write-Host '  5. Shut down cleanly, then: Checkpoint-VM -Name NP-LAB-BASE -SnapshotName clean-os'
  Write-Host '  6. Activate the evaluation only through the normal Windows UI within 10 days; no bypass.'
  exit 0
} catch {
  Write-Error ("prepare-image.ps1 failed: {0}" -f $_.Exception.Message)
  exit 1
} finally {
  if ($vhdMounted) {
    try { Dismount-VHD -Path $vhdPath -ErrorAction Stop | Out-Null } catch { Write-Warning ("VHDX dismount failed: {0}" -f $_.Exception.Message) }
  }
  if ($isoMounted) {
    try { Dismount-DiskImage -ImagePath $isoItem.FullName -ErrorAction Stop | Out-Null } catch { Write-Warning ("ISO dismount failed: {0}" -f $_.Exception.Message) }
  }
}
