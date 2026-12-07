# TSplus v19.50 / Advanced Security 7.5 — architecture and licensing delta

**Date:** 2026-12-07
**Reference:** TSplus Remote Access 19.50.0.0; Advanced Security 7.5.0.0
**Method:** public vendor documentation, vendor pages, and installer metadata already
in `research/`. No installer was executed, downloaded, installed, activated or
decompiled in this pass. No licence, CAL or trial was purchased.

This report is a **delta** over `research/reports/TSPLUS_ANALYSIS.md`,
`TSPLUS_COMPATIBILITY.md`, `TSPLUS_SECURITY_ANALYSIS.md`, `TSPLUS_WORKFLOWS.md`
and `TSPLUS_PERFORMANCE_BASELINE.md`. It corrects one important framing error:
TSplus is a **non-RDS** multi-session product, not an RDS-role deployment.

## 1. Bottom line

1. TSplus does **not** install the Microsoft RDS/Terminal Services roles. Its own
   prerequisites require those roles to be absent before installation. It uses
   Windows logon sessions and RDP clients, but its multi-session mechanism is its
   own stack; the exact mechanism is not publicly specified.
2. Vendor "no CALs" marketing is **not** a legal conclusion. Microsoft requires
   RDS CALs for RDS and Windows Server CALs for server access. Because TSplus
   avoids the RDS role, whether its model avoids RDS CALs is unresolved publicly.
   Treat it as a licensing/legal question, not a technical fact.
3. NetPlus's **intended licensed multi-user path** is RDS + CALs. Its shipping
   WebSocket agent path is not RDS, and browser RDP is not implemented (B-02).
   TSplus documentation cannot validate NetPlus's RDS path, and "matching TSplus"
   is not the acceptance criterion for COMP-004 or REF-016. Compare two separate
   matrices:
   - TSplus non-RDS multi-session vs the intended NetPlus RDS/CAL deployment.
   - NetPlus agent behaviour on Server 2019/2022/2025 with and without RDS.
4. Farm/gateway is proprietary (Farm Controller + Gateway, API port 19955,
   weighted load balancing, sticky sessions), not Microsoft RD Connection Broker.
   No live migration of an active session is documented.
5. Runtime analysis remains **BLOCKED_POLICY** in this pass: no new trial
   download, installation or activation was performed. CAL-dependent and
   production-licence tests are **BLOCKED_EXTERNAL_COST**. A two-server
   farm/performance run is additionally **BLOCKED_CAPACITY** on the 8 GB host.

## 2. Architecture (documented)

| Question | Documented answer | Confidence |
|---|---|---|
| Supported OS | Windows 7–11 Pro; Server 2008 SP2/2008 R2 SP1 through Server 2025; x86/x64; no Home, no ARM; Essentials not supported/recommended; OS on `C:`; .NET 4.7.2; OpenJDK 17+ for the built-in web server; reboot required | High |
| RDS role | Must be **absent** before installation. Still uses Windows sessions and RDP clients | High |
| Session model | Per-user Windows sessions with a TSplus launcher: full desktop, Remote Taskbar, Floating Panel, Application Panel, Folder Panel; one launcher per user/group; unassigned users get all assigned apps at session start | High |
| Multi-session enablement | Not publicly specified. Docs expose `svcac.exe /updatekernel` for Windows compatibility updates, require a valid licence, and warn that Windows updates can regress a server to "2 sessions per server". Consistent with a kernel compatibility component; mechanism unproven | Medium for component; low for mechanism |
| Farm / broker | Farm Controller becomes a Gateway when load balancing, reverse proxy or server assignment is enabled. Application Servers join; controller calls API port `19955`; all servers need Enterprise and the same version; latency under 200 ms recommended | High |
| Load balancing | Weighted average of connected users, CPU, memory and disk I/O | High |
| Failover / reconnect | Sticky sessions reconnect to a disconnected session instead of a new server; "existing sessions web listing" must be enabled. Disabled farm server stops new connections. No live migration documented | High for sticky; no claim for live migration |
| HTML5 gateway | Built-in Java web server on 80/443; WebSocket or XHR fallback; ~30 MB per session over WebSocket, up to ~100 MB with XHR; browser client, no plugin. Vendor says it is not Guacamole/Tomcat-based | High for docs; medium for internals |
| Licensing | Perpetual per-server tiers (3/5/10/25/unlimited users) and subscription per concurrent connection; Enterprise per server; trial 15 days / 5 concurrent users; Advanced Security trial separate, 15 days | High for published model |
| Service lifecycle | Install → reboot; AdminTool services tile; uninstall `C:\Program Files (x86)\TSplus\unins000.exe`; update via AdminTool + reboot; `/webstop`, `/webstart`, `/webrestart`, `/updatekernel`; backup/restore via AdminTool | High for documented commands; service list unverified |

## 3. Feature detail relevant to the parity cards

### 3.1 Application publishing and permissions

- Five launchers; assignments to local/AD users and groups; `_ALL_USERS`
  virtual user; one launcher per user/group; assignment removal is a checkbox.
- No documented explicit-deny rule, per-assignment policy tightening or
  per-application schedule. Advanced Security working-hours/geofencing are
  separate security policies, not application authorization.
- **Documented security-relevant default:** "Application Command Line can be
  specified on client side. This feature is enabled by default." This should be
  tested before any claim of equivalence.
- Advanced Security **Secure Sessions** states its primary purpose is UI
  customization, **not** access permissions. Its **Permissions** feature edits
  NTFS/registry/printer ACLs. There is no documented OS sandbox/container
  boundary.
- Conclusion: TSplus application control is launch/assignment + UI + Windows
  ACLs. It is not equivalent to NetPlus AppContainer/Job Object isolation, and
  the vendor does not claim it is.

### 3.2 Reconnect

- Disconnect keeps the session; the user can reconnect.
- Load-balanced sticky sessions route a user back to the disconnected session;
  requires existing-session web listing.
- HTML5 reconnect after closing the tab is controlled by
  `W.send_logoff = false` in `settings.js`.
- The APSC service can write a CSV audit of logon/logoff/disconnect/reconnect.
- No live migration or active-session failover is documented; a server-down
  scenario is a new session, not a moved session.

### 3.3 Service lifecycle

- Install requires administrator and reboot; AdminTool exposes services and
  session settings; uninstall is `unins000.exe`; update requires reboot.
- `/updatekernel` applies compatibility updates, can run daily, and requires a
  valid licence; expired/invalid licence produces an error.
- The update page documents the "2 sessions per server" regression after Windows
  updates and advises removing the update and rebooting. It also warns that
  uninstall or restoring an older image can cause licensing conflicts.
- Backup/restore: `AdminTool.exe /backup [path]`, `/restore [path]`; default
  `C:\Backupparam`.
- Farm disable stops new connections; no documented draining or rolling upgrade.

### 3.4 Printing, audio, clipboard, file transfer

| Channel | Documented behaviour | Caveat |
|---|---|---|
| Printing (HTML5) | Universal Printer supported; redirected and Virtual Printer **not** supported | Universal Printer uses novaPDF; PDF delivered to client |
| Printing (RDP/RemoteApp) | Redirected, Virtual and Universal Printer supported | Virtual Printer needs a Windows client and is not HTML5-compatible |
| Audio output | Desktop edition lists bi-directional sound; HTML5 `W.playsound` toggle | Codec, latency and multi-user quality unverified |
| Microphone | Webcam Bridge virtual webcam/mic/speaker, Enterprise, Windows client, RDP only | Explicitly **does not work over HTML5**; Windows Pro audio can be held by one RDP session |
| Clipboard (HTML5) | "To Clip", "To IME", "ToEnv" text/IME workflows | Text/IME, not full rich-format clipboard |
| File transfer (HTML5) | Gateway subfolder mounted as a `WebFile` device | Emulation, not direct drive redirection |

## 4. Static vs runtime boundary

| Item | Static/public evidence | Runtime required | Status |
|---|---|---|---|
| Installer identity/signature/hash | RA `19.50.0.0`, 5,228,344 B, SHA-256 `B731…BC7`; Security `7.5.0.0`, 3,463,960 B, SHA-256 `33E7…4897`; Authenticode Valid, `CN=TSplus SAS` | No | **VERIFIED_STATIC** |
| OS support, RDS-role prohibition, .NET/Java prerequisites | Yes | Actual compatibility on Server 2019/2022/2025 | **DOCUMENTED; runtime blocked** |
| Session mechanism / kernel compatibility | `/updatekernel` and update regressions documented | Services, drivers, session counts, Windows Update behaviour | **BLOCKED_POLICY** |
| App assignment enforcement | UI/assignment docs | Direct RDP/URL bypass, group removal, active-session revocation | **BLOCKED_POLICY** |
| Reconnect / farm failover | Sticky sessions and disconnect documented | Server-down, reconnect, load-balancer behaviour | **BLOCKED_POLICY; farm BLOCKED_CAPACITY** |
| Printing/audio/clipboard | Matrix and settings documented | Real jobs, audio, clipboard, file transfer | **BLOCKED_POLICY** |
| Isolation effectiveness | Secure Sessions is UI-only; Permissions are ACL edits | Escape and ACL-boundary tests | **BLOCKED_POLICY** |
| Performance | No TSplus measurement | Yes | **BLOCKED_RUNTIME** |
| CAL/legal compliance | Vendor claim + Microsoft RDS/Server CAL docs | Legal/licensing review | **BLOCKED_EXTERNAL_COST / LEGAL** |

## 5. What must be updated in the existing reports

- `TSPLUS_COMPATIBILITY.md`: split "Windows Server" from "RDS". Add the Home
  edition contradiction: the marketing page says Pro/Home/Server, docs say Home
  is not supported.
- `TSPLUS_SECURITY_ANALYSIS.md`: add Secure Sessions "UI-only" caveat,
  client-side command-line default, logon-ticket password-in-URL, kernel
  compatibility updater, and Advanced Security kernel driver/BSOD changelog.
- `TSPLUS_WORKFLOWS.md`: verify RDS role absent; record the 5-concurrent trial
  limit; acknowledge that a two-server farm is capacity-blocked.
- `TSPLUS_PERFORMANCE_BASELINE.md`: replace "no VM" with "VM exists; trial not
  installed/authorized; CAL/perf comparison blocked".
- `docs/FEATURE_MATRIX.md`: REF-004's evidence now names the VM/policy block;
  keep it BLOCKED for runtime and do not reintroduce "No VM available".
- `docs/PARITY_ROADMAP.md`: COMP-004/REF-016 currently treat RDS as the parity
  path. Add the architecture mismatch and CAL cost; keep **runtime parity**
  BLOCKED (the lab-environment/installer row may be IN_PROGRESS).

## 6. Smallest lawful runtime plan (only if a trial is later authorized)

1. Written authorization, isolated host/VM, no production data, trial terms
   accepted, no activation bypass, no clock rollback, no snapshot/grace
   manipulation, record trial start/end, delete artifacts after.
2. **Do not use `NP-LAB-BASE`.** It has `RDS-RD-Server` installed, which violates
   TSplus's documented prerequisite, and restoring its `clean-os` checkpoint
   resets evaluation state. Use a fresh disposable VM with the RDS roles absent.
   Raise memory to 4 GB if possible; host-only/NAT network with an allowlist; no
   inbound exposure.
3. Preflight: SHA-256 + Authenticode, no execution.
4. Install with Advanced Security **not** selected; verify RDS roles remain
   absent; reboot; record services, ports, drivers, firewall rules and registry
   diff read-only.
5. Minimum tests: two local users, two concurrent sessions, same-user second
   session, `qwinsta`; publish one app, assign/remove, direct RDP/URL bypass,
   one launcher per user; HTML5 clipboard/file transfer/Universal Printer/sound/
   reconnect; RDP RemoteApp and redirected printer; `/updatekernel` only after a
   checkpoint, recording service/driver changes.
6. Advanced Security in a separate snapshot: benign brute-force lockout,
   permissions on test files, trusted device, working hours; avoid firewall
   lockout; no malware.
7. Farm/performance deferred: two servers + gateway are not feasible on 8 GB.
8. Exit via `unins000.exe`; record hashes and trial dates; no binary
   distribution.

## 7. Risks

- **Licensing/legal:** vendor "no CALs" marketing conflicts with Microsoft's
  RDS/Server CAL terms; unresolved. Do not repeat it as fact.
- **Kernel compatibility layer:** Windows updates can break multi-session;
  `/updatekernel` requires a valid licence; mechanism opaque; stability/security
  risk is real.
- **Security defaults:** client-supplied application command line enabled by
  default; logon-ticket URL carries `WinPassword`; docs offer "Disable UAC";
  HTML5 clipboard is text/IME only; no HTML5 microphone.
- **Isolation:** Secure Sessions is UI-only by vendor admission; Permissions are
  ACL edits; publishing is not containment.
- **Farm:** Enterprise on every server, same version, API 19955, no documented
  live migration; sticky reconnect only.
- **Advanced Security:** kernel ransomware driver; 7.5 changelog includes BSOD
  fixes; vendor claims only.
- **Trial:** 15 days / 5 concurrent users; no production use, no bypass.

## Sources

Official TSplus documentation and vendor pages:

- Prerequisites — https://docs.tsplus.net/tsplus/pre-requisites
- Installation — https://docs.tsplus.net/tsplus/installation
- Quickstart — https://docs.tsplus.net/tsplus/quickstart-guide
- Farm overview — https://docs.tsplus.net/tsplus/farm-overview
- Farm prerequisites — https://docs.tsplus.net/tsplus/farm-prerequisites
- Load balancing — https://docs.tsplus.net/tsplus/farm-load-balancing
- Session monitoring — https://docs.tsplus.net/tsplus/farm-session-monitoring
- Logon ticket — https://docs.tsplus.net/tsplus/logon-ticket
- Application publishing — https://docs.tsplus.net/tsplus/application-publishing
- Assigning applications — https://docs.tsplus.net/tsplus/assigning-applications-to-users-or-groups
- Advanced session settings — https://docs.tsplus.net/tsplus/advanced-features-session
- Server management — https://docs.tsplus.net/tsplus/server-management
- Command lines — https://docs.tsplus.net/tsplus/commands-list
- Updating — https://docs.tsplus.net/tsplus/updating-terminal-service-plus
- RDS alternative marketing — https://tsplus.net/remote-desktop-services-alternative
- HTML pages/settings.js — https://docs.tsplus.net/tsplus/html-pages-and-customization
- Advanced Security 7.5 release — https://tsplus.net/tsplus-releases-advanced-security-v7-5
- Advanced Security changelog — https://dl-files.com/TSplus-Security-changelog.html
- Remote Access changelog — https://dl-files.com/TSplus-changelog.html
- HTML5 WebSocket vs XHR — https://docs.tsplus.net/tsplus/html5-client-differences-between-websockets-and-xhr
- HTML5 server memory — https://docs.tsplus.net/tsplus/html5-server-memory-usage
- Guacamole alternative (vendor) — https://tsplus.me/guacamole-alternative
- Editions — https://docs.tsplus.net/tsplus/identify-license
- Pricing — https://tsplus.net/pricing/remote-access
- Backup/restore — https://docs.tsplus.net/tsplus/advanced-backup-database
- Secure Sessions — https://docs.tsplus.net/advanced-security/secure-sessions
- Permissions — https://docs.tsplus.net/advanced-security/permissions
- Session audit — https://docs.tsplus.net/tsplus-lts-18/commands-list
- Logs — https://docs.tsplus.net/tsplus/advanced-features-logs
- Printing prerequisites — https://docs.tsplus.net/tsplus/printer-prerequisites
- Universal Printer — https://docs.tsplus.net/tsplus/universal-printer
- Virtual Printer — https://docs.tsplus.net/tsplus/virtual-printer
- Webcam Bridge — https://docs.tsplus.net/tsplus/webcam-bridge
- HTML5 clipboard — https://docs.tsplus.net/tsplus/html5-client-using-clipboard
- HTML5 file transfer — https://docs.tsplus.net/tsplus/html5-client-using-file-transfer
- Full manual PDF — https://pdf.tsplus.net/tsplus.pdf

Microsoft licensing:

- RDS CALs — https://learn.microsoft.com/en-us/windows-server/remote/remote-desktop-services/rds-client-access-license
- Install RDS CALs — https://learn.microsoft.com/en-us/windows-server/remote/remote-desktop-services/rds-install-cals
- Windows Server licensing — https://www.microsoft.com/en-us/licensing/product-licensing/windows-server

Repository evidence:

- `research/evidence/reference-products.json`
- `research/reports/TSPLUS_ANALYSIS.md`
- `research/reports/TSPLUS_COMPATIBILITY.md`
- `research/reports/TSPLUS_SECURITY_ANALYSIS.md`
- `docs/WINDOWS_LAB_STATUS.md`
- `docs/PARITY_ROADMAP.md`, `docs/FEATURE_MATRIX.md`

---

**Skipped:** trial download/install, CAL purchase, two-server farm, decompilation,
and validation of vendor marketing beyond cross-checking official docs.
**Risk:** the largest unresolved item is licensing/legal, not code; the "no CALs"
claim must not be treated as verified.
