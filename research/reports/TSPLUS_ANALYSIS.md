# TSplus analysis (documentation and signed-installer baseline)

**Date:** 2026-12-02  
**Reference:** TSplus Remote Access v19.50 (docs v19; Setup 19.50.0.0)  
**Method:** official documentation/changelog review + signed bootstrapper metadata. No runtime trial was executed.

## 1. Product identity and evidence

- Download source: `https://tsplus.net/download/`
- Remote Access bootstrapper: `Setup-TSplus.exe`, 5,228,344 bytes, FileVersion **19.50.0.0**, SHA-256 `B731212FE1151CFFB54489D780DF338874AADCCD98AC5642EAF1A65F4ED47BC7`, Authenticode **Valid**, signer **TSplus SAS**.
- Advanced Security bootstrapper: `Setup-TSplus-Security.exe`, 3,463,960 bytes, FileVersion **7.5.0.0**, SHA-256 `33E781EB5F1A4EE34E71E888A83EF9D04BD2D4471AE70368F566049E6E524897`, Authenticode **Valid**.
- Changelog: v19.50 dated **2026/09/22**, with entries through **2026/11/19**. Docs state latest version is v19; LTS 18/17/16/15/14 are available.
- Trial FAQ: 15 days, fully featured, **maximum 5 users**. Remote Support trial has a 5-agent limit.
- Two-Factor Authentication: the attempted installer URL returned a 976-byte non-PE file and was discarded. The official product page must be re-checked.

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

## 3. What was independently implemented (NetPlus)

- Local portal identity, TOTP, lockout, CSRF, secure sessions, RBAC, user/group assignments.
- Deny-by-default application access with server-side enforcement and signed launch tickets.
- Windows host agent with real app launch, app-only capture, input, inventory, reconnect.
- Browser portal + admin center, Persian-first VibeFarsi UI, real WebSocket session canvas.
- Audit, reports, metrics, host registry, least-load routing.

## 4. What was not copied

No proprietary code, binaries, assets, branding or implementation internals. The analysis is behavioral/documentation-only. No trial restriction, activation, licensing or OS protection was bypassed. Installers are excluded from Git.

## 5. REA status (verified 2026-12-02)

The REA `reverse-engineer-anything` skill v42 is installed and was loaded. The pinned `rea-agents@6.7.0` CLI is available via `npx` (not globally installed; `rea` is not on PATH). The OpenCode MCP registration is `aligned`, but the OpenCode client (`opencode mcp list`) reports `rea failed: Request timed out` and the active NetPlus session exposes no REA tools; a standalone MCP stdio probe initialized `rea@6.7.0` with 207 tools, so the server itself is operational. No native analysis provider is configured (Hopper, Ghidra, IDA, JADX and Kuna are all unavailable), and no analysis engine was installed.

Runtime behavioral analysis remains **BLOCKED**: no isolated Windows VM exists (`Get-VM` returned no rows; 7.9 GB RAM), the signed bootstrappers were not executed on this workstation, and no TSplus installation traces were found in the checked locations. No REA decompilation, `open_binary`, or other inspection was performed against the TSplus binaries; only size, file version, SHA-256 and Authenticode identity were re-verified. This is lawful, authorized interoperability research, not code copying.

See `research/REA_SETUP_REPORT.md`, `research/REA_CAPABILITIES.md`, `research/REA_TOOLCHAIN.json` and `research/REA_EXECUTION_LOG.md`.

## 6. Limits and next step

Runtime discovery (UI sections, configuration defaults, response to policy, error behavior, performance, Windows compatibility) is **BLOCKED** because no isolated VM is available. The next authorized step is a Windows Server 2022/2025 Hyper-V snapshot with 5 synthetic users and a 5-user trial, then execute the test matrix in `research/reports/TSPLUS_WORKFLOWS.md`.

See also: `TSPLUS_SECURITY_ANALYSIS.md`, `TSPLUS_FEATURE_INVENTORY.md`, `TSPLUS_WORKFLOWS.md`, `TSPLUS_COMPATIBILITY.md`, `TSPLUS_PERFORMANCE_BASELINE.md`.
