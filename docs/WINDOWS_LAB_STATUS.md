# Windows lab status — verified capability and blockers

Captured: **2026-12-05 ~09:00 +03:30 (Asia/Tehran)**

Scope: this workstation (`MOBIN`), the existing Hyper-V VM `NP-LAB-BASE`, and the official Windows Server 2022 Evaluation media.

Supersedes the 2026-12-03 snapshot; git history retains that earlier detailed pass.
Related: `.project-state/BLOCKERS.md` (B-01), `docs/ENVIRONMENT.md`, `research/reports/TSPLUS_WORKFLOWS.md`, `docs/LICENSING_REQUIREMENTS.md`, `docs/PARITY_ROADMAP.md` (P-006/P-020/P-023).

## 0a. Update 2026-12-07 — lab booted, RDS-ready, two sessions shown (evaluation grace only)

This **supersedes the "never booted / not usable" verdict in §0 below.**

- The offline WIM apply had already completed on 2026-12-05 (`PREPARE_WIM_EXIT=0`, index 2, VHDX 8.57 GB allocated) and a `pre-first-boot-2026-12-05` checkpoint existed; the §0 text that says Windows is not installed is stale.
- On 2026-12-07 the VM was started with **2 GB** startup memory (dynamic 1.5–3 GB). First logon installed `RDS-RD-Server`, rebooted once, and stage 2 wrote `C:\NetPlusLab\READY.txt` and `lab-state.json` (`ok=true`, `rdsFeature=Installed`, WinRM Running, IP `172.27.40.44`).
- **Two concurrent independent RDP sessions** were established from the host and captured with `qwinsta`:
  - `rdp-tcp#0 labuser1 2 Active`
  - `rdp-tcp#1 labuser2 3 Active`
  - the RDS grace registry key appeared on the first session (`graceKeyPresent=True`).
  - Evidence (git-ignored): `.data/windows-lab/evidence/rds-two-sessions-2026-12-07.txt`.
- A `clean-os` checkpoint was created 2026-12-07 03:35 with the RDS role, WinRM and two lab users.
- **This is evaluation-grade only.** Windows Server 2022 Eval (`status=1`, ~180-day grace, no product key), RDS in grace, **no CALs**. Per `AGENTS.md` this must never be reported as VERIFIED multi-user parity; it is lab `TESTED (eval grace)`.
- Still missing for parity: RDS CALs / production licensing, an RDS deployment (connection broker) rather than a single standalone host, and per-user application isolation.
- **Phase 2 lab pass (2026-12-07):** AppLocker was enforced in the VM with a path-rule policy; as standard user `labuser1` the allowed binary ran and the denied binary was blocked (task result 1260, event 8004); the previous policy was restored and the denied binary ran after reboot. Standard-user separation was also measured: `labuser1`/`labuser2` are non-admin, medium integrity, lack dangerous privileges, and cannot read/write/delete each other's profile or write to System32. Full details and honest limits: `docs/PHASE2_ISOLATION_ACCEPTANCE.md`. The VM was restored to `clean-os` and left **Off**; the batch-right/AppLocker changes were discarded. Still evaluation-grade, no CALs.

## 0. Current verdict

**The media is verified and the offline image is prepared on paper, but the lab is still not usable.**

- `NP-LAB-BASE` exists, is **Off**, and has **never booted**. Windows is **not installed**; there is **no `clean-os` checkpoint** and **no RDS role**.
- The official Server 2022 Evaluation ISO is present, is exactly **5,044,094,976 bytes**, and its independently recomputed **SHA-256 matches** the verification record: `3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325`.
- `install.wim` contains **4 images**. The selected lab image is **index 2 = Windows Server 2022 Standard Evaluation (Desktop Experience)**.
- The **elevated** run confirmed the VHDX path works: `Mount-VHD` on `D:\NetPlusLab\vhdx\NP-LAB-BASE.vhdx` succeeds (**Attached=True**), and `vds` is running. However, `Mount-DiskImage` on the Server Eval ISO fails with **0x80070079** (“The semaphore timeout period has expired”) from both `D:\NetPlusLab\media` and a fresh copy on `C:`. This is not a disk-health or ISO-hash issue.
- To avoid ISO mounting entirely, `install.wim` was extracted with official 7-Zip 26.06 x64 (SHA-256 `9b697f65ecc2d9b0152f5ee96d72dde522a7827690349d9307935dacf40f42ec`, matching the GitHub asset digest) to `D:\NetPlusLab\media\wim\sources\install.wim` (**4,340,202,461 bytes**). Its WIM XML is **byte-identical** to the ISO's WIM metadata and reports the same four images.
- `prepare-image.ps1 -WimPath` and `provision.ps1 -WimPath` now support this fallback. WIM mode does **not** mount or verify/eject the ISO; it requires a recorded SHA-256 metadata file beside the WIM, then partitions, applies, runs bcdboot and injects the unattend/first-logon scripts. The metadata is recorded at `install.wim.metadata.json`; its WIM SHA-256 is **`E073FE38D47D9832608EC4DFF061CD5358F3924650DCD5C1B13456ABC34EAAC9`**, independently recomputed and matching.
- The VM was **not started**: free physical RAM was **0.45 GB** at the offline preflight, **2.39 GB** at the earlier final state check, and **1.77 GB** at the WIM-state check — still below the **2.5 GB operational floor**, and other agents are building/testing on this host.
- No host-wide Hyper-V, switch, firewall, service, feature or licensing change was made. No activation or CAL bypass was attempted or is planned.

**Overall status: `B-01 = BLOCKED`.** The WIM metadata blocker is resolved (recorded and independently hash-matching). The immediate blocker is now the **elevated WIM-mode apply**; the next is **RAM for first boot**. The ISO path itself is blocked by `0x80070079`, so use the extracted WIM. Media and artifacts are otherwise ready.

## 1. Verified host facts (2026-12-05)

| Item | Verified value |
|---|---|
| Computer / OS | `MOBIN`; Microsoft Windows 11 Pro `10.0.22000` build `22000`, 64-bit |
| CPU | Intel Core i5-3360M, 2 cores / 4 logical processors |
| RAM | 7.93 GB total; **0.45 GB free** at the offline preflight; 0.8–2.39 GB during the pass; **1.77 GB** at the WIM-state check |
| C: | **6.29–10.38 GB free** (NTFS, SSD); the low end reflects a fresh ISO copy used to reproduce the `0x80070079` test. Do not delete it without owner approval. |
| D: | **41.97–45.87 GB free** (NTFS, HDD); the WIM extraction consumed ~4.3 GB. Lab root `D:\NetPlusLab`. |
| Hyper-V | `Microsoft-Hyper-V-All` Enabled; `vmms`, `vmcompute`, `hvhost` Running; `Get-VMHost` succeeds |
| VM management token | `MOBIN\khattesabz`; **Elevated=False**; token Administrators=False; token **Hyper-V Administrators=True** |
| Host feature/firewall/DISM | **Blocked (error 740)** under the filtered token |
| Virtual Disk Service (`vds`) | **Running during the elevated follow-up; Stopped at the final WIM-state check** (not started by these scripts). Elevated ISO `Mount-DiskImage` still fails `0x80070079`; elevated `Mount-VHD` on the lab VHDX succeeds. |
| Switches | `Default Switch:Internal` host address **172.29.144.1** (dynamic); `WSL:Internal` 172.22.48.1; no external switch |
| Windows Sandbox | Feature `Containers-DisposableClientVM=Disabled`; `WindowsSandbox.exe` absent; not viable for a persistent lab |
| Code-signing certificates | **0** in `Cert:\CurrentUser\My` and `Cert:\LocalMachine\My` (CodeSigningCert) |
| TCP 8080 | No listener at capture; when running, the API default is loopback-only; no NetPlus inbound rule |
| Lab VMs | **1**: `NP-LAB-BASE` (Off); no reference/isolation/NetPlus VM |

## 2. Existing VM and disk

> Historical pre-boot snapshot (2026-12-05). The VM has since been booted, RDS installed and `clean-os` created; see §0a. Do not use this table as the current state.

| Item | Verified value |
|---|---|
| VM | `NP-LAB-BASE`; **Off**; generation 2; 2 vCPU |
| Memory | Startup **3 GB**; minimum **2 GB**; maximum **3 GB**; dynamic memory enabled |
| VM config path | `D:\NetPlusLab\vms\NP-LAB-BASE` |
| VHDX | `D:\NetPlusLab\vhdx\NP-LAB-BASE.vhdx`; **50 GB virtual**, dynamic VHDX; **4,194,304 bytes** allocated on disk |
| DVD | `D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso` attached at SCSI 0/1; current boot order is **DVD → HDD (SCSI 0/0) → Network**. The worker sets HDD first in both modes; it ejects the ISO only in ISO mode (WIM mode leaves the ISO attached by design). |
| Firmware | Secure Boot **On**, `MicrosoftWindows` template |
| Checkpoints | **None** (`clean-os` does not exist) |
| Windows installation | **Not installed / never booted** |

## 3. Media verification and WIM index selection

| Item | Value |
|---|---|
| Product | Windows Server 2022 Evaluation, Desktop Experience, en-us |
| Local ISO | `D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso` |
| Exact size | **5,044,094,976 bytes** |
| SHA-256 (recomputed) | **`3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325`** |
| Verification record | `.verification.json` beside the ISO; size and SHA-256 match the recomputed hash |
| `install.wim` | 4,340,202,461 bytes; header reports **4 images** |
| Index 1 | Windows Server 2022 Standard Evaluation (Server Core) |
| **Index 2** | **Windows Server 2022 Standard Evaluation (Desktop Experience) — selected** |
| Index 3 | Windows Server 2022 Datacenter Evaluation (Server Core) |
| Index 4 | Windows Server 2022 Datacenter Evaluation (Desktop Experience) |
| Licensing | 180-day evaluation; activate over the internet within 10 days. No product key, activation bypass or trial reset. |

Why the WIM XML was read directly: `DISM /Get-WimInfo` is elevation-gated on this host (**error 740**). The install.wim header and its UTF-16 XML resource were read read-only from the ISO at the WIM’s known offset; the resulting names are recorded above and in `.data/windows-lab/install-wim.xml`. This is metadata inspection, not image application.

**Extracted WIM fallback (2026-12-05):** `D:\NetPlusLab\media\wim\sources\install.wim` is **4,340,202,461 bytes** with the same header and a WIM XML **byte-identical** to the ISO’s. This exists because elevated `Mount-DiskImage` on the ISO fails with `0x80070079` from both D: and C:. The required metadata is recorded at `install.wim.metadata.json`; its SHA-256 `E073FE38D47D9832608EC4DFF061CD5358F3924650DCD5C1B13456ABC34EAAC9` was independently recomputed and matches.

## 4. Blocker classification (precise)

| ID | Class | Status | Evidence / impact | Required action |
|---|---|---|---|---|
| **LAB-B01** | **ISO mount path — 0x80070079** | **BLOCKED (workaround ready)** | Elevated `Mount-VHD` on the lab VHDX succeeds (Attached=True); elevated `Mount-DiskImage` on the ISO fails **0x80070079** (“semaphore timeout”) from D: and a fresh C: copy; `vds` is Running. Not disk health; ISO hash is verified. | Do not retry ISO mounting. Use the extracted WIM with `-WimPath`; no ISO mount/eject is attempted in that mode. |
| **LAB-B10** | **WIM fallback metadata** | **RESOLVED** | `install.wim.metadata.json` and `install.wim.sha256` exist; WIM SHA-256 `E073FE38D47D9832608EC4DFF061CD5358F3924650DCD5C1B13456ABC34EAAC9` was independently recomputed and matches; bytes 4,340,202,461. | None. WIM mode can proceed elevated. |
| **LAB-B02** | **RAM — first boot / RDS install** | **BLOCKED** | 7.93 GB total; **0.45 GB free** at the offline preflight, **2.39 GB** at the earlier check and **1.77 GB** at the WIM-state check; still below the 2.5 GB operational floor; other agents are active. | Free RAM to ≥2.5 GB (3.5 GB preferred); stop other builds/tests; only then `Start-VM`. Offline WIM apply does not start the guest and is not gated by this floor, but it is I/O-heavy. |
| **LAB-B03** | **Storage — headroom** | **CONSTRAINED** | D: **41.97–45.87 GB free** (WIM extraction used ~4.3 GB); C: 6.29 GB free due to the fresh ISO test copy. Offline apply of the existing dynamic VHDX needs ~15–20 GB and passes a 20 GB prep floor; creating a new 50 GB VM plus checkpoints does **not** pass the 58 GB provisioning floor. | Do not create another 50 GB clone. Monitor D: before `clean-os`; keep ≥10 GB free. Do not delete the C: ISO copy without owner approval. |
| **LAB-B04** | **Licensing / authorization** | **POLICY GATE** | Server 2022 eval = 180 days, activate within 10 days; RDS Session Host grace is lab-only; production multi-user needs Windows Server licences and RDS CALs. No CALs are installed or claimed. | Owner explicitly accepts evaluation terms; use the normal activation UI; production CALs remain an external purchase. Never patch `termsrv.dll`, reset grace or bypass activation. |
| **LAB-B05** | **Network — guest control plane** | **BLOCKED (NetPlus agent E2E)** | API was not listening on 8080 at capture; its default is `127.0.0.1`. A guest on `Default Switch` cannot reach host loopback. The switch host address is dynamic (**172.29.144.1** now). | Human-elevated bind to the Default Switch host address (or 0.0.0.0) + an inbound rule restricted to the Default Switch subnet, or run the control plane inside the guest. Never expose 8080 to Wi-Fi/public. |
| **LAB-B06** | **Privilege — host features/firewall** | **BLOCKED** | `Get-WindowsOptionalFeature`/DISM → **740**; no host feature/firewall changes are possible in this token. | Human-elevated session only. The lab scripts never enable features or change host firewall rules. |
| **LAB-B07** | **Windows Sandbox** | **NOT VIABLE** | Feature Disabled; executable absent; disposable/single-instance; host build 22000. | Do not enable/use as a TSplus/NetPlus lab. Use the Hyper-V VM. |
| **LAB-B08** | **Code signing** | **BLOCKED (acceptance)** | 0 code-signing certificates; the existing installers are `NotSigned`. | CA-issued OV/EV certificate and RFC3161 timestamp; do not bypass SmartScreen. Self-signed is lab-only. |
| **LAB-B09** | **Clean snapshot / RDS acceptance** | **BLOCKED** | No OS, no RDS role, no `clean-os` checkpoint. | Complete LAB-B01/02 first, then first boot, RDS role, clean shutdown, `Checkpoint-VM -Name NP-LAB-BASE -SnapshotName clean-os`. |

## 5. What is ready now

- **Media**: official ISO present, size + SHA-256 verified; WIM edition index chosen.
- **Artifacts** (no secrets committed):
  - `scripts/lab/prepare-image.ps1` — elevated, fail-closed offline apply worker (GPT EFI/MSR/Windows, DISM apply, bcdboot, unattend, in-image first-logon scripts, HDD first). Supports ISO mode and **`-WimPath` WIM mode**: WIM mode does not mount/verify/eject the ISO, requires a recorded WIM SHA-256 metadata file, and records `source: "wim-extracted-from-verified-iso"` plus the WIM hash.
  - Extracted media: `D:\NetPlusLab\media\wim\sources\install.wim` is 4,340,202,461 bytes; its WIM XML is byte-identical to the ISO's and image_count=4. The metadata is recorded at `install.wim.metadata.json` and the WIM SHA-256 was independently verified.
  - `scripts/lab/image/unattend.xml.template` — en-US OOBE, EULA/privacy suppression, local Administrator password placeholder, `NP-LAB-RDS`, first-logon command.
  - `scripts/lab/image/first-logon.ps1` — enables WinRM/PowerShell remoting, installs `RDS-RD-Server` with management tools, records read-only licence/grace state, schedules stage 2, reboots once.
  - `scripts/lab/image/first-logon-stage2.ps1` — records post-reboot RDS/WinRM/network/grace state, writes `C:\NetPlusLab\lab-state.json` and `READY.txt`, removes the one-shot task.
  - `scripts/lab/preflight.ps1` — read-only; now reports offline-image readiness, base VHDX status, `clean-os` presence and ISO verification-record consistency; `-OfflineImagePrep` uses a 20 GB disk floor and requires elevation.
  - `provision.ps1` — existing VM creation, plus `-PrepareImage` delegation to the elevated worker, including `-WimPath` pass-through; refuses `-PrepareImage -Start`.
  - `provision-reference.ps1`, `provision-netplus.ps1` — still fail closed until a `clean-os` base exists; NetPlus clone now discovers the Default Switch host address instead of hard-coding a stale subnet.
  - `reset-lab.ps1` — read-only plan by default; destructive actions require `-Confirm` and explicit switches.
- **Verified refusal paths**: all scripts parse; the non-elevated `-PrepareImage` path (ISO or WIM) exits 2 before any mount/format/apply; no VM was started; no snapshot was created. `dism /Get-WimInfo` against the extracted WIM also returns 740 without elevation.

## 6. Exact manual prerequisites and runbook

Do these in order. Do not skip the authorization/licensing gate.

1. **Authorize the lab.** Owner accepts Windows Server evaluation terms and the fact that this is a personal/production workstation, not a security boundary for untrusted binaries. Record the approval.
2. **Free memory.** Close Chrome, OpenCode, WSL/`vmmemWSL` and other builds until `preflight.ps1` reports at least **2.5 GB free** (3.5 GB preferred). Do not start the VM while another agent is building/testing.
3. **Create the lab-only admin password file** (gitignored, never commit). In a normal PowerShell:
   ```powershell
   $p = Read-Host -AsSecureString 'Lab Administrator password (12+ chars)'
   [Net.NetworkCredential]::new('', $p).Password |
     Set-Content -LiteralPath .data\windows-lab\admin-password.txt -NoNewline
   ```
   Optionally stage `.data\windows-lab\lab-users.json` for two RDS test users:
   ```json
   [
     { "username": "npuser1", "password": "<12+ chars>", "groups": ["Remote Desktop Users"] },
     { "username": "npuser2", "password": "<12+ chars>", "groups": ["Remote Desktop Users"] }
   ]
   ```
   The same file is copied into the image by the worker; it is gitignored. Do not reuse real passwords.
4. **Run the read-only preflight** in a normal shell:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1 `
     -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1 `
     -OfflineImagePrep -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso
   ```
   The second run should report the elevation blocker (and RAM if still low). Do not work around it.
5. **Open an elevated PowerShell** (the human approves UAC) and run the **WIM-mode** apply. This avoids the elevated `Mount-DiskImage` failure (`0x80070079`). The WIM must have a recorded SHA-256 metadata file beside it:
   - canonical `install.wim.sha256.json` containing at least `{"sha256":"<64-hex>","bytes":4340202461}`;
   - also accepted: `install.wim.metadata.json`, `install.wim.verification.json` or `install.wim.sha256` with a 64-hex hash.
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\provision.ps1 `
     -Confirm -PrepareImage `
     -WimPath D:\NetPlusLab\media\wim\sources\install.wim
   ```
   Add `-VerifyHash` to recompute the 4.3 GB WIM hash instead of trusting the record (slower). Expected: selects index 2, mounts the VHDX, creates GPT EFI/MSR/Windows partitions, applies the WIM, runs `bcdboot`, writes `Windows\Panther\unattend.xml` and `C:\NetPlusLab\first-logon*.ps1`, sets the HDD first, writes `D:\NetPlusLab\logs\image-prepared.json`, and does **not** start the VM or mount/eject the ISO. If it fails, the exact error is in `D:\NetPlusLab\logs\`; do not fake success. If a previous elevated run was interrupted, inspect `Get-VHD`/`Get-DiskImage` and `Dismount-VHD`/`Dismount-DiskImage` the lab disk before retrying; never dismount a non-lab disk.
   - The ISO path is still the default and remains available, but is currently blocked by `Mount-DiskImage` `0x80070079` from both D: and C:. Do not retry it in a loop.
6. **Start only after the RAM floor is met**:
   ```powershell
   Start-VM -Name NP-LAB-BASE
   ```
   Connect with Hyper-V Manager/VMConnect. First logon runs `C:\NetPlusLab\first-logon.ps1`, installs `RDS-RD-Server`, records state, and reboots once. `RDS-Connection-Broker` is intentionally **not** installed: this is one standalone session host, not a multi-server RDS deployment.
7. **Confirm first-boot/RDS state** (VMConnect or PowerShell Direct):
   ```powershell
   Get-Content C:\NetPlusLab\lab-state.json
   Get-Content C:\NetPlusLab\READY.txt
   Get-WindowsFeature RDS-RD-Server
   ```
   A correct result has `rdsInstalled=true` and `READY.txt` present. `lab-state.json` records the Windows licence status/grace and whether the RDS grace key exists; it does not reset either. If it reports `pendingReboot=true`, reboot once more and re-check before snapshotting.
8. **Shut down cleanly and snapshot** (skip `Stop-VM` if already Off):
   ```powershell
   Stop-VM -Name NP-LAB-BASE
   Checkpoint-VM -Name NP-LAB-BASE -SnapshotName clean-os
   ```
   This is the baseline for `provision-reference.ps1`, `provision-netplus.ps1`, `prepare-isolation-tests.ps1` and `prepare-reference-analysis.ps1`.
9. **Restore the clean snapshot** (when a test dirties the lab):
   ```powershell
   Stop-VM -Name NP-LAB-BASE
   Restore-VMSnapshot -VMName NP-LAB-BASE -Name clean-os -Confirm:$false
   Start-VM -Name NP-LAB-BASE
   ```
   Restore only after confirming no other lab VM depends on the current state.
10. **NetPlus agent connectivity** requires the LAB-B05 change: bind the API to the Default Switch host address (or 0.0.0.0) and add an inbound rule restricted to the Default Switch subnet, or run the control plane inside the guest. Never expose 8080 to Wi-Fi/public.

## 7. Commands and results in this pass

```powershell
# Independent ISO integrity check (completed; ~20 min on this loaded HDD)
Get-FileHash -LiteralPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso -Algorithm SHA256
# SHA256 3E4FA6D8507B554856FC9CA6079CC402DF11A8B79344871669F0251535255325 (matches the verification JSON)

# WIM header/XML read-only extraction (no DISM, no mount)
# install.wim starts at ISO offset 453,578,752; XML resource is the last 12,222 bytes.
# Header: part=1 total=1 image_count=4; XML UTF-16LE.
# Index 2 = Windows Server 2022 Standard Evaluation (Desktop Experience) -> selected.

# Non-elevated VHD mount probe
Mount-VHD -Path D:\NetPlusLab\vhdx\NP-LAB-BASE.vhdx -ReadOnly
# ERROR: Failed to mount the virtual disk. 0x80070522 (required privilege not held)

# Non-elevated DISM probe
dism.exe /English /Get-WimInfo /WimFile:F:\sources\install.wim
# Error: 740  Elevated permissions are required to run DISM.

# Read-only preflight (final text run: RAM 0.8 GB < 2.5 GB; D: 45.61 GB < 58 GB provisioning floor)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1 `
  -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso
# -> RESULT: BLOCKED - 2 blocker(s), 5 warning(s); ISO size/verification record PASS

# Offline-image preflight (20 GB disk floor, requires elevation)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\lab\preflight.ps1 `
  -OfflineImagePrep -IsoPath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso
# -> RESULT: BLOCKED - 2 blocker(s): LAB-PRIV-002 (elevation) and LAB-RES-002 (RAM 0.45 GB);
#    D: PASS at the 20 GB prep floor.

# Refusal paths (all exit 2; no mount/format/apply/start)
scripts\lab\provision.ps1                                      # no -Confirm -> 2
scripts\lab\provision.ps1 -Confirm -PrepareImage -Start        # refuses -Start -> 2
scripts\lab\provision.ps1 -Confirm -PrepareImage               # non-elevated -> 2
scripts\lab\prepare-image.ps1 -Confirm                         # non-elevated -> 2
scripts\lab\provision-reference.ps1                            # no -Confirm -> 2
scripts\lab\provision-netplus.ps1                              # no -Confirm -> 2
scripts\lab\reset-lab.ps1                                      # read-only plan -> 0
scripts\lab\reset-lab.ps1 -DeleteVMs                           # no -Confirm -> 2
```

### 7.1 2026-12-05 elevated follow-up / WIM fallback

```powershell
# Elevated run (human-approved UAC), summarized from operator evidence:
Mount-VHD -Path D:\NetPlusLab\vhdx\NP-LAB-BASE.vhdx -Passthru
# -> success; Attached=True. VHDX path is not the problem.

Mount-DiskImage -ImagePath D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso
# -> 0x80070079: The semaphore timeout period has expired.
# -> Same failure from a fresh ISO copy on C:. vds is Running. Not a disk-health issue.

# Official 7-Zip 26.06 x64 (GitHub release; SHA-256 9b697f65...40f42ec matches the
# GitHub API asset digest) listed the UDF ISO and extracted sources\install.wim:
7z.exe x -y -oD:\NetPlusLab\media\wim D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso sources\install.wim
# -> D:\NetPlusLab\media\wim\sources\install.wim, 4,340,202,461 bytes.

# Read-only validation of the extracted WIM (no DISM, no ISO mount):
# magic MSWIM, header 208, image_count=4, XML 12,222 bytes UTF-16LE,
# XML byte-identical to the ISO's WIM XML. Index 2 = Standard Desktop Experience.

dism.exe /English /Get-WimInfo /WimFile:D:\NetPlusLab\media\wim\sources\install.wim
# -> Error: 740 without elevation; the elevated WIM apply uses Get-WindowsImage.

# WIM-mode refusal tests (all exit 2; no mount/format/apply/start):
scripts\lab\prepare-image.ps1 -WimPath D:\NetPlusLab\media\wim\sources\install.wim  # no -Confirm -> 2
scripts\lab\prepare-image.ps1 -Confirm -WimPath D:\NetPlusLab\media\wim\sources\install.wim  # non-elevated -> 2
scripts\lab\provision.ps1 -PrepareImage -WimPath D:\NetPlusLab\media\wim\sources\install.wim  # no -Confirm -> 2
scripts\lab\provision.ps1 -Confirm -PrepareImage -WimPath D:\NetPlusLab\media\wim\sources\install.wim  # non-elevated -> 2
```

The WIM fallback is selected with `-WimPath`; it skips ISO mounting, ISO verification and ISO eject. It requires `<WimPath>.sha256.json` (or `.metadata.json`/`.verification.json`/`.sha256`) with a 64-hex SHA-256 and optional `bytes`. The metadata is now recorded (`install.wim.metadata.json`) and independently verified. WIM mode records `source: "wim-extracted-from-verified-iso"`, the WIM hash, `wimHashVerified` (false unless `-VerifyHash`), and `isoMounted/isoVerified: false`.

Evidence files (gitignored `.data/windows-lab/`):

- `host-facts-2026-12-05.json` — host/VM/media/token facts.
- `iso-sha256.json` — independently recomputed ISO hash.
- `install-wim.xml` / `install-wim.utf16.xml` — WIM XML metadata.
- `wim-header.bin` — first 512 bytes of install.wim.
- `preflight-2026-12-05.json` / `.txt` — read-only preflight.
- `preflight-offline-2026-12-05.txt` — offline-image mode (elevation blocker).
- `vm-state-2026-12-05.json` / `vm-state-summary-2026-12-05.txt` — VM, VHDX, boot order and snapshot state.
- `final-state-2026-12-05.json` — earlier VM/VDS/RAM/disk snapshot.
- `final-state-wim-2026-12-05.json` — VM/VDS/RAM/disk snapshot after WIM extraction/metadata.
- `wim-index.json` — structured install.wim index metadata.
- `iso-verification-check.json` — recorded vs recomputed ISO size/SHA-256 match.
- `probe-wim-2026-12-05.txt` — WIM/DISM probe (DISM 740).
- `wim-fallback-2026-12-05.txt` — extracted WIM size/header/XML validation.
- `refusal-tests-2026-12-05.txt` / `refusal-tests-wim-2026-12-05.txt` — script refusal/exit-code evidence.
- `wim-sha256.json` — independent SHA-256 of the extracted WIM; matches the recorded metadata.
- `artifact-hashes.txt` — SHA-256 of the lab scripts/templates/docs.

## 8. Explicit non-claims

> Historical (2026-12-05 pass). The boot, RDS role, `clean-os` checkpoint and two-session evidence are recorded in §0a; the licensing non-claims below still apply.

- The VM has **never booted**; Windows Server, RDS and a `clean-os` checkpoint do **not** exist.
- No VM was started, no VHDX was partitioned/formatted, no WIM was applied and no snapshot was created in this pass. The elevated operator did mount the lab VHDX to prove access (`Attached=True`) but did not service it; `Mount-DiskImage` was not retried after the `0x80070079` failures.
- The **WIM-mode apply has not run**; only the non-elevated refusal paths and the read-only WIM metadata validation have run. The ISO-mode apply is blocked by `0x80070079`.
- The WIM index metadata read does not prove the image will install or boot cleanly.
- No activation, product key, RDS CAL installation, grace reset, `termsrv.dll` patch or session-limit bypass exists in any script.
- No host-wide Hyper-V defaults, switches, firewall, features or services were changed; no code-signing certificate was created.
- RDS/multi-user, clean-VM installer acceptance, TSplus runtime behavior, VM isolation and performance parity remain **BLOCKED** until a booted, snapshotted lab and the missing external licensing/hardware exist. A created-but-unbooted VM is not runtime evidence.
