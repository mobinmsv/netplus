# TSplus runtime behavior — BLOCKED

**Date:** 2026-12-02  
**Reference:** TSplus Remote Access 19.50.0.0; TSplus Advanced Security 7.5.0.0  
**Status:** **BLOCKED — no runtime observation was performed.** This report records the blocker, the environment checks, and the boundary between static facts and unverified runtime behavior. It contains no fabricated behavioral results.

## 1. Status

| Question | Status | Evidence |
|---|---|---|
| Was any TSplus installer executed? | **No** | Bootstrappers present but not run; no install traces |
| Was TSplus installed on this host? | **No** | No install directories, uninstall entries, processes, services or scheduled tasks |
| Was a runtime UI/session observed? | **No** | No isolated VM/media; no installation; no capture |
| Were security controls exercised? | **No** | No installed Advanced Security product |
| Was performance measured? | **No** | No trial installation or comparison environment |
| Is runtime analysis possible here? | **No** | No isolated Windows VM or Windows media; 7.93 GB RAM host |

## 2. Environment checks (read-only, 2026-12-02)

```text
OS:                 Microsoft Windows 11 Pro 10.0.22000 (build 22000)
RAM:                7.93 GB
Hyper-V services:   vmms and vmcompute running
VMs:                Get-VM returned zero rows
Hyper-V VM folder:  C:\ProgramData\Microsoft\Windows\Hyper-V\Virtual Machines does not exist
Windows Sandbox:    C:\Windows\System32\WindowsSandbox.exe absent
Windows media:      none found
Other media:        D:\Downloads\archlinux-2026.08.01-x86_64.iso (unrelated Linux ISO)
```

Installation-trace checks:

```text
C:\Program Files\TSplus              does not exist
C:\Program Files (x86)\TSplus        does not exist
C:\ProgramData\TSplus                does not exist
C:\TSplus                            does not exist
Uninstall entries matching TSplus:   0
Processes matching TSplus:           0
Services matching TSplus:            0
Scheduled tasks matching TSplus:     0
Prefetch readable without elevation: no
```

The prefetch directory could not be read without elevation. Therefore, absence of prefetch entries is **not** asserted; the conclusion that the installers were not executed is based on the task's explicit non-execution and the absence of installation traces in the checked locations.

## 3. Why this is blocked

Runtime behavioral analysis requires all of the following:

1. **An authorized isolated Windows environment.** There is no VM, no Windows installation media, and no Windows Sandbox. The host has 7.93 GB RAM and is a production workstation. Installing a proprietary trial here was not authorized.
2. **Installer execution.** `Setup-TSplus.exe` and `Setup-TSplus-Security.exe` are present and signed, but were not run.
3. **A trial/licensing path.** A 5-user, 15-day trial would be required for a lawful runtime test. No license, activation or restriction was bypassed.
4. **Synthetic users/groups and an isolated network.** These do not exist yet.
5. **Native decompilation of the managed bootstrapper.** Ghidra 12.1.4 + JDK 21 are installed and the provider is available, but its Windows P0 profile rejects managed PE targets (`managed_target_unsupported`). Native GPL controls were imported but timed out at 330 s. No decompilation was produced; static decompilation is not runtime observation anyway.

## 4. What static analysis established (and what it did not)

Static analysis of the signed bootstrappers established:

- File identity: size, version, SHA-256, Authenticode `Valid`, signer `CN=TSplus SAS`, signer thumbprint, timestamp authority.
- PE structure: PE32, .NET/CLI (`mscoree.dll`, CLI runtime 2.5, IL-only), 3 sections, high-entropy `.text`.
- Resources: three icons, one group icon, one version resource, one manifest; manifest requires administrator and lists supportedOS GUIDs.
- Certificate table exactly occupies the overlay; no separate unsigned appended payload was observed.
- Static strings/resource names: embedded 7-Zip module, eight installer language files per product, update/download identifiers, license/proxy controls (Security), and Advanced Security slide names.
- The 2FA URL returned a 976-byte Apache 404 HTML page, not a PE.

- Portable Go/Rust inspectors (`inspect_go_binary`, `inspect_rust_binary`) found no embedded Go build-info or Rust `.dep-v0` metadata in either valid bootstrapper; the 2FA file is an HTML 404 page, not a PE.


- Ghidra 12.1.4 is available for native PE, but the managed TSplus PE is rejected with `managed_target_unsupported`; no decompilation was produced. Native GPL controls timed out at the 330 s Ghidra startup deadline.

Static analysis did **not** establish:

- Installation screens, defaults, prerequisites, reboot behavior, service/registry changes.
- AdminTool or web portal behavior.
- Application assignment, session launch, clipboard, printing, file transfer, audio, multi-monitor or reconnect behavior.
- Advanced Security control behavior (brute force, IP/geo, trusted devices, ransomware, firewall).
- Performance, concurrency, failure modes or compatibility.
- Internal implementation logic; managed CLI metadata was malformed and no decompilation was performed.

## 5. Required runtime test plan (not executed)

When an authorized isolated VM snapshot is available, execute `research/reports/TSPLUS_WORKFLOWS.md`:

- W-01 installation and bootstrap
- W-02 users, groups and licensing
- W-03 application publishing and assignment
- W-04 HTML5/web portal
- W-05 RemoteApp/seamless behavior
- W-06 printing
- W-07 farm/gateway
- W-08 security configuration
- W-09 backup/restore and updates
- W-10 performance baseline

Each step must record actual screenshots, logs, port maps, service lists and error behavior. No step may be marked complete from documentation or static strings.

## 6. Explicit non-claims

- No TSplus runtime behavior, UI workflow, security-control behavior or performance was observed.
- No TSplus installer was executed on this workstation.
- No trial restriction, activation, licensing or OS protection was bypassed.
- No proprietary code or assets were copied; no decompilation or protected-internal inspection was performed.
- The static installer strings and slide names are **not** evidence that the corresponding features work.
- `.project-state/BLOCKERS.md` B-01 remains in force.

## 7. Evidence

- `research/evidence/reference-products.json` — installer identity.
- `research/evidence/rea-2026-12-02/tsplus-static.json` — PE/resource/manifest evidence.
- `research/evidence/rea-2026-12-02/tsplus-static-strings.json` — curated installer strings.
- `research/evidence/rea-2026-12-02/runtime-environment.json` — VM/media/trace checks.
- `research/REA_EXECUTION_LOG.md` — actual commands and outputs.
- `research/reports/TSPLUS_WORKFLOWS.md` — runtime test matrix (not executed).
