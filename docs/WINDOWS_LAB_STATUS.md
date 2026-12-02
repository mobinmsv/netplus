# Windows lab status — verified capability and blockers

Captured: **2026-12-03 00:56 +03:30 (Asia/Tehran)** — media download, one-shot VM provisioning, and post-provisioning verification.
Scope: this workstation (`MOBIN`). This pass downloaded the official Windows Server 2022 evaluation ISO, verified its size/SHA-256, created **one** base Hyper-V VM (`NP-LAB-BASE`) under the existing UAC-filtered Hyper-V Administrators token, and did **not** start it. It did not change host firewall/UAC/AppLocker/services/Windows features, did not bypass licensing, and did not reboot.
Related: `.project-state/BLOCKERS.md` (B-01), `docs/ENVIRONMENT.md`, `research/reports/TSPLUS_WORKFLOWS.md`, `docs/LICENSING_REQUIREMENTS.md`.

## 0. Current verdict (2026-12-03 00:56)

**The media blocker is resolved and a base VM now exists — but this is not a ready lab.**

- The official Windows Server 2022 Evaluation ISO is present at `D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso`, exactly **5,044,094,976 bytes**, SHA-256 **`3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325`**, with a verification record beside it.
- `NP-LAB-BASE` exists: generation 2, **Off**, 2 vCPU, 3 GB startup / 2 GB min / 3 GB max dynamic memory, 50 GB dynamic VHDX (4 MB currently allocated), ISO attached as DVD, Default Switch, Secure Boot On, DVD first in boot order. No checkpoint exists.
- **Windows is not installed.** The VM has never booted. There is no `clean-os` checkpoint. The lab is **not** ready for TSplus/NetPlus tests.
- The VM was **not started** because free RAM was **2.39 GB** at creation, below the 2.5 GB safe floor. Free RAM later fluctuated (3.12 GB briefly, 2.06 GB at the final check); the VM remains Off. Do not start it until memory is freed and the floor is confirmed.
- `New-VM` worked under the UAC-filtered **Hyper-V Administrators** token (no elevation prompt, no UAC bypass). Host-level feature/firewall changes remain blocked by the filtered token (`DISM` error 740).

**Overall status:** `B-01 = BLOCKED` until Windows is installed, the VM boots, and `clean-os` exists. Media (B-01a) is resolved; RAM (B-01c1), marginal disk headroom (B-01c2), network reachability (B-01d) and licensing authorization (B-01f) remain.

### 0.1 Current verified facts

| Item | Verified value |
|---|---|
| Captured at | `2026-12-03T00:56 +03:30` |
| Computer / OS | `MOBIN`; Microsoft Windows 11 Pro `10.0.22000` build `22000`, 64-bit |
| CPU | Intel Core i5-3360M, 2 cores / 4 logical processors |
| RAM | 7.93 GB total; free observed **1.41–2.44 GB** this pass; **2.39 GB** at the post-provisioning preflight; below the 2.5 GB floor |
| C: | 18.26 GiB free (SSD) |
| D: | **57.95 GiB free** after ISO + VM files (HDD); 58 GiB provisioning floor is narrowly missed |
| Hypervisor | `HypervisorPresent=True`; `vmms`, `vmcompute`, `hvhost` Running |
| Hyper-V feature | `Microsoft-Hyper-V-All` Enabled; management PowerShell Enabled |
| Hyper-V access | `Get-VM`/`Get-VMHost`/`New-VM` work through Hyper-V Administrators; **1 lab VM exists** |
| Switches | `Default Switch:Internal` (host `172.28.128.1/20`), `WSL:Internal`; no external switch |
| Current token | `MOBIN\khattesabz`; **Elevated=False**; token Administrators=False; token Hyper-V Administrators=True; account listed in local Administrators=True |
| DISM / feature query | **Error 740** — “Elevated permissions are required to run DISM.” Host feature/firewall changes remain blocked. |
| Windows Sandbox | `Containers-DisposableClientVM=Disabled`; `WindowsSandbox.exe` absent |
| `D:\NetPlusLab` | **Present**: `media`, `vms`, `vhdx`, `snapshots`, `exports`, `logs`, `lab-state.json` |
| API listener | `127.0.0.1:8080` only; no NetPlus inbound firewall rule |
| Lab VMs | **1**: `NP-LAB-BASE` (Off); no reference/isolation/NetPlus VM |
| TPM / Secure Boot | TPM 1.2 PnP present; `Win32_Tpm` and Secure Boot queries access denied |

**Final read-only check (2026-12-03 01:28):** free RAM **2.06 GB**, C: **15.42 GiB**, D: **57.73 GiB**, `NP-LAB-BASE` still **Off**, 0 snapshots. Free RAM briefly showed 3.12 GB and D: 57.95 GiB during the pass; values fluctuate because other builds/processes run on the host. The VM remains Off and the RAM floor is still unmet at the final check.

### 0.2 Media verification (complete)

| Item | Value |
|---|---|
| Product | Windows Server 2022 Evaluation, Desktop Experience, en-us |
| Official page | <https://www.microsoft.com/en-us/evalcenter/download-windows-server-2022> |
| Fwlink | <https://go.microsoft.com/fwlink/p/?LinkID=2195280&clcid=0x409&culture=en-us&country=US> |
| Resolved URL | `https://software-static.download.prss.microsoft.com/sg/download/888969d5-f34g-4e03-ac9d-1f9786c66749/SERVER_EVAL_x64FRE_en-us.iso` |
| Local path | `D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso` |
| Exact size | **5,044,094,976 bytes = 4.70 GiB** |
| SHA-256 | **`3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325`** |
| Verification record | `D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso.verification.json` |
| Download method | `scripts/lab/download-evaluation-media.ps1 -Confirm -HashMedia` (official Microsoft fwlink only) |
| Hash check | Independently re-computed with `Get-FileHash`; matches the script record and the published hash for this exact official filename/size. Microsoft's Evaluation Center page does not display a SHA-256. |
| Licensing | 180-day evaluation; activate over the internet within 10 days. No product key, activation bypass or trial reset. |

### 0.3 VM verification (created, NOT started)

| Item | Verified value |
|---|---|
| VM name | `NP-LAB-BASE` |
| State | **Off** (created, not started) |
| Generation | 2 |
| vCPU | 2 |
| Memory | Startup 3 GB; minimum 2 GB; maximum 3 GB; dynamic memory enabled |
| VM config path | `D:\NetPlusLab\vms\NP-LAB-BASE` |
| VHDX | `D:\NetPlusLab\vhdx\NP-LAB-BASE.vhdx`; 50 GB dynamic maximum; 4,194,304 bytes allocated on disk |
| DVD | ISO attached at SCSI 0/1: `D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso` |
| Boot order | **DVD first**, then hard disk, then network (corrected with `Set-VMFirmware -FirstBootDevice`; verified) |
| Network | `Default Switch`; MAC not yet assigned (`000000000000`) |
| Firmware | Secure Boot **On**, `MicrosoftWindows` template |
| Checkpoints | **None** (`clean-os` not created) |
| Windows installation | **Not installed / never booted** |
| Lab state file | `D:\NetPlusLab\lab-state.json` records the base VM and media path |

### 0.4 Blocker classification after provisioning

| ID | Class | Status | Evidence | Required action |
|---|---|---|---|---|
| **B-01a** | **Media** | **RESOLVED** | ISO present, exact size verified, SHA-256 verified, attached to `NP-LAB-BASE`. | None for media. Keep the ISO and verification record; do not use third-party mirrors. |
| **B-01b** | **Privilege / elevation** | **PARTIALLY RESOLVED** | `New-VM`/VHDX/DVD/network/firmware changes succeeded under the UAC-filtered Hyper-V Administrators token; no UAC prompt or bypass. `DISM`/host feature/firewall changes still fail with **error 740**. | VM creation no longer needs elevation. Host-level feature/firewall changes still require a human-elevated PowerShell. |
| **B-01c1** | **RAM** | **BLOCKED (start/install)** | 7.93 GB total; 2.39 GB free at post-provisioning check; below the 2.5 GB floor. | Close Chrome/OpenCode/WSL/`vmmemWSL` until at least 2.5 GB free (3.5 GB preferred), then start the VM. |
| **B-01c2** | **Storage** | **CONSTRAINED / marginal** | D: 57.95 GiB free after ISO + VM files; 0.05 GiB below the 58 GiB provisioning floor. The existing VM is created; this is a headroom warning for checkpoints/updates/additional VMs. | Free ~1 GiB or explicitly accept the tight margin; monitor D: before checkpoints and do not create multiple clones. |
| **B-01d** | **Network / config** | **BLOCKED** | API listens only on `127.0.0.1:8080`; Default Switch host address `172.28.128.1/20`; no NetPlus inbound rule. | Approved operator binds the API to `172.28.128.1`/`0.0.0.0` and adds a rule restricted to `172.28.128.0/20`; or runs the control plane inside the guest. |
| **B-01e** | **Windows Sandbox** | **NOT VIABLE** | Feature Disabled; executable absent; disposable/single-instance. | Do not enable/use as a TSplus/NetPlus lab. Use the Hyper-V VM. |
| **B-01f** | **Licensing / authorization** | **POLICY GATE** | Server 2022 eval = 180 days, activate within 10 days; TSplus trial = 15 days / max 5 users; multi-user needs RDS CALs or per-user VMs. | Owner explicitly accepts evaluation/trial terms. No activation, trial-reset, `termsrv.dll`, RDS or session-limit bypass. |
| **B-01g** | **Production workstation risk** | **RISK** | This is the user's HP EliteBook with personal data/apps. | Explicit owner authorization; do not treat the VM as a security boundary for untrusted binaries. |
| **B-01h** | **Windows 11 guest** | **NOT RECOMMENDED** | Host TPM 1.2; Windows 11 needs vTPM 2.0, 64 GB, 4 GB RAM, 2 vCPU, MSA flow; D: is tight. | Use Windows Server 2022 Evaluation (Desktop Experience). |
| **B-01i** | **Invalid 2FA artifact** | **BLOCKED (2FA only)** | `Setup-TSplus-2FA.exe` is a 976-byte HTML error page, not an installer. | Obtain and verify the official 2FA bootstrapper before any 2FA analysis. |

### 0.5 Commands and results in this pass

```powershell
# Official media download (resolved official fwlink; 5,044,094,976 bytes)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\download-evaluation-media.ps1 -Confirm -HashMedia
# -> Downloaded: D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso
# -> Size: 5,044,094,976 bytes (4.70 GiB)
# -> SHA-256: 3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325
# -> Verification record written; exit 0

# Independent hash check
Get-FileHash -LiteralPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso -Algorithm SHA256
# -> 3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325 (matches)

# Preflight before VM creation (media/hash/size pass; RAM was the only blocker)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1 `
  -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso `
  -IsoSha256 3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325
# -> RESULT: BLOCKED - 1 blocker (LAB-RES-002 RAM 1.89 GB); media PASS; exit 2

# One-shot provisioning attempt with the available (non-elevated) Hyper-V Administrators token
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision.ps1 -Confirm `
  -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso `
  -IsoSha256 3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325 `
  -MemoryStartupGB 3 -MemoryMinimumGB 2 -MemoryMaximumGB 3 -Vcpu 2 -DiskGB 50
# -> CREATED: NP-LAB-BASE
# -> VHDX: D:\NetPlusLab\vhdx\NP-LAB-BASE.vhdx (50 GB dynamic)
# -> ISO attached; Default Switch; VM was created but NOT started; exit 0

# Post-creation verification
Get-VM NP-LAB-BASE                 # State=Off; Generation=2; 2 vCPU; 3 GB start / 2-3 GB dynamic
Get-VMDvdDrive NP-LAB-BASE         # ISO attached at SCSI 0/1
Get-VMFirmware NP-LAB-BASE         # Secure Boot On; boot order DVD, HDD, Network
Get-VMSnapshot NP-LAB-BASE         # none
```

Post-creation preflight result: `BLOCKED - 2 blocker(s), 4 warning(s)`:
- `LAB-RES-002`: free RAM 2.39 GB is below the 2.5 GB floor.
- `LAB-RES-004`: D: free 57.95 GiB is 0.05 GiB below the 58 GiB floor (marginal; VM already created).
- Media checks `LAB-MEDIA-003/004/007` all **PASS**.
- Non-elevated token is a **warning** for host-level changes; VM management passed.

### 0.6 Exact next human action

1. **Do not start the VM yet.** Close Chrome, OpenCode, WSL/`vmmemWSL` and other large processes until free RAM is at least 2.5 GB (3.5 GB preferred). It was 2.39 GB at creation and 2.06 GB at the final check, below the floor.
2. **Optionally free ~1 GiB on D:** to clear the marginal 57.73–57.95 GiB storage warning, or explicitly accept the tight margin for checkpoints.
3. **Start the VM** once RAM is safe:
   ```powershell
   Start-VM -Name NP-LAB-BASE
   ```
   The DVD is first in boot order. Connect with Hyper-V Manager/VMConnect.
4. **Install Windows Server 2022 Evaluation with Desktop Experience** manually. Activate over the internet within 10 days; install updates/integration services; set a lab-only administrator password.
5. **Shut down cleanly and take the checkpoint** named `clean-os`:
   ```powershell
   Checkpoint-VM -Name NP-LAB-BASE -SnapshotName clean-os
   ```
   Only after `clean-os` exists should you run `prepare-reference-analysis.ps1 -Confirm` and `prepare-isolation-tests.ps1 -Confirm`.
6. **For NetPlus agent connectivity**, an elevated human must bind the API to `172.28.128.1`/`0.0.0.0` and add a rule restricted to `172.28.128.0/20`, or run the control plane inside the guest. Do not expose port 8080 to Wi-Fi/public networks.

### 0.7 Explicit non-claims

- The VM exists but is **Off** and has never booted; Windows is not installed; no `clean-os` checkpoint exists. This is **not** a ready lab.
- The VM was **not started** because free RAM is below the 2.5 GB safe floor.
- `New-VM` succeeding under Hyper-V Administrators is not evidence of OS isolation, multi-user Windows, RDS, TSplus parity or performance.
- No TSplus installer was executed; no trial was activated; no licensing/session limit was bypassed.
- No host firewall, UAC, AppLocker, service or Windows feature was changed.
- The ISO hash matches the official-size file and the published hash for this filename/size; Microsoft's Evaluation Center page itself does not display a SHA-256.

> The detailed sections below preserve the 17:03 snapshot and remain useful for the Hyper-V/network/licensing analysis. Where their numbers differ from section 0, **section 0 supersedes them**.

## 1. Executive verdict


**Hyper-V is installed, enabled and manageable. The UAC-filtered Hyper-V Administrators token successfully created `NP-LAB-BASE`; Hyper-V is not the VM-creation blocker.**

In the current token:

- `Get-VM`, `Get-VMSwitch`, `Get-VMHost`, `New-VM`, `New-VHD`, `Set-VMFirmware` and `Add-VMDvdDrive` work.
- `Get-WindowsOptionalFeature` and `DISM /Online` still fail with **error 740** (`The requested operation requires elevation`).
- One lab VM exists (`NP-LAB-BASE`, Off); there are two internal switches (`Default Switch`, `WSL`) and no external switch.

The lab is not ready because:

1. **Windows is not installed.** `NP-LAB-BASE` is Off and has never booted; no `clean-os` checkpoint exists. The verified ISO is attached as DVD.
2. **Free physical RAM is below the safe start/install floor.** The host has 7.93 GB total and 1.41–2.44 GB free during this pass (2.39 GB post-creation); the VM was deliberately not started.
3. **D: headroom is marginal.** 57.95 GiB free after ISO+VM files is 0.05 GiB below the 58 GiB provisioning floor; the existing VHDX is only 4 MB allocated, but checkpoints/updates need monitoring.
4. **Host-level changes still need human elevation.** Enabling optional features, adding a firewall rule, creating an external switch or opening the API to the Default Switch cannot be done by this filtered token.
5. **The API is loopback-only.** `127.0.0.1:8080`; a guest on the Default Switch cannot reach it without a deliberate bind/firewall change.
6. **Windows Sandbox is disabled and is not a viable substitute** for a persistent TSplus/NetPlus lab.

No host switch, firewall rule, service, Windows feature or security setting was created, changed or deleted. The ISO was downloaded and the base VM was created intentionally; the VM was not started and no reboot occurred.

## 2. Quick status

| Area | Status | Evidence |
|---|---|---|
| Hyper-V platform | **READY** | `Microsoft-Hyper-V-All=Enabled`; `vmms=Running`; `Get-VMHost` succeeds |
| Hyper-V VM management | **READY** | Current token has `S-1-5-32-578` (Hyper-V Administrators); `New-VM` created `NP-LAB-BASE` without elevation |
| Windows installation media | **READY** | Official Server 2022 eval ISO; 5,044,094,976 bytes; SHA-256 verified; attached to the VM |
| VM creation | **DONE** | `NP-LAB-BASE` exists: Off, Gen2, 2 vCPU, 3 GB/2-3 GB dynamic, 50 GB dynamic VHDX, Default Switch |
| VM start / Windows install | **BLOCKED (RAM)** | Free RAM 2.39 GB is below the 2.5 GB floor; Windows is not installed; no `clean-os` checkpoint |
| Host feature/firewall changes | **BLOCKED (privilege)** | UAC-filtered token; `Get-WindowsOptionalFeature`/DISM error 740 |
| Windows Sandbox | **NOT VIABLE** | Feature `Containers-DisposableClientVM=Disabled`; `WindowsSandbox.exe` absent; disposable/single-instance |
| NetPlus VM agent connectivity | **BLOCKED (config)** | API listens only on `127.0.0.1:8080`; no NetPlus inbound firewall rule |
| TSplus runtime analysis | **BLOCKED** | VM exists but Windows is not installed; trial execution not authorized |
| Performance baseline | **BLOCKED / CONSTRAINED** | 8 GB RAM, 2C/4T, VM storage on a spinning HDD |
| Licensing | **POLICY GATE** | Evaluation/trial terms must be accepted; no activation or session-limit bypass |

Legend: **READY** = verified usable; **BLOCKED** = cannot proceed without an external action; **CONSTRAINED** = possible but materially limited; **NOT VIABLE** = technically unsuitable for this purpose; **POLICY GATE** = requires explicit authorization/terms.

## 3. Verified host facts

| Item | Verified value |
|---|---|
| Computer / domain | `MOBIN` / `WORKGROUP` |
| OS | Microsoft Windows 11 Pro, version `10.0.22000`, build `22000` (21H2), 64-bit |
| CPU | Intel Core i5-3360M @ 2.80 GHz, 2 cores / 4 logical processors |
| RAM | 7.93 GB total visible; **1.41–2.44 GB free** during this pass; **2.39 GB** post-provisioning; commit free 5.42 GB |
| Hypervisor present | `True` (`Win32_ComputerSystem.HypervisorPresent`) |
| Hyper-V summary | `systeminfo`: “A hypervisor has been detected. Features required for Hyper-V will not be displayed.” |
| C: | SSD (KODAK X150 240GB), 223 GB NTFS, **18.26 GiB free** |
| D: | HDD (HGST HCC545050A7E380), 390.6 GB NTFS, **57.95 GiB free** after ISO + VM files |
| E: | CD-ROM, no media |
| TPM | PnP device `Trusted Platform Module 1.2`; `Win32_Tpm` query **Access denied**; Secure Boot query **Access denied** |
| Network | Wi-Fi `192.168.1.74/24`; Default Switch `172.28.128.1/20` (second pass; dynamic); WSL `172.22.48.1`; ICS `SharedAccess=Running` |
| Current token | `MOBIN\khattesabz`; **elevated=False**; account listed in local Administrators=True; token has Administrators SID=False; token has Hyper-V Administrators SID=True |

Notes:

- The host itself is below the official Windows 11 CPU/TPM requirements (3rd-generation CPU, TPM 1.2) and build 22000 is an out-of-support release. This is the existing workstation state; **do not change firmware, bypass checks or “fix” the host** for this project.
- `Win32_Processor` reports `VirtualizationFirmwareEnabled=False`, `VMMonitorModeExtensions=False` and `SLAT=False`. That is expected when Hyper-V already owns the virtualization extensions; it is **not** evidence that VT-x/SLAT is unavailable. The running hypervisor and `vmms` are the authoritative evidence here.
- `Get-Volume` produced no usable output in this session; `Win32_LogicalDisk` and `Get-Partition` were used instead.

## 4. Hyper-V capability details

### 4.1 Optional features

Queried with `Get-CimInstance Win32_OptionalFeature` because `Get-WindowsOptionalFeature -Online` requires elevation:

| Feature | InstallState | Meaning |
|---|---|---|
| `Microsoft-Hyper-V-All` | 1 | **Enabled** |
| `Microsoft-Hyper-V-Hypervisor` | 1 | **Enabled** |
| `Microsoft-Hyper-V-Management-PowerShell` | 1 | **Enabled** |
| `VirtualMachinePlatform` | 1 | **Enabled** |
| `HypervisorPlatform` | 2 | Disabled |
| `Containers` | 2 | Disabled |
| `Containers-DisposableClientVM` (Windows Sandbox) | 2 | **Disabled** |

`Get-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V-All` returned:
`The requested operation requires elevation.` (COMException; DISM returned error 740).

### 4.2 Services and module

| Check | Result |
|---|---|
| `vmms` (Hyper-V Virtual Machine Management) | **Running**, Automatic |
| `vmcompute` | **Running**, Manual |
| `hvhost` | **Running**, Manual |
| `Get-Module -ListAvailable Hyper-V` | Available (2.0.0.0 / 1.1) |
| `Get-Command New-VM,New-VHD,Set-VM,Add-VMDvdDrive,Set-VMFirmware,Checkpoint-VM` | All resolve from the Hyper-V module |
| `Get-VMHost` | Succeeds; `Name=MOBIN`; `MemoryCapacity=7.9 GB`; 4 logical processors |
| Default VM path | `C:\ProgramData\Microsoft\Windows\Hyper-V` |
| Default VHD path | `C:\ProgramData\Microsoft\Windows\Virtual Hard Disks` |
| Supported VM versions | 8.0 through 9.x (8.0, 8.1, 8.2, 8.3, 9.0 observed) |
| IovSupport | False (SR-IOV chipset/IOMMU support not available) |
| Live migration | Disabled |

The default VM/VHD paths are on **C:**, which has only 18.26 GiB free. The lab scripts therefore pass explicit paths under `D:\NetPlusLab` and do **not** change host-wide Hyper-V defaults.

### 4.3 VMs and switches

```
VMCount=1 (NP-LAB-BASE:Off)
Switches=Default Switch:Internal; WSL:Internal
```

- `NP-LAB-BASE`: Gen2, Off, 2 vCPU, 3 GB startup / 2–3 GB dynamic, 50 GB dynamic VHDX, ISO attached, Default Switch, Secure Boot On, DVD first. Created 2026-12-03 under the non-elevated Hyper-V Administrators token; never started.
- `Default Switch`: Internal, `AllowManagementOS=True`, host address `172.28.128.1/20` in the current pass. This is the existing NAT path; **do not create or reconfigure switches**. The address is dynamic and changed from `172.29.0.1` observed earlier.
- `WSL`: Internal, host address `172.22.48.1`. Not used by the lab.
- **No External switch** exists. Creating one would require elevation and network changes; the scripts never do it.
- `Get-NetNat` returned nothing; the Default Switch uses ICS (`SharedAccess` running), not a `NetNat` object.

### 4.4 Account and token reality

The account is listed in both local groups:

```
Administrators:            MOBIN\Administrator, MOBIN\khattesabz
Hyper-V Administrators:    MOBIN\khattesabz
```

But the current UAC-filtered token contains only the Hyper-V Administrators SID:

```
Token S-1-5-32-544 (Administrators):            False
Token S-1-5-32-578 (Hyper-V Administrators):    True
Elevated:                                       False
```

This is why `Get-VM`/`Get-VMHost` work while feature/DISM queries fail with 740. The same token also successfully ran `New-VM`, `New-VHD`, `Add-VMDvdDrive` and `Set-VMFirmware` to create `NP-LAB-BASE`; Hyper-V Administrators can manage VMs without elevation. Host feature/firewall changes still require elevation. An interactive human can approve UAC, but automation must not assume elevation or silently prompt. The lab scripts never attempt elevation.

### 4.5 Windows Sandbox

- Feature `Containers-DisposableClientVM` is **Disabled**; `C:\Windows\System32\WindowsSandbox.exe` is absent.
- Enabling it requires an elevated administrator and a reboot. It is not enabled by the lab scripts.
- Microsoft documents Windows Sandbox as a **disposable, single-instance** environment; closing it deletes its state. On Windows 11 21H2 (this host), the later 22H2 restart-persistence improvement is not available.
- It is unsuitable for a persistent TSplus install (which may require reboot), a persistent NetPlus agent, multi-day workflow evidence, snapshots, or a controlled internal network. It is **not** a substitute for the Hyper-V VM in this lab.

### 4.6 Windows 11 guest caveat

The host TPM is **1.2**, but Microsoft’s Windows 11 VM requirements state that a Hyper-V **virtual TPM 2.0 is emulated in the guest independently of the host TPM’s presence or version**; a Windows 11 VM also needs generation 2, Secure Boot, 2+ vCPUs, 4+ GB RAM and 64+ GB storage.

That makes a Windows 11 guest technically possible with vTPM, but not practical here:

- D: had 63.94 GiB free before the ISO; after the 4.70 GiB ISO and VM files it is **57.95 GiB** — tight for updates/checkpoints, so monitor it.
- The Windows 11 Enterprise evaluation page says activation/Microsoft-account sign-in is required in its setup flow.
- The host Hyper-V is from Windows 11 21H2, an old release.

**Recommendation: use Windows Server 2022 evaluation (Desktop Experience) for the lab**, not a Windows 11 client guest.

## 5. Media inventory

### 5.1 What exists locally

| File | Size | Status |
|---|---|---|
| `D:\Downloads\archlinux-2026.08.01-x86_64.iso` | 1.49 GB | Linux ISO; **not usable** for this Windows lab |
| `C:\Program Files\WSL\system.vhd` | 0.71 GB | WSL system disk; not installation media |
| `D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso` | **5,044,094,976 bytes (4.70 GiB)** | **Official Windows Server 2022 Evaluation ISO; verified SHA-256 `3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325`; attached to `NP-LAB-BASE`** |
| VHDX/VHD installation media | — | None; the lab uses ISO installation media |

The 2026-12-03 search covered `C:\` and `D:\` (depth-limited), `D:\Downloads`, `D:\ISOs`, the user Downloads folder, `C:\Users\Public\Downloads`, the Hyper-V default directories and the repository research folder. The Windows Server 2022 evaluation ISO now exists under `D:\NetPlusLab\media` with a `.verification.json` record.

### 5.2 TSplus bootstrappers (reference only)

| File | Size | SHA-256 | Authenticode |
|---|---|---|---|
| `research/reference-products/Setup-TSplus.exe` | 4.99 MB | `B731212FE1151CFFB54489D780DF338874AADCCD98AC5642EAF1A65F4ED47BC7` | **Valid**, signer `CN=TSplus SAS` |
| `research/reference-products/Setup-TSplus-Security.exe` | 3.3 MB | `33E781EB5F1A4EE34E71E888A83EF9D04BD2D4471AE70368F566049E6E524897` | **Valid**, signer `CN=TSplus SAS` |
| `research/reference-products/Setup-TSplus-2FA.exe` | **976 bytes** | `59EF226E7FF4D91059C32A281F74CF5350C46D68B07E64EB5DEF33BE221CEBBD` | `UnknownError` |

`Setup-TSplus-2FA.exe` is a **976-byte HTML error page**, not an executable. It must not be used or described as a valid 2FA installer. The Remote Access and Advanced Security bootstrappers are the verified artifacts; they are not distributed by this repository and were not executed.

### 5.3 Official Microsoft evaluation media (verified 2026-12-02; downloaded 2026-12-03)

Sizes in this table were obtained with HTTP `HEAD` requests to the official `go.microsoft.com` links. The Server 2022 ISO was later downloaded and verified (section 0.2); the other entries were not downloaded. Sizes are bytes and GiB.

| Product | Official page | Media | Size | Evaluation terms / minimums |
|---|---|---|---|---|
| Windows Server 2022 | <https://www.microsoft.com/en-us/evalcenter/download-windows-server-2022> | ISO x64 (`SERVER_EVAL_x64FRE_en-us.iso`) | **5,044,094,976 bytes = 4.70 GiB** | 180 days; activate over internet within 10 days; 2 GB RAM desktop experience; 32 GB disk |
| Windows Server 2022 | same | VHD x64 | **10,208,214,528 bytes = 9.51 GiB** | Same evaluation terms |
| Windows Server 2025 | <https://www.microsoft.com/en-us/evalcenter/download-windows-server-2025> | ISO x64 | **8,152,356,864 bytes = 7.59 GiB** | 180 days; activate within 10 days; 2 GB Core / 2 GB desktop (4 GB recommended); 32 GB disk; SSE4.2 + POPCNT required |
| Windows Server 2025 | same | VHDX x64 | **11,686,379,520 bytes = 10.88 GiB** | Same evaluation terms |
| Windows 11 Enterprise 26H2 | <https://www.microsoft.com/en-us/evalcenter/evaluate-windows-11-enterprise> | ISO x64 / Arm64 | Not resolved to a direct file; the “Download the ISO” link goes through a registration landing page | **90 days**; 4 GB RAM, 64 GB storage, 2 vCPU, TPM 2.0, Secure Boot; page states Microsoft-account sign-in requirement |
| Windows 11 development environment | old `developer.microsoft.com/windows/downloads/virtual-machines/` page | — | — | The page now redirects to the general Windows dev-tools page; **no direct VHDX download was observed**. Do not rely on it. |

Direct Server links (for operator convenience; verify the page and hash before use):

- Server 2022 ISO: <https://go.microsoft.com/fwlink/p/?LinkID=2195280&clcid=0x409&culture=en-us&country=US>
- Server 2022 ISO resolved final URL (2026-12-02 22:46, `200 OK`, 5,044,094,976 bytes): `https://software-static.download.prss.microsoft.com/sg/download/888969d5-f34g-4e03-ac9d-1f9786c66749/SERVER_EVAL_x64FRE_en-us.iso`
- Server 2022 VHD: <https://go.microsoft.com/fwlink/p/?linkid=2195166&clcid=0x409&culture=en-us&country=us>
- Server 2025 ISO: <https://go.microsoft.com/fwlink/?linkid=2345730&clcid=0x409&culture=en-us&country=us>
- Server 2025 VHDX: <https://go.microsoft.com/fwlink/?linkid=2345826&clcid=0x409&culture=en-us&country=us>

Important licensing/accuracy notes:

- These are **evaluation** editions, not production licenses. They expire (180 days Server / 90 days Windows 11), require activation/terms compliance and must not be used to bypass licensing.
- `scripts/lab/download-evaluation-media.ps1` can download the Server 2022 evaluation ISO from the official Microsoft fwlink only; it refuses non-`microsoft.com` hosts and wrong filenames/sizes. It never enters a product key and never bypasses activation.
- The evaluation pages do not expose a SHA-256 for the Server ISOs in the page text observed here. Record `Get-FileHash -Algorithm SHA256` locally and compare only against a hash obtained from Microsoft or a trusted Microsoft channel; do not trust third-party mirrors or invented hashes. The HTTP ETag is not evidence of a SHA-256 match.
- Windows Server 2025 needs SSE4.2 and POPCNT. Ivy Bridge (i5-3360M) is expected to provide them, but this was not independently verified with Coreinfo; **Windows Server 2022 is the safer baseline** on this host.
- Server 2022/2025 VHD/VHDX downloads are alternatives to ISO installation; this scaffold uses ISO installation media only.

### 5.4 Recommended media choice

**Primary: Windows Server 2022 evaluation ISO (Desktop Experience), 4.70 GiB.**

Why:

- Smallest official option compatible with the intended TSplus/RDS-style workflows.
- 32 GB minimum disk fits a 50 GB dynamic VHDX on D:.
- No TPM 2.0/Microsoft-account requirement for the guest.
- Server 2022 is a better match for TSplus Remote Access and RDS-style testing than a Windows 11 client.
- Server 2025 remains an option after verifying SSE4.2/POPCNT and Hyper-V guest support; it is 7.59 GiB and tighter on disk.

## 6. Storage, memory and performance constraints

### 6.1 Disk budget

Current D: free space: **57.95 GiB** after the ISO and VM files (before the ISO it was 63.94 GiB; observed range 63.94–64.0 GiB in the second pass).

A conservative single-VM budget:

| Item | Approx. |
|---|---|
| Server 2022 eval ISO | 4.70 GiB |
| 50 GB dynamic VHDX (initial allocation much smaller) | grows toward 50 GB |
| Windows updates / page file / TSplus / agent | 10–20 GB |
| Checkpoints (`clean-os`, `pre-tsplus`, `tsplus-installed`) | 5–15 GB depending on churn |
| Headroom | keep at least 5 GB free |

D: can hold **one** such VM, not two comfortable concurrent clones plus checkpoints. A 50 GB dynamic VHDX is the recommended maximum; do not create an 80 GB fixed disk. The lab scripts default to 50 GB and fail closed below **58 GiB free** for the base provisioning step (50 GB VHDX + 8 GB reserve). After the 4.70 GiB ISO and VM files, D: is **57.95 GiB free**, narrowly below that floor; monitor it and free ~1 GiB before multiple checkpoints or additional clones.

C: has only 18.26 GiB free and is the Hyper-V default path. Do not put the lab VM on C:. The scripts pass explicit D: paths and do not change Hyper-V host defaults.

### 6.2 Memory budget

- Total: 7.93 GB; free during this pass: 1.41–2.44 GB (2.39 GB post-provisioning).
- A 3 GB guest with 2 GB minimum/3 GB maximum dynamic memory is feasible only after closing Chrome, OpenCode, WSL/`vmmemWSL` and other large processes. `NP-LAB-BASE` is configured 3 GB startup / 2 GB min / 3 GB max.
- Preflight blocks below **2.5 GB free** and warns below 3.5 GB. This is deliberately conservative; starting a 3 GB VM with under 1 GB free would pressure the host and make timing evidence meaningless.
- Do not run the reference VM and the NetPlus VM simultaneously on this host.

### 6.3 Storage/media performance

D: is a **spinning HDD** (HGST HCC545050A7E380). VM boot, Windows Update, TSplus install and checkpoint operations will be slow and noisy. C: is an SSD but lacks space.

Consequences:

- Do not use this host for a credible TSplus-vs-NetPlus **performance baseline**.
- Do not claim RDP/TSplus/NetPlus latency, FPS or throughput parity from this hardware.
- Functional workflow evidence (screenshots, behavior, errors) is still possible; label it as HDD/8 GB functional evidence, not a benchmark.

## 7. Network and control-plane reachability

| Item | Verified |
|---|---|
| Host Wi-Fi | `192.168.1.129/24`, gateway `192.168.1.1`, 104 Mbps |
| Default Switch host address | `172.28.128.1/20` (second pass; dynamic), Internal, ICS `SharedAccess` running |
| WSL switch | `172.22.48.1`, Internal |
| External switch | None |
| API listener | `127.0.0.1:8080`, PID 14776 (`node`) |
| API config default | `HOST=127.0.0.1`, `PORT=8080` |
| NetPlus inbound firewall rule | None found |
| Firewall profiles | Domain/Private/Public enabled; inbound default `NotConfigured` (Windows default block) |

A VM agent on the Default Switch can reach `172.28.128.1` (the host vEthernet), but **not** `127.0.0.1` on the host. The current control plane is therefore unreachable from a guest.

A human operator must choose one of these, with explicit approval:

1. **Bind the API to the Default Switch host address or all interfaces** (`HOST=172.28.128.1` or `HOST=0.0.0.0`), restart the API, and add an inbound rule restricted to the Default Switch subnet. `HOST=172.28.128.1` is narrower but the address can change after a host reboot; re-check it.
2. **Run the control plane inside the NetPlus VM** and expose it only to the host/Default Switch with a guest firewall rule. This avoids host firewall changes but makes the VM heavier and changes the test topology.

Example firewall command (documentation only; **not executed**; requires elevated PowerShell and operator approval):

```powershell
# Check the actual Default Switch network category first:
Get-NetConnectionProfile

# Restrict inbound 8080 to the Default Switch subnet only.
# Use -Profile Private only if Get-NetConnectionProfile reports Private;
# substitute Public if that is the actual category. Never open 8080 to Wi-Fi/public.
New-NetFirewallRule -DisplayName "NetPlus Lab API (Default Switch)" `
  -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8080 `
  -RemoteAddress 172.28.128.0/20 -Profile Private
```

Agent command template for the guest (after the control plane is reachable):

```powershell
pnpm --filter @netplus/host-agent start -- `
  --server http://172.28.128.1:8080 `
  --token <ONE_TIME_TOKEN> `
  --name NP-LAB-NETPLUS `
  --config C:\NetPlus\agent.json `
  --allow-http
```

`--allow-http` is required because `172.28.128.1` is not localhost and the agent refuses plain HTTP to non-local servers without it. Use it **only** on the private Default Switch lab; use HTTPS outside the lab. Never paste the one-time token into logs, chat or committed files.

## 8. Blocker classification

B-01 remains **BLOCKED overall**, but the media sub-blocker is resolved and a base VM exists. The remaining precise sub-blockers are:

| ID | Classification | Status | Evidence / impact | Required action |
|---|---|---|---|---|
| **B-01a** | **RESOLVED — official media** | Media blocker cleared; VM created | ISO present at `D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso`, exactly `5,044,094,976` bytes, SHA-256 `3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325`, attached to `NP-LAB-BASE`. | None. Keep the ISO/verification record; do not use third-party mirrors. |
| **B-01b** | **PARTIALLY RESOLVED — privilege** | VM management works non-elevated; host-level changes still blocked | The UAC-filtered Hyper-V Administrators token successfully ran `New-VM`/VHDX/DVD/network/firmware operations. `Get-WindowsOptionalFeature`/DISM still fail with **error 740**; no firewall/feature changes are possible. | VM creation no longer needs elevation. A human-elevated session is still required for host firewall/feature changes. Scripts never auto-elevate. |
| **B-01c** | **CONSTRAINED — resources** | Blocks starting/installing and credible benchmarks | 7.93 GB RAM, 1.41–3.12 GB free (2.39 GB post-provisioning, 2.06 GB final); D: 57.73–57.95 GiB free after ISO+VM on HDD (0.05–0.27 below the 58 GiB provisioning floor); C: 15.42 GiB final (18.26 earlier). `NP-LAB-BASE` exists but is Off. | Free RAM to at least 2.5 GB before starting; free ~1 GiB on D: if checkpoints are needed; run one 3 GB guest at a time; label evidence as HDD/8 GB functional only. |
| **B-01d** | **BLOCKED — network/config** | Blocks NetPlus VM-agent end-to-end test | API only `127.0.0.1:8080`; no NetPlus inbound firewall rule; Default Switch is NAT and its host address is `172.28.128.1`. | Bind API to `172.28.128.1`/`0.0.0.0` and add a rule restricted to `172.28.128.0/20`, or run the control plane inside the VM. Human elevation. |
| **B-01e** | **NOT VIABLE — Windows Sandbox** | Not a lab path | Sandbox feature disabled; executable absent; disposable/single-instance; 21H2 host. | Do not enable/use as a TSplus lab; use the Hyper-V VM. |
| **B-01f** | **POLICY GATE — licensing/authorization** | Must be accepted before execution | Windows evaluation 180/90 days + activation; TSplus trial 15 days/5 users; RDS CALs for multi-user; no bypass. | Owner/operator explicitly accepts evaluation/trial terms and records authorization. No activation or session-limit bypass. |
| **B-01g** | **RISK — production workstation** | Needs explicit owner approval | This is the user's HP EliteBook with personal data/apps, not a dedicated lab host. | Obtain owner authorization; snapshot/backup; do not treat as an isolated security boundary; do not run untrusted binaries outside the VM. |
| **B-01h** | **NOT RECOMMENDED — Windows 11 guest** | Constraint, not the chosen path | Host TPM 1.2; Windows 11 needs vTPM 2.0 (emulated independently per Microsoft), 64 GB, 4 GB RAM, 2 vCPU, MSA flow; D: barely fits. | Use Windows Server 2022 eval; only test Windows 11 guest after a separate vTPM/disk check. |
| **B-01i** | **BLOCKED — invalid 2FA artifact** | Blocks 2FA runtime analysis only | `Setup-TSplus-2FA.exe` is a 976-byte HTML error page, not an installer. | Obtain the official 2FA bootstrapper and verify its signature/hash before any analysis. |

**Overall status:** `B-01 = BLOCKED`. Do not mark TSplus runtime analysis, RDP/printing/OS-isolation tests or performance parity complete until a real VM executes the workflows and evidence is recorded.

## 9. Safe lab scripts

All scripts are under `scripts/lab/`. They are idempotent, use only the `NP-LAB-` prefix, confine paths to `LabRoot`, never touch non-lab VMs, never enable Windows features, never change firewall rules or services, and never create switches. The only network-writing script is the explicit evaluation-media downloader, which accepts only the official Microsoft Server 2022 evaluation URL/size.

| Script | Mutates? | Requires `-Confirm`? | Purpose |
|---|---|---|---|
| `preflight.ps1` | **No** (read-only) | No (safe read-only exception) | Reports Hyper-V, token, RAM, disk, media, switch host address, Sandbox and API reachability; exits 0/2. |
| `download-evaluation-media.ps1` | Yes: creates `LabRoot\media` and downloads the official ISO | **Yes** | Resolves the Microsoft fwlink, validates a `microsoft.com` host and the 5,044,094,976-byte size, resumes with curl, records SHA-256/verification JSON. `-ResolveOnly` is read-only and needs no `-Confirm`. |
| `provision-windows-lab.ps1` | Yes: LabRoot dirs, dynamic VHDX, base VM | **Yes** | Operator-facing umbrella: requires an elevated token by default, validates media, runs preflight, delegates to `provision.ps1`. Does not download or install Windows. |
| `provision.ps1` | Yes: LabRoot dirs, dynamic VHDX, base VM | **Yes** | Low-level creation of `NP-LAB-BASE`, attaches ISO, configures 2 vCPU/3 GB/50 GB/Default Switch. Does not start unless `-Start`. |
| `provision-reference.ps1` | Yes: differencing VHDX, clone, checkpoint | **Yes** | Verifies TSplus SHA-256 + Authenticode, clones base to `NP-LAB-REFERENCE`, creates `pre-tsplus`. Does not execute the installer. |
| `provision-netplus.ps1` | Yes: differencing VHDX, clone, checkpoint | **Yes** | Clones base to `NP-LAB-NETPLUS`, creates `pre-agent`. Does not create tokens or install Node/agent. |
| `prepare-isolation-tests.ps1` | Yes: differencing VHDX, clone, checkpoint, test plan | **Yes** | Clones base to `NP-LAB-ISOLATION`, creates `pre-isolation-tests` and a written B-05 test matrix. Does not execute tests or change host security. |
| `prepare-reference-analysis.ps1` | Yes: clone/checkpoint, evidence checklist | **Yes** | Verifies the signed TSplus bootstrapper, delegates to `provision-reference.ps1`, writes a W-01..W-10 checklist. Does not install or run TSplus. |
| `reset-lab.ps1` | Only with explicit action switches | **Yes for destructive actions** | Prints a plan by default; deletes only `NP-LAB-` VMs/paths under `LabRoot` with `-DeleteVMs`/`-DeleteFiles`/`-DeleteMedia`. |
| `_common.ps1` | No | n/a | Shared read-only helpers and prerequisite report. |

### 9.1 Safety behavior

- `-Confirm` is checked **before** any directory, ISO, VHDX, VM or checkpoint operation. Without it, mutating scripts exit 2 with no changes.
- `provision-windows-lab.ps1` requires an elevated token by default. It does not attempt UAC elevation. A Hyper-V Administrator can only proceed with the explicit `-AllowNonElevatedHyperVAdmin` switch, and host-level changes remain unavailable.
- `provision.ps1` and `provision-windows-lab.ps1` run the full preflight and refuse before creating directories if any blocker exists.
- `download-evaluation-media.ps1` resolves the official Microsoft fwlink at runtime, refuses non-`microsoft.com` final hosts, refuses a filename/size other than the official Server 2022 eval ISO, and never downloads Windows 11 client media.
- `prepare-isolation-tests.ps1`, `prepare-reference-analysis.ps1`, `provision-reference.ps1` and `provision-netplus.ps1` refuse to clone a base VM unless it is Off and has a `clean-os` checkpoint; a blank/uninstalled base is not a valid parent.
- `reset-lab.ps1` defaults to a read-only plan. It requires `-Confirm` plus a specific action switch; running VMs are skipped unless `-Force`.
- Path checks reject drive roots and system directories; reset refuses to delete any VM whose config/VHD path is outside `LabRoot`.
- No `Enable-WindowsOptionalFeature`, `New-NetFirewallRule`, `Set-NetFirewallRule`, `Start-Service`, `Stop-Service` or `New-VMSwitch` exists in the scripts.
- No product key, activation bypass, trial-reset, `termsrv.dll` patch or RDS licensing bypass exists.
- `provision-reference.ps1`/`prepare-reference-analysis.ps1` refuse a TSplus installer unless SHA-256 and Authenticode (`CN=TSplus SAS`) match.
- Scripts do not store secrets. The agent enrollment token is always a manual `<ONE_TIME_TOKEN>` placeholder.

### 9.2 Usage

`NP-LAB-BASE` is already created. Do **not** re-run the creation command unless you intend to re-apply settings with `-Force`; use `Start-VM -Name NP-LAB-BASE` to boot it after freeing RAM.

```powershell
# Read-only media URL/size resolution (no directory, no download)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\download-evaluation-media.ps1 -ResolveOnly

# Download official Server 2022 evaluation media (requires -Confirm; already done)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\download-evaluation-media.ps1 -Confirm -HashMedia

# Read-only preflight (no confirmation required)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1

# JSON for automation/evidence
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1 -Json

# Create the base VM with verified media (already done for NP-LAB-BASE; requires -Confirm)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision-windows-lab.ps1 `
  -Confirm -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso

# Prepare the TSplus reference clone/checklist (base must be installed and Off)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\prepare-reference-analysis.ps1 -Confirm

# Prepare the OS-isolation test clone/plan (base must be installed and Off)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\prepare-isolation-tests.ps1 -Confirm

# Create the NetPlus agent clone (base must be installed and Off)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision-netplus.ps1 -Confirm

# Read-only reset plan
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\reset-lab.ps1

# Destructive reset: explicit confirmation + explicit targets
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\reset-lab.ps1 `
  -Confirm -DeleteVMs -DeleteFiles -IncludeBase -Force
```

Exit codes: `0` = success/ready, `2` = refused/blocked, `1` = unexpected error.

### 9.3 Script verification performed (no mutation)

| Test | Result |
|---|---|
| PowerShell parser on all 10 `.ps1` files | All **OK**, 0 parse errors |
| `download-evaluation-media.ps1 -ResolveOnly` | Exit **0**; resolved official URL and 5,044,094,976-byte size; no directory/download |
| `download-evaluation-media.ps1 -Confirm -HashMedia` | Exit **0**; downloaded 5,044,094,976 bytes; SHA-256 `3E4FA6D8…255325`; `.verification.json` written |
| Independent `Get-FileHash` | Matches the script record exactly |
| `preflight.ps1` before VM creation | Exit **2**; 1 blocker (RAM 1.89 GB), 4 warnings; media/hash/size PASS |
| `provision.ps1 -Confirm` one-shot with non-elevated Hyper-V Admin token | Exit **0**; created `NP-LAB-BASE`; not started; no elevation error |
| `Get-VM` / `Get-VMDvdDrive` / `Get-VMFirmware` | Off; Gen2; 2 vCPU; 3 GB/2-3 GB dynamic; ISO attached; Secure Boot On; DVD first |
| `preflight.ps1` after VM creation | Exit **2**; 2 blockers (RAM 2.39 GB, D: 57.95 GiB vs 58 GiB floor), 4 warnings; media PASS; VM count 1 |
| `download-evaluation-media.ps1` without `-Confirm` | Exit **2**, refusal; no directory/file |
| `provision-windows-lab.ps1` without `-Confirm` | Exit **2**, refusal; no changes |
| `provision-windows-lab.ps1 -Confirm` (non-elevated, no opt-in) | Exit **2**, elevation refusal; no changes |
| `provision.ps1` without `-Confirm` | Exit **2**; no changes |
| `prepare-isolation-tests.ps1` / `prepare-reference-analysis.ps1` without `-Confirm` | Exit **2**, refusal; no changes |
| `prepare-isolation-tests.ps1 -Confirm` / `prepare-reference-analysis.ps1 -Confirm` with no base VM or no `clean-os` checkpoint | Exit **2**, refusal; no clones created |
| `provision-reference.ps1` / `provision-netplus.ps1` without `-Confirm` | Exit **2**, refusal; no changes |
| `reset-lab.ps1` (no actions) | Exit **0**, read-only plan before the VM existed |
| `preflight.ps1 -IsoPath <Arch ISO>` | Exit **2**, blocks non-Windows ISO |
| `preflight.ps1 -RequireElevation` | Exit **2**, blocks on missing elevated token |

The pre-download/pre-provisioning safety tests created no `D:\NetPlusLab`, VHDX, VM, switch, firewall rule, service change, feature change or ISO. The authorized download then created the ISO, and the authorized one-shot provisioning created `NP-LAB-BASE`. No switch, firewall rule, service, Windows feature or host security setting was changed.


## 10. Manual prerequisites and runbook

Do these in order. Do not skip the authorization/licensing gate.

1. **Authorize the lab.** Obtain explicit owner approval to run Windows evaluation and the TSplus trial on this workstation, knowing it is a production/personal host. Record the approval. Do not treat the VM as a security boundary for untrusted software.
2. **Free memory.** Close Chrome, OpenCode, WSL/`vmmemWSL` and other large processes until `preflight.ps1` reports at least 2.5 GB free (3.5 GB preferred). Observed free in the provisioning pass was 1.41–2.44 GB; the post-creation check was 2.39 GB, below the floor.
3. **Media is already downloaded and verified.** `D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso` is exactly 5,044,094,976 bytes with SHA-256 `3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325`. To re-check idempotently without downloading:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\download-evaluation-media.ps1 `
     -Confirm -ExpectedSha256 3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325
   ```
4. **Check disk.** After the ISO and VM files, D: has **57.95 GiB** free, 0.05 GiB below the 58 GiB provisioning floor. The existing VM's VHDX is only 4 MB allocated, so this is headroom for checkpoints/updates, not a boot blocker. Free ~1 GiB if you plan to take multiple checkpoints or create another clone; do not use C:.
5. **Run preflight** with the ISO path and hash. It will report media/hash/size PASS, a RAM block, and a marginal disk block until the values are fixed:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1 `
     -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso `
     -IsoSha256 3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325
   ```
6. **Start the existing base VM only after RAM is safe.** `NP-LAB-BASE` is already created (Off, Gen2, 2 vCPU, 3 GB/2-3 GB dynamic, 50 GB dynamic VHDX, ISO attached, DVD first):
   ```powershell
   Start-VM -Name NP-LAB-BASE
   ```
   Connect with Hyper-V Manager/VMConnect and install **Windows Server 2022 Evaluation with Desktop Experience**. Activate over the internet within 10 days, install integration services/updates, set a lab-only administrator password, shut down cleanly, and take a checkpoint named `clean-os`.
7. **Create the reference VM.** After `clean-os`, run `prepare-reference-analysis.ps1 -Confirm`. It verifies the signed TSplus Remote Access bootstrapper, creates `NP-LAB-REFERENCE` plus `pre-tsplus`, and writes a W-01..W-10 checklist. Install TSplus manually inside the guest under the official trial terms (15 days, max 5 users), reboot if required, then take `tsplus-installed`.
8. **Prepare the isolation test VM.** After `clean-os`, run `prepare-isolation-tests.ps1 -Confirm`. It creates `NP-LAB-ISOLATION`, `pre-isolation-tests` and a B-05 test matrix. It does not execute tests or change host security. Then prepare the NetPlus VM: fix API/firewall reachability with a human elevated session (or run the control plane in the guest), run `provision-netplus.ps1 -Confirm`, install Node.js 22 LTS, copy/build the agent, create a one-time host token in Admin → Hosts, and run the agent with `--allow-http` on the private Default Switch only.
9. **Execute the workflows.** Use `research/reports/TSPLUS_WORKFLOWS.md` W-01..W-10 in the reference VM. Capture screenshots, ports, services, errors and exact commands. Do not claim parity/performance until the evidence exists. Use the isolation VM for B-05 tests; do not mark B-05 complete without containment evidence.
10. **Reset safely.** Use `reset-lab.ps1` read-only plan first; destructive flags require `-Confirm`. Never touch non-lab VMs.
11. **Update state.** When media/evidence changes, update `.project-state/BLOCKERS.md` and this document. B-01 stays `BLOCKED` until actual runtime evidence exists.

## 11. Commands and results used

Representative read-only commands (all run in Windows PowerShell 5.1 unless noted):

```powershell
# OS / CPU / memory / hypervisor
Get-CimInstance Win32_OperatingSystem |
  Select-Object Caption,Version,BuildNumber,OSArchitecture,TotalVisibleMemorySize,FreePhysicalMemory
Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer,Model,HypervisorPresent,TotalPhysicalMemory
Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,NumberOfLogicalProcessors,VirtualizationFirmwareEnabled,VMMonitorModeExtensions,SecondLevelAddressTranslationExtensions
systeminfo | Select-String -Pattern 'Hyper-V'

# Disks and media type
Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' |
  Select-Object DeviceID,VolumeName,FileSystem,Size,FreeSpace
Get-PhysicalDisk | Select-Object DeviceId,FriendlyName,MediaType,BusType,Size,HealthStatus
Get-Partition -DriveLetter D | Select-Object DiskNumber

# Hyper-V feature states without elevation
Get-CimInstance Win32_OptionalFeature |
  Where-Object { $_.Name -in @('Microsoft-Hyper-V-All','Microsoft-Hyper-V-Hypervisor','Microsoft-Hyper-V-Management-PowerShell','Containers-DisposableClientVM','VirtualMachinePlatform') } |
  Select-Object Name,InstallState

# Hyper-V services / module / objects
Get-Service vmms,vmcompute,hvhost | Select-Object Name,Status,StartType
Get-Module -ListAvailable Hyper-V
Get-VM
Get-VMSwitch
Get-VMHost | Select-Object Name,VirtualMachinePath,VirtualHardDiskPath,MemoryCapacity

# Elevation and feature-query boundary
Get-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V-All
dism.exe /online /get-featureinfo /featurename:Microsoft-Hyper-V-All

# Account / token / local groups
whoami /groups
Get-LocalGroup -SID S-1-5-32-544 | Get-LocalGroupMember
Get-LocalGroup -SID S-1-5-32-578 | Get-LocalGroupMember

# TPM / Secure Boot
Get-CimInstance Win32_PnPEntity | Where-Object Name -match 'Trusted Platform|TPM'
Get-CimInstance -Namespace root/cimv2/security/microsofttpm -ClassName Win32_Tpm
Confirm-SecureBootUEFI

# Network / API
Get-NetAdapter | Select-Object Name,Status,LinkSpeed
Get-NetIPConfiguration | Select-Object InterfaceAlias,IPv4Address,IPv4DefaultGateway
Get-NetTCPConnection -State Listen | Where-Object LocalPort -eq 8080
Get-NetFirewallProfile | Select-Object Name,Enabled,DefaultInboundAction
Get-NetFirewallRule | Where-Object DisplayName -match 'NetPlus|8080'

# Media search and hashes
Get-ChildItem -LiteralPath D:\Downloads -File -Filter *.iso
Get-ChildItem -LiteralPath D:\ -Recurse -Depth 2 -File -Filter *.iso
Get-FileHash -LiteralPath research\reference-products\Setup-TSplus.exe -Algorithm SHA256
Get-AuthenticodeSignature -LiteralPath research\reference-products\Setup-TSplus.exe
```

Key results (verbatim or tightly summarized):

```text
OS=Microsoft Windows 11 Pro 10.0.22000 build=22000 arch=64-bit
CPU=Intel(R) Core(TM) i5-3360M CPU @ 2.80GHz cores=2 threads=4
RAM_TotalGB=7.93 RAM_FreeGB=1.41..2.44
Drive=C: FreeGB=18.26 SizeGB=223 FS=NTFS
Drive=D: FreeGB=57.95 SizeGB=390.6 FS=NTFS
HypervisorPresent=True
Feature=Microsoft-Hyper-V-All State=1
Feature=Microsoft-Hyper-V-Hypervisor State=1
Feature=Microsoft-Hyper-V-Management-PowerShell State=1
Feature=VirtualMachinePlatform State=1
Feature=Containers-DisposableClientVM State=2
vmms=Running vmcompute=Running
VMCount=1 (NP-LAB-BASE:Off)
Switches=Default Switch:Internal; WSL:Internal
VMHostPath=C:\ProgramData\Microsoft\Windows\Hyper-V
VHDPath=C:\ProgramData\Microsoft\Windows\Virtual Hard Disks
User=MOBIN\khattesabz Elevated=False
Token Hyper-V Administrators SID=True; Token Administrators SID=False; account listed in Administrators=True
New-VM=Success (NP-LAB-BASE created without elevation)
TPM=Trusted Platform Module 1.2
ISO=D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso SizeBytes=5044094976 SHA256=3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325
ISO=D:\Downloads\archlinux-2026.08.01-x86_64.iso SizeGB=1.49
Listener=127.0.0.1:8080
```

Evaluation media HEAD results:

```text
Server 2022 ISO   5,044,094,976 bytes  (4.70 GiB)
Server 2022 VHD  10,208,214,528 bytes  (9.51 GiB)
Server 2025 ISO   8,152,356,864 bytes  (7.59 GiB)
Server 2025 VHDX 11,686,379,520 bytes (10.88 GiB)
```

## 12. Unresolved blockers and next executable action

**Unresolved now (2026-12-03 00:56):**

- **Media is resolved:** the official ISO is present and verified (5,044,094,976 bytes; SHA-256 `3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325`) and attached to `NP-LAB-BASE`.
- **The VM exists but is Off:** `NP-LAB-BASE` is created, but Windows is not installed, it has never booted, and no `clean-os` checkpoint exists. **The lab is not ready.**
- **RAM:** free was 2.39 GB at creation and 2.06 GB at the final check, below the 2.5 GB start/install floor (observed 1.41–3.12 GB) (B-01c1). The VM was deliberately **not started**.
- **Storage:** D: has 57.73–57.95 GiB free after ISO+VM files, 0.05–0.27 GiB below the 58 GiB provisioning floor; marginal for checkpoints/updates and additional clones (B-01c2). The existing VHDX is only 4 MB allocated.
- **Host-level privilege:** the UAC-filtered token successfully created the VM through Hyper-V Administrators, but `DISM`/feature/firewall changes still fail with **error 740** (B-01b). No UAC bypass was used.
- **Network:** API is loopback-only (`127.0.0.1:8080`); Default Switch host address is `172.28.128.1/20`; no NetPlus inbound rule (B-01d).
- **Licensing/authorization:** evaluation/trial terms still require explicit owner acceptance; no activation or session-limit bypass (B-01f/B-01g).
- **Other:** Windows Sandbox is disabled and unsuitable (B-01e); `Setup-TSplus-2FA.exe` is a 976-byte HTML error page (B-01i).

**Next executable action (human):**

1. Obtain owner authorization and accept the Windows evaluation/TSplus trial terms; record it. Do not treat the VM as a security boundary for untrusted binaries.
2. Close memory-heavy applications until free RAM is at least 2.5 GB (3.5 GB preferred). Optionally free ~1 GiB on D: to clear the marginal storage warning.
3. Run preflight with the ISO/hash; it should report `READY` once RAM/disk are fixed:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1 `
     -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso `
     -IsoSha256 3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325
   ```
4. Start the existing VM and install Windows Server 2022 Evaluation with Desktop Experience:
   ```powershell
   Start-VM -Name NP-LAB-BASE
   ```
   The DVD is first in boot order. Activate within 10 days, install updates/integration services, set a lab-only administrator password, shut down, and take `clean-os`:
   ```powershell
   Checkpoint-VM -Name NP-LAB-BASE -SnapshotName clean-os
   ```
5. After `clean-os`, run `prepare-reference-analysis.ps1 -Confirm` and `prepare-isolation-tests.ps1 -Confirm`. For the NetPlus agent, an elevated human must bind the API to `172.28.128.1`/`0.0.0.0` and restrict inbound TCP 8080 to `172.28.128.0/20`, or run the control plane inside the guest. Never expose it to Wi-Fi/public networks.

**Do not mark B-01 complete** until a real VM has booted Windows, executed the TSplus workflows and produced recorded evidence. A created-but-unbooted VM is not runtime evidence; `New-VM` success under Hyper-V Administrators is not OS isolation or parity evidence.
