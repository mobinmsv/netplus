# TSplus analysis (documentation, signed-installer baseline, and static artifact pass)

**Date:** 2026-12-02  
**Reference:** TSplus Remote Access v19.50 (docs v19; Setup 19.50.0.0); TSplus Advanced Security 7.5.0.0  
**Method:** official documentation/changelog review + signed bootstrapper identity + lawful static PE/resource/string analysis with REA 6.7.0. No runtime trial was executed.

## 1. Product identity and evidence

- Download source: `https://tsplus.net/download/`
- Remote Access bootstrapper: `Setup-TSplus.exe`, 5,228,344 bytes, FileVersion **19.50.0.0**, SHA-256 `B731212FE1151CFFB54489D780DF338874AADCCD98AC5642EAF1A65F4ED47BC7`, Authenticode **Valid**, signer **TSplus SAS**.
- Advanced Security bootstrapper: `Setup-TSplus-Security.exe`, 3,463,960 bytes, FileVersion **7.5.0.0**, SHA-256 `33E781EB5F1A4EE34E71E888A83EF9D04BD2D4471AE70368F566049E6E524897`, Authenticode **Valid**, same signer certificate.
- Two-Factor Authentication: the attempted installer URL returned a 976-byte Apache **404 HTML page** titled “Object not found!”, not a PE. SHA-256 `59EF226E7FF4D91059C32A281F74CF5350C46D68B07E64EB5DEF33BE221CEBBD`. It must not be executed.
- Changelog: v19.50 dated **2026/09/22**, with entries through **2026/11/19**. Docs state the latest version is v19; LTS 18/17/16/15/14 are available.
- Trial FAQ: 15 days, fully featured, **maximum 5 users**. Remote Support trial has a 5-agent limit.

### 1.1 Signature details (read-only, 2026-12-02)

Both valid installers share the same signer certificate and timestamp authority:

| Field | Value |
|---|---|
| Signer subject | `CN=TSplus SAS, O=TSplus SAS, STREET=9 PLACE JACQUES MARETTE, L=Paris, S=Ile-de-France, C=FR, SERIALNUMBER=534 931 142, OID.2.5.4.15=Private Organization` |
| Signer thumbprint | `9C2B63BA4C31C1E2AE8F81DAC857FEAC38E24EA0` |
| Signer validity | 2026-05-04T16:35:34Z to 2027-08-06T16:35:34Z |
| Timestamp authority | `CN=DigiCert SHA256 RSA4096 Timestamp Responder 2026 1, O=DigiCert, Inc., C=US` |
| Timestamp thumbprint | `51D9ABDA034973D84F4266ACA48248E6B369C439` |
| Authenticode status | `Valid` for both; `UnknownError` for the 2FA 404 page |

## 2. Documented architecture/behavior (observable from official docs)

- Windows-centric server install (Windows 7–11 / Server 2008R2–2025; Home editions unsupported), C: install requirement, built-in web server requiring OpenJDK 17+.
- AdminTool with Lite/Expert modes; Users and Groups are Windows local accounts/groups (AD supported in documented areas).
- Connections: classic RDP (`mstsc`), generated portable RDP client, MS RemoteApp client, web portal, HTML5 client, PWA “Web App”, mobile apps.
- Application publishing: assign one app, taskbar, floating panel, application panel, or full desktop; assignments to users/groups.
- Web portal supports customization, SSO/SAML (2026 portal), web lockout, HTML5 security, HTTPS/ciphers.
- Remote printing: Universal Printer (novaPDF), Virtual Printer v1/v2, RDP printer mapping.
- File transfer, secured folder sharing, open-files-on-client, webcam bridge add-on.
- Farm: gateway, reverse proxy, load balancing, logon ticket, server assignment, session monitoring, synchronization.
- Backup/restore, advanced security settings, logs, session audit CSV (APSC), session reconnection/login ticket.

These remain documentation-based until an isolated runtime trial is available.

## 3. Static artifact analysis (verified with REA and OS tools)

This section records only what was observed statically. The installers were **not executed**.

### 3.1 PE structure

| Property | Setup-TSplus.exe | Setup-TSplus-Security.exe |
|---|---|---|
| Format | PE32 | PE32 |
| Machine | `0x14c` (x86) | `0x14c` (x86) |
| Sections | 3 (`.text`, `.rsrc`, `.reloc`) | 3 (`.text`, `.rsrc`, `.reloc`) |
| `.text` entropy | 7.967 | 7.9311 |
| Import | `mscoree.dll` | `mscoree.dll` |
| CLI runtime version | 2.5, `il-only` | 2.5, `il-only` |
| PDB name | `Setup-TSplus.pdb` | `Setup-TSplus-Security.pdb` |
| Debug entries | CodeView + reproducible-build marker | CodeView + reproducible-build marker |
| Overlay | 13,112 bytes | 13,080 bytes |
| Certificate table | 13,112 bytes at the overlay offset | 13,080 bytes at the overlay offset |

Both are .NET/CLI desktop bootstrappers. The certificate table exactly accounts for the overlay, so no separate unsigned appended payload was observed. The PE timestamps decode to future dates (2080 and 2075), consistent with a reproducible/deterministic build value; they are not treated as release dates.

### 3.2 Resources and manifest

- Six resources in each file: `RT_ICON` ×3 (248×248, 125×125, 48×48, 32-bit), `RT_GROUP_ICON` ×1, `RT_VERSION` ×1, `RT_MANIFEST` ×1.
- Resource coverage was `complete` (16 directory entries examined, 6 resources) per REA `inspect-pe-resources`.
- The manifest is identical in both files (SHA-256 `b0f343e1c09319470875c30aad34859c7a4a428aed73cf88676f7767ad360b0a`). It requests `requireAdministrator` and lists supportedOS GUIDs from Windows Vista through Windows 10. It is a default Visual Studio .NET manifest with French template comments.
- Icon payloads were not extracted or copied. Only sizes and hashes were recorded.

### 3.3 Managed metadata limitation

REA's portable managed-static provider read the CLI header but **did not admit** the metadata:

```text
Setup-TSplus.exe:        malformed; duplicate metadata stream #GUID at file offset 4,627,996
Setup-TSplus-Security.exe: malformed; duplicate metadata stream #GUID at file offset 2,894,680
```

Consequence: assembly name/version, references, managed resources and attributes were not recovered. No decompilation, metadata repair or protection bypass was attempted. The cause of the duplicate stream is **not established**; the result does not prove a specific packer or protection product.

### 3.4 Static strings (installer-level only)

Filtered ASCII/UTF-16LE strings and managed resource names show:

- `Setup._7zip.7z.exe` and `Setup._7zip.7z.dll` in both bootstrappers, consistent with an embedded 7-Zip self-extracting/payload component.
- Eight installer language INI files per product:
  - Remote Access: `langch`, `languk`, `langfr`, `langgr`, `langes`, `langit`, `langdu`, `langtw`.
  - Advanced Security: `lang_de`, `lang_nl`, `lang_zh-cn`, `lang_en`, `lang_fr`, `lang_es`, `lang_it`, `lang_zh-tw`.
- Remote Access: `RemoteAccessInstallation`, `RemoteAccessUpdate`, `AdvancedSecurityEmbeddedInstallation`, `AdvancedSecurityEmbeddedUpdate` — the Remote Access bootstrapper references an embedded Advanced Security install/update component.
- Advanced Security: `DownloadAndInstall`, `DownloadSetup`, `BaseSetupUrl`, `downloadSetupUrl`, `downloadSetupFolder`, `downloadSetupPath`, `UpdateRegion`, `updateCode`, `IsUpdate`, `TryEnableTls12`, `TryEnableTls13`, `SecurityProtocolHelper`.
- Advanced Security: `LicenseFilePath`, `LicenseControl`, `Setup.ProxyConfigControl.resources`, `flowLayoutPanelProxySettings`, `SetupConfiguration`, `getTSplusCodeFor`, `RemoteSetupFilename`, `LocalSetupFilename`.
- Advanced Security slide resources: `SlideKnownAttackersAutoBlocked`, `SlideStopBruteForceLoginsCold`, `SlideOneAppTotalCoverage`, `SlideControlAccessByTime`, `SlideTieUsersToTheirDevices`, `SlideStopEncryptionAttacksInstantly`, `SlideLimitLoginsByCountry`.
- Registry key names referenced by the Security bootstrapper: `DigitalRiverRegistryKey`, `RdsToolsRegistryKey`, `JwtsRegistryKey`, `knightRegistryKey`. No registry values were read or modified.

These are installer strings/resource names. They corroborate documented scope but do **not** prove runtime behavior, control effectiveness or configuration defaults.

### 3.5 Portable tool matrix

REA's portable tools were run on all three files through the live MCP server:

| File | Tool | Result |
|---|---|---|
| Setup-TSplus.exe | `inspect_pe_resources` | Evidence `ev_3aa08e06…`; PE32, 6 resources, complete coverage |
| Setup-TSplus.exe | `inspect_go_binary` | Evidence `ev_aaf7b406…`; PE/i386; no Go build-info record |
| Setup-TSplus.exe | `inspect_rust_binary` | Evidence `ev_f53bf189…`; PE/i386; no `.dep-v0` section |
| Setup-TSplus-Security.exe | `inspect_pe_resources` | Evidence `ev_e7a38835…`; PE32, 6 resources, complete coverage |
| Setup-TSplus-Security.exe | `inspect_go_binary` | Evidence `ev_ae925c99…`; PE/i386; no Go build-info record |
| Setup-TSplus-Security.exe | `inspect_rust_binary` | Evidence `ev_c97f381e…`; PE/i386; no `.dep-v0` section |
| Setup-TSplus-2FA.exe | all three | Typed rejection: HTML 404 page, not an MZ PE / supported native image |

Absence of Go or Rust metadata is not proof of language or compiler. The earlier CLI PE-resource Evidence IDs remain valid separate records.

### 3.6 Ghidra retry (user-local install)

- **Install:** Ghidra 12.1.4 (`Ghidra_12.1.4_build`, SHA-256 `ddac49f9…d4db`) and Temurin JDK `21.0.13.1+2` (SHA-256 `bbebea14…fbf2`) were downloaded from the official GitHub releases, checksum-verified, and extracted under `C:/Users/mobinrgb/.local/share/`. No installer was run.
- **Provider:** with `GHIDRA_INSTALL_DIR` and `JAVA_HOME` set, `doctor` reports Ghidra configured/available (12.1.4, Java 21.0.13.1, headless and native decompiler present). `capabilities` reports `available` after the host-injected `JDK_JAVA_OPTIONS`/`JAVA_TOOL_OPTIONS`/`_JAVA_OPTIONS` are unset for the one-off run.
- **Installer retry:** `analyze Setup-TSplus.exe --provider ghidra --format json` exits 1 in 36.7 s with `capability_unavailable` / `unsupported_provider`, selection reason `target_unsupported`, rejection `managed_target_unsupported`: “Windows Ghidra P0 accepts native PE applications and DLLs; managed or unclassified PE targets are unsupported.” No `binary_overview`, Evidence ID or decompilation.
- **Native control:** `ls.exe` and `true.exe` (GPL) were imported but could not finish analysis within the 330 s `REA_GHIDRA_STARTUP_TIMEOUT_MS` deadline (347 s / 392 s wall time). No completed native analysis Evidence.
- **Consequence:** the managed TSplus bootstrapper cannot be opened by this provider by design; portable PE resources/strings remain the only static path used here.

## 4. What was independently implemented (NetPlus)

- Local portal identity, TOTP, lockout, CSRF, secure sessions, RBAC, user/group assignments.
- Deny-by-default application access with server-side enforcement and signed launch tickets.
- Windows host agent with real app launch, app-only capture, input, inventory, reconnect.
- Browser portal + admin center, Persian-first VibeFarsi UI, real WebSocket session canvas.
- Audit, reports, metrics, host registry, least-load routing.

## 5. What was not copied

No proprietary code, binaries, assets, branding or implementation internals were copied. No icons or payloads were extracted. The analysis is documentation/static-metadata-only. No trial restriction, activation, licensing or OS protection was bypassed. Installers are excluded from Git.

## 6. REA status after the 2026-12-02 repair

The `reverse-engineer-anything` skill v42 is installed and was loaded. `rea-agents@6.7.0` is installed in a stable local prefix (not global, not on PATH) and remains available via `npx`. The OpenCode MCP registration is aligned and **connected** (`opencode mcp list` → `✓ rea connected`; 207 tools; protocol 2025-11-25). REA was exercised on an owned JavaScript app and an open-source GPL PE binary, and the portable PE resource provider was used on both TSplus bootstrappers. Ghidra 12.1.4 + Temurin JDK 21 were installed user-local and the provider is available, but its Windows P0 profile rejects managed PE targets with `managed_target_unsupported`; native GPL controls (`ls.exe`, `true.exe`) were imported but timed out at 330 s. IDA, JADX and Kuna remain unconfigured; Hopper is unsupported on Windows.

Runtime behavioral analysis remains **BLOCKED**: no isolated Windows VM or Windows media exists (`Get-VM` returned no rows; only an unrelated Arch Linux ISO was found), the signed bootstrappers were not executed, and no TSplus installation traces were found. Prefetch was not readable without elevation, so no prefetch-based claim is made. The managed metadata limitation and the Ghidra managed-target rejection mean no decompiled logic exists to cite.

See `research/REA_SETUP_REPORT.md`, `research/REA_CAPABILITIES.md`, `research/REA_TOOLCHAIN.json`, `research/REA_EXECUTION_LOG.md`, and `research/evidence/rea-2026-12-02/`.

## 7. Limits and next step

Native decompilation of the bootstrappers is separately blocked: Ghidra 12.1.4 is available but rejects managed PE targets with `managed_target_unsupported`, and native GPL controls timed out at 330 s. Runtime discovery (UI sections, configuration defaults, response to policy, error behavior, performance, Windows compatibility) is **BLOCKED** because no isolated VM is available. The next authorized step is a Windows Server 2022/2025 Hyper-V snapshot with 5 synthetic users and a 5-user trial, then execution of the test matrix in `research/reports/TSPLUS_WORKFLOWS.md`.

See also: `TSPLUS_SECURITY_ANALYSIS.md`, `TSPLUS_FEATURE_INVENTORY.md`, `TSPLUS_WORKFLOWS.md`, `TSPLUS_COMPATIBILITY.md`, `TSPLUS_PERFORMANCE_BASELINE.md`, `TSPLUS_RUNTIME_BEHAVIOR.md`.
