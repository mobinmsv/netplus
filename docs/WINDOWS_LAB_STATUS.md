# Windows lab status — verified capability and blockers

Captured: **2026-12-02 17:03 +03:30 (Asia/Tehran)**
Scope: this workstation (`MOBIN`), read-only investigation.
Related: `.project-state/BLOCKERS.md` (B-01), `docs/ENVIRONMENT.md`, `research/reports/TSPLUS_WORKFLOWS.md`, `docs/LICENSING_REQUIREMENTS.md`.

## 1. Executive verdict

**Hyper-V is installed, enabled and manageable. Hyper-V is not the blocker.**

The current process is a UAC-filtered token that is a member of **Hyper-V Administrators** but not an elevated administrator. In that token:

- `Get-VM`, `Get-VMSwitch` and `Get-VMHost` work.
- `Get-WindowsOptionalFeature` and `DISM /Online` fail with **error 740** (`The requested operation requires elevation`).
- No VM exists; there are two internal switches (`Default Switch`, `WSL`) and no external switch.

The lab cannot be provisioned yet because:

1. **No Windows installation media exists on this host.** The only ISO is an Arch Linux ISO. B-01 remains **BLOCKED** until an official Windows Server/Windows 11 evaluation ISO is downloaded manually.
2. **Free physical RAM is below a safe floor.** The host has 7.93 GB total and only 0.66–1.76 GB free during checks; a 3 GB guest cannot be started reliably until memory-heavy applications are closed.
3. **Host-level changes need human elevation.** Enabling optional features, adding a firewall rule, creating an external switch or opening the API to the Default Switch cannot be done by this filtered token.
4. **The API is loopback-only.** `127.0.0.1:8080`; a guest on the Default Switch cannot reach it without a deliberate bind/firewall change.
5. **Windows Sandbox is disabled and is not a viable substitute** for a persistent TSplus/NetPlus lab.

No VM, switch, ISO, service, firewall rule or Windows feature was created, started, stopped, changed or deleted during this investigation. No ISO was downloaded. No reboot occurred.

## 2. Quick status

| Area | Status | Evidence |
|---|---|---|
| Hyper-V platform | **READY** | `Microsoft-Hyper-V-All=Enabled`; `vmms=Running`; `Get-VMHost` succeeds |
| Hyper-V VM management | **READY** | Current token has `S-1-5-32-578` (Hyper-V Administrators); `Get-VM` returns 0 VMs without access errors |
| Windows installation media | **BLOCKED** | No Windows ISO; only `D:\Downloads\archlinux-2026.08.01-x86_64.iso` |
| VM creation | **BLOCKED** | Media absent and free RAM below 2.5 GB floor |
| Host feature/firewall changes | **BLOCKED (privilege)** | UAC-filtered token; `Get-WindowsOptionalFeature`/DISM error 740 |
| Windows Sandbox | **NOT VIABLE** | Feature `Containers-DisposableClientVM=Disabled`; `WindowsSandbox.exe` absent; disposable/single-instance |
| NetPlus VM agent connectivity | **BLOCKED (config)** | API listens only on `127.0.0.1:8080`; no NetPlus inbound firewall rule |
| TSplus runtime analysis | **BLOCKED** | No VM/Windows media; trial execution not authorized |
| Performance baseline | **BLOCKED / CONSTRAINED** | 8 GB RAM, 2C/4T, VM storage would be on a spinning HDD |
| Licensing | **POLICY GATE** | Evaluation/trial terms must be accepted; no activation or session-limit bypass |

Legend: **READY** = verified usable; **BLOCKED** = cannot proceed without an external action; **CONSTRAINED** = possible but materially limited; **NOT VIABLE** = technically unsuitable for this purpose; **POLICY GATE** = requires explicit authorization/terms.

## 3. Verified host facts

| Item | Verified value |
|---|---|
| Computer / domain | `MOBIN` / `WORKGROUP` |
| OS | Microsoft Windows 11 Pro, version `10.0.22000`, build `22000` (21H2), 64-bit |
| CPU | Intel Core i5-3360M @ 2.80 GHz, 2 cores / 4 logical processors |
| RAM | 7.93 GB total visible; **0.66–1.76 GB free** during checks; commit free 5.42 GB |
| Hypervisor present | `True` (`Win32_ComputerSystem.HypervisorPresent`) |
| Hyper-V summary | `systeminfo`: “A hypervisor has been detected. Features required for Hyper-V will not be displayed.” |
| C: | SSD (KODAK X150 240GB), 223 GB NTFS, **17.4 GB free** |
| D: | HDD (HGST HCC545050A7E380), 390.6 GB NTFS, **65.7 GB free** |
| E: | CD-ROM, no media |
| TPM | PnP device `Trusted Platform Module 1.2`; `Win32_Tpm` query **Access denied**; Secure Boot query **Access denied** |
| Network | Wi-Fi `192.168.1.129/24` (104 Mbps); Default Switch `172.29.0.1/20`; WSL `172.22.48.1`; ICS `SharedAccess=Running` |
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

The default VM/VHD paths are on **C:**, which has only 17.4 GB free. The lab scripts therefore pass explicit paths under `D:\NetPlusLab` and do **not** change host-wide Hyper-V defaults.

### 4.3 VMs and switches

```
VMCount=0
Switches=Default Switch:Internal; WSL:Internal
```

- `Default Switch`: Internal, `AllowManagementOS=True`, host address `172.29.0.1/20`. This is the existing NAT path; **do not create or reconfigure switches**.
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

This is why `Get-VM`/`Get-VMHost` work while feature/DISM queries fail with 740. An interactive human can approve UAC, but automation must not assume elevation or silently prompt. The lab scripts never attempt elevation.

### 4.5 Windows Sandbox

- Feature `Containers-DisposableClientVM` is **Disabled**; `C:\Windows\System32\WindowsSandbox.exe` is absent.
- Enabling it requires an elevated administrator and a reboot. It is not enabled by the lab scripts.
- Microsoft documents Windows Sandbox as a **disposable, single-instance** environment; closing it deletes its state. On Windows 11 21H2 (this host), the later 22H2 restart-persistence improvement is not available.
- It is unsuitable for a persistent TSplus install (which may require reboot), a persistent NetPlus agent, multi-day workflow evidence, snapshots, or a controlled internal network. It is **not** a substitute for the Hyper-V VM in this lab.

### 4.6 Windows 11 guest caveat

The host TPM is **1.2**, but Microsoft’s Windows 11 VM requirements state that a Hyper-V **virtual TPM 2.0 is emulated in the guest independently of the host TPM’s presence or version**; a Windows 11 VM also needs generation 2, Secure Boot, 2+ vCPUs, 4+ GB RAM and 64+ GB storage.

That makes a Windows 11 guest technically possible with vTPM, but not practical here:

- D: has 65.7 GB free, barely above the 64 GB minimum before the ISO, updates and checkpoints.
- The Windows 11 Enterprise evaluation page says activation/Microsoft-account sign-in is required in its setup flow.
- The host Hyper-V is from Windows 11 21H2, an old release.

**Recommendation: use Windows Server 2022 evaluation (Desktop Experience) for the lab**, not a Windows 11 client guest.

## 5. Media inventory

### 5.1 What exists locally

| File | Size | Status |
|---|---|---|
| `D:\Downloads\archlinux-2026.08.01-x86_64.iso` | 1.49 GB | Linux ISO; **not usable** for this Windows lab |
| `C:\Program Files\WSL\system.vhd` | 0.71 GB | WSL system disk; not installation media |
| Windows Server / Windows 11 ISO | — | **None found** |
| VHDX/VHD installation media | — | **None found** |

The search covered `C:\` and `D:\` (depth-limited), `D:\Downloads`, `D:\ISOs`, the user Downloads folder, `C:\Users\Public\Downloads`, the Hyper-V default directories and the repository research folder. Only the Arch Linux ISO and the WSL VHD were found.

### 5.2 TSplus bootstrappers (reference only)

| File | Size | SHA-256 | Authenticode |
|---|---|---|---|
| `research/reference-products/Setup-TSplus.exe` | 4.99 MB | `B731212FE1151CFFB54489D780DF338874AADCCD98AC5642EAF1A65F4ED47BC7` | **Valid**, signer `CN=TSplus SAS` |
| `research/reference-products/Setup-TSplus-Security.exe` | 3.3 MB | `33E781EB5F1A4EE34E71E888A83EF9D04BD2D4471AE70368F566049E6E524897` | **Valid**, signer `CN=TSplus SAS` |
| `research/reference-products/Setup-TSplus-2FA.exe` | **976 bytes** | `59EF226E7FF4D91059C32A281F74CF5350C46D68B07E64EB5DEF33BE221CEBBD` | `UnknownError` |

`Setup-TSplus-2FA.exe` is a **976-byte HTML error page**, not an executable. It must not be used or described as a valid 2FA installer. The Remote Access and Advanced Security bootstrappers are the verified artifacts; they are not distributed by this repository and were not executed.

### 5.3 Official Microsoft evaluation media (verified 2026-12-02)

Sizes were obtained with HTTP `HEAD` requests to the official `go.microsoft.com` links; no ISO was downloaded. Sizes are bytes and GiB.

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
- Server 2022 VHD: <https://go.microsoft.com/fwlink/p/?linkid=2195166&clcid=0x409&culture=en-us&country=us>
- Server 2025 ISO: <https://go.microsoft.com/fwlink/?linkid=2345730&clcid=0x409&culture=en-us&country=us>
- Server 2025 VHDX: <https://go.microsoft.com/fwlink/?linkid=2345826&clcid=0x409&culture=en-us&country=us>

Important licensing/accuracy notes:

- These are **evaluation** editions, not production licenses. They expire (180 days Server / 90 days Windows 11), require activation/terms compliance and must not be used to bypass licensing.
- The scripts never download media and never enter a product key or activation bypass.
- The evaluation pages do not expose a SHA-256 for the Server ISOs in the page text observed here. Record `Get-FileHash -Algorithm SHA256` locally and compare only against a hash obtained from Microsoft or a trusted Microsoft channel; do not trust third-party mirrors or invented hashes.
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

Current D: free space: **65.7 GB** (observed range 65.7–66.4 GB).

A conservative single-VM budget:

| Item | Approx. |
|---|---|
| Server 2022 eval ISO | 4.70 GiB |
| 50 GB dynamic VHDX (initial allocation much smaller) | grows toward 50 GB |
| Windows updates / page file / TSplus / agent | 10–20 GB |
| Checkpoints (`clean-os`, `pre-tsplus`, `tsplus-installed`) | 5–15 GB depending on churn |
| Headroom | keep at least 5 GB free |

D: can hold **one** such VM, not two comfortable concurrent clones plus checkpoints. A 50 GB dynamic VHDX is the recommended maximum; do not create an 80 GB fixed disk. The lab scripts default to 50 GB and fail closed below 60 GB free for the base provisioning step.

C: has only 17.4 GB free and is the Hyper-V default path. Do not put the lab VM on C:. The scripts pass explicit D: paths and do not change Hyper-V host defaults.

### 6.2 Memory budget

- Total: 7.93 GB; free during checks: 0.66–1.76 GB.
- A 3 GB guest with 2 GB minimum/4 GB maximum dynamic memory is feasible only after closing Chrome, OpenCode, WSL/`vmmemWSL` and other large processes.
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
| Default Switch host address | `172.29.0.1/20`, Internal, ICS `SharedAccess` running |
| WSL switch | `172.22.48.1`, Internal |
| External switch | None |
| API listener | `127.0.0.1:8080`, PID 14776 (`node`) |
| API config default | `HOST=127.0.0.1`, `PORT=8080` |
| NetPlus inbound firewall rule | None found |
| Firewall profiles | Domain/Private/Public enabled; inbound default `NotConfigured` (Windows default block) |

A VM agent on the Default Switch can reach `172.29.0.1` (the host vEthernet), but **not** `127.0.0.1` on the host. The current control plane is therefore unreachable from a guest.

A human operator must choose one of these, with explicit approval:

1. **Bind the API to the Default Switch host address or all interfaces** (`HOST=172.29.0.1` or `HOST=0.0.0.0`), restart the API, and add an inbound rule restricted to the Default Switch subnet. `HOST=172.29.0.1` is narrower but the address can change after a host reboot; re-check it.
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
  -RemoteAddress 172.29.0.0/20 -Profile Private
```

Agent command template for the guest (after the control plane is reachable):

```powershell
pnpm --filter @netplus/host-agent start -- `
  --server http://172.29.0.1:8080 `
  --token <ONE_TIME_TOKEN> `
  --name NP-LAB-NETPLUS `
  --config C:\NetPlus\agent.json `
  --allow-http
```

`--allow-http` is required because `172.29.0.1` is not localhost and the agent refuses plain HTTP to non-local servers without it. Use it **only** on the private Default Switch lab; use HTTPS outside the lab. Never paste the one-time token into logs, chat or committed files.

## 8. Blocker classification

B-01 remains **BLOCKED**. The root cause is no longer accurately described as “Hyper-V is present but no VM exists.” The precise sub-blockers are:

| ID | Classification | Status | Evidence / impact | Required action |
|---|---|---|---|---|
| **B-01a** | **BLOCKED — external media** | Hard blocker for VM creation | No Windows Server/11 ISO; only Arch Linux ISO. `provision.ps1` refuses. | Operator downloads official evaluation ISO manually (recommended Server 2022, 4.70 GiB), verifies hash/signature, places it under `D:\NetPlusLab\media`. |
| **B-01b** | **BLOCKED — privilege** | Blocks host-level changes | Current token is UAC-filtered; `Get-WindowsOptionalFeature`/DISM error 740; no firewall/feature changes possible. Hyper-V VM management itself works. | A human approves UAC and runs the specific host-level action. Scripts never auto-elevate. |
| **B-01c** | **CONSTRAINED — resources** | Blocks comfortable provisioning and credible benchmarks | 7.93 GB RAM, 0.66–1.76 GB free; D: 65.7 GB on HDD; C: 17.4 GB free. | Close Chrome/OpenCode/WSL; run one 3 GB guest at a time; 50 GB dynamic VHDX; label evidence as HDD/8 GB functional only. |
| **B-01d** | **BLOCKED — network/config** | Blocks NetPlus VM-agent end-to-end test | API only `127.0.0.1:8080`; no NetPlus inbound firewall rule; Default Switch is NAT. | Bind API to `172.29.0.1`/`0.0.0.0` and add restricted firewall rule, or run control plane inside the VM. Human elevation. |
| **B-01e** | **NOT VIABLE — Windows Sandbox** | Not a lab path | Sandbox feature disabled; executable absent; disposable/single-instance; 21H2 host. | Do not enable/use as a TSplus lab; use the Hyper-V VM. |
| **B-01f** | **POLICY GATE — licensing/authorization** | Must be accepted before execution | Windows evaluation 180/90 days + activation; TSplus trial 15 days/5 users; RDS CALs for multi-user; no bypass. | Owner/operator explicitly accepts evaluation/trial terms and records authorization. No activation or session-limit bypass. |
| **B-01g** | **RISK — production workstation** | Needs explicit owner approval | This is the user's HP EliteBook with personal data/apps, not a dedicated lab host. | Obtain owner authorization; snapshot/backup; do not treat as an isolated security boundary; do not run untrusted binaries outside the VM. |
| **B-01h** | **NOT RECOMMENDED — Windows 11 guest** | Constraint, not the chosen path | Host TPM 1.2; Windows 11 needs vTPM 2.0 (emulated independently per Microsoft), 64 GB, 4 GB RAM, 2 vCPU, MSA flow; D: barely fits. | Use Windows Server 2022 eval; only test Windows 11 guest after a separate vTPM/disk check. |
| **B-01i** | **BLOCKED — invalid 2FA artifact** | Blocks 2FA runtime analysis only | `Setup-TSplus-2FA.exe` is a 976-byte HTML error page, not an installer. | Obtain the official 2FA bootstrapper and verify its signature/hash before any analysis. |

**Overall status:** `B-01 = BLOCKED`. Do not mark TSplus runtime analysis, RDP/printing/OS-isolation tests or performance parity complete until a real VM executes the workflows and evidence is recorded.

## 9. Safe lab scripts

All scripts are under `scripts/lab/`. They are idempotent, use only the `NP-LAB-` prefix, confine paths to `LabRoot`, never touch non-lab VMs, and never download media/install features/change firewall rules.

| Script | Mutates? | Requires `-Confirm`? | Purpose |
|---|---|---|---|
| `preflight.ps1` | **No** (read-only) | No (safe read-only exception) | Reports Hyper-V, token, RAM, disk, media, Sandbox and API reachability; exits 0/2. |
| `provision.ps1` | Yes: creates LabRoot dirs, dynamic VHDX, base VM | **Yes** | Creates `NP-LAB-BASE`, attaches ISO, configures 2 vCPU/3 GB/50 GB/Default Switch. Does not start unless `-Start`. |
| `provision-reference.ps1` | Yes: differencing VHDX, clone, checkpoint | **Yes** | Verifies TSplus SHA-256 + Authenticode, clones base to `NP-LAB-REFERENCE`, creates `pre-tsplus`. Does not execute the installer. |
| `provision-netplus.ps1` | Yes: differencing VHDX, clone, checkpoint | **Yes** | Clones base to `NP-LAB-NETPLUS`, creates `pre-agent`. Does not create tokens or install Node/agent. |
| `reset-lab.ps1` | Only with explicit action switches | **Yes for destructive actions** | Prints a plan by default; deletes only `NP-LAB-` VMs/paths under `LabRoot` with `-DeleteVMs`/`-DeleteFiles`/`-DeleteMedia`. |
| `_common.ps1` | No | n/a | Shared read-only helpers and prerequisite report. |

### 9.1 Safety behavior

- `-Confirm` is checked **before** any directory, VHDX, VM or checkpoint operation. Without it, mutating scripts exit 2 with no changes.
- `provision.ps1` runs the full preflight and refuses before creating directories if any blocker exists.
- `reset-lab.ps1` defaults to a read-only plan. It requires `-Confirm` plus a specific action switch; running VMs are skipped unless `-Force`.
- Path checks reject drive roots and system directories; reset refuses to delete any VM whose config/VHD path is outside `LabRoot`.
- No `Enable-WindowsOptionalFeature`, `New-NetFirewallRule`, `Set-NetFirewallRule`, `Start-Service`, `Stop-Service`, `New-VMSwitch` or download command exists in the scripts.
- No product key, activation bypass, trial-reset, `termsrv.dll` patch or RDS licensing bypass exists.
- `provision-reference.ps1` refuses a TSplus installer unless SHA-256 and Authenticode (`CN=TSplus SAS`) match.
- Scripts do not store secrets. The agent enrollment token is always a manual `<ONE_TIME_TOKEN>` placeholder.

### 9.2 Usage

```powershell
# Read-only preflight (no confirmation required)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1

# JSON for automation/evidence
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1 -Json

# Create the base VM after downloading official media and freeing memory
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision.ps1 `
  -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso -Confirm

# Create the TSplus reference clone (base must be installed and Off)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision-reference.ps1 -Confirm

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
| PowerShell parser on all 6 `.ps1` files | All **OK** |
| `preflight.ps1` | Exit **2**; 2 blockers (RAM floor, no Windows ISO), 5 warnings; no changes |
| `preflight.ps1 -Json` | Valid JSON; `Ready=False`, `Blockers=2`, `Checks=22` |
| `provision.ps1` without `-Confirm` | Exit **2**, refusal message; `D:\NetPlusLab` absent |
| `provision.ps1 -Confirm` with no ISO | Exit **2** after preflight; `D:\NetPlusLab` absent |
| `provision-reference.ps1` / `provision-netplus.ps1` without `-Confirm` | Exit **2**, refusal message; no changes |
| `reset-lab.ps1` (no actions) | Exit **0**, read-only plan; no VMs |
| `reset-lab.ps1 -DeleteVMs` without `-Confirm` | Exit **2**, refusal; no changes |
| `preflight.ps1 -IsoPath <Arch ISO>` | Exit **2**, blocks non-Windows ISO |
| `preflight.ps1 -RequireElevation` | Exit **2**, blocks on missing elevated token |

No test created `D:\NetPlusLab`, a VHDX, a VM, a switch, a firewall rule, a service change or a Windows feature change.

## 10. Manual prerequisites and runbook

Do these in order. Do not skip the authorization/licensing gate.

1. **Authorize the lab.** Obtain explicit owner approval to run Windows evaluation and the TSplus trial on this workstation, knowing it is a production/personal host. Record the approval. Do not treat the VM as a security boundary for untrusted software.
2. **Free memory.** Close Chrome, OpenCode, WSL/`vmmemWSL` and other large processes until `preflight.ps1` reports at least 2.5 GB free (3.5 GB preferred). Current free is 0.66–1.76 GB.
3. **Download Windows Server 2022 evaluation ISO manually.** Use the official Microsoft Evaluation Center page (4.70 GiB, 180-day evaluation). Place it at:
   `D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso`.
   The scripts never download it. Record:
   ```powershell
   Get-FileHash -LiteralPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso -Algorithm SHA256
   ```
   Compare only with a hash from Microsoft/trusted Microsoft channels. Do not use third-party mirrors or an invented hash.
4. **Check disk.** Keep at least 60 GB free on D: (currently 65.7 GB). The base VHDX is 50 GB dynamic; checkpoints/updates grow it. Do not use C: (17.4 GB free).
5. **Run preflight.** Expect `READY` after media and memory are fixed. Optional: `-HashMedia` or `-IsoSha256`.
6. **Create the base VM.** Run `provision.ps1 -IsoPath ... -Confirm`. It creates but does not start the VM. Start it manually, install **Windows Server 2022 Evaluation with Desktop Experience**, activate over the internet within 10 days, install integration services/updates, set a lab-only administrator password, shut down, and take a checkpoint named `clean-os`.
7. **Create the reference VM.** Run `provision-reference.ps1 -Confirm`. It verifies the signed TSplus Remote Access bootstrapper and creates `NP-LAB-REFERENCE` plus `pre-tsplus`. Install TSplus manually inside the guest under the official trial terms (15 days, max 5 users), reboot if required, then take `tsplus-installed`.
8. **Create the NetPlus VM.** Fix the API/firewall reachability with a human elevated session (or run the control plane in the guest), then run `provision-netplus.ps1 -Confirm`. Install Node.js 22 LTS, copy/build the agent, create a one-time host token in Admin → Hosts, and run the agent with `--allow-http` on the private Default Switch only.
9. **Execute the workflows.** Use `research/reports/TSPLUS_WORKFLOWS.md` W-01..W-10 in the reference VM. Capture screenshots, ports, services, errors and exact commands. Do not claim parity/performance until the evidence exists.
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
RAM_TotalGB=7.93 RAM_FreeGB=0.66..1.76
Drive=C: FreeGB=17.4 SizeGB=223 FS=NTFS
Drive=D: FreeGB=65.7 SizeGB=390.6 FS=NTFS
HypervisorPresent=True
Feature=Microsoft-Hyper-V-All State=1
Feature=Microsoft-Hyper-V-Hypervisor State=1
Feature=Microsoft-Hyper-V-Management-PowerShell State=1
Feature=VirtualMachinePlatform State=1
Feature=Containers-DisposableClientVM State=2
vmms=Running vmcompute=Running
VMCount=0
Switches=Default Switch:Internal; WSL:Internal
VMHostPath=C:\ProgramData\Microsoft\Windows\Hyper-V
VHDPath=C:\ProgramData\Microsoft\Windows\Virtual Hard Disks
User=MOBIN\khattesabz Elevated=False
Token Hyper-V Administrators SID=True; Token Administrators SID=False; account listed in Administrators=True
TPM=Trusted Platform Module 1.2
ISO=D:\Downloads\archlinux-2026.08.01-x86_64.iso SizeGB=1.49
Listener=127.0.0.1:8080 PID=14776
```

Evaluation media HEAD results:

```text
Server 2022 ISO   5,044,094,976 bytes  (4.70 GiB)
Server 2022 VHD  10,208,214,528 bytes  (9.51 GiB)
Server 2025 ISO   8,152,356,864 bytes  (7.59 GiB)
Server 2025 VHDX 11,686,379,520 bytes (10.88 GiB)
```

## 12. Unresolved blockers and next executable action

**Unresolved now:**

- No Windows Server/Windows 11 installation ISO (B-01a). Hard blocker.
- No explicit authorization to run the TSplus trial on this production/personal host (B-01f/B-01g).
- Free RAM below the 2.5 GB provisioning floor (B-01c).
- No elevated token for feature/firewall/external-switch changes (B-01b).
- API loopback-only; no NetPlus inbound firewall rule (B-01d).
- VM storage would be on an HDD; no credible performance baseline (B-01c).
- Windows Sandbox disabled and unsuitable (B-01e).
- `Setup-TSplus-2FA.exe` is an HTML error page, not an installer (B-01i).

**Next executable action (human):**

1. Obtain owner authorization and accept the evaluation/trial terms.
2. Close memory-heavy applications.
3. Manually download the official **Windows Server 2022 evaluation ISO** (4.70 GiB) and place it at `D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso`; record its SHA-256.
4. Run `scripts\lab\preflight.ps1`; it must report `READY`.
5. Run `scripts\lab\provision.ps1 -IsoPath ... -Confirm`; then install Windows Server evaluation manually and take `clean-os`.

**Do not mark B-01 complete** until a real VM has executed the TSplus workflows and evidence is recorded. Hyper-V availability alone is not runtime evidence.
