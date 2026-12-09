# Blockers and explicit non-claims

Updated: 2026-12-07

Status meanings: **BLOCKED** means the required work cannot be completed in this environment, not that it is partially working. **IN_PROGRESS** means code exists but acceptance evidence is incomplete.

## Phase 7 release blockers (2026-12-09)

- **Reference benchmark lab:** host has 7.9 GB RAM total / 0.8 GB free and one 2-vCPU `NP-LAB-BASE` VM (Off); a same-host TSplus-vs-NetPlus run needs more RAM or a second VM. Runbook is in `docs/REFERENCE_LAB.md`; no speed/parity number may be claimed until it runs.

- **Production signing:** no CA certificate/HSM; delivery EXE/MSI are NotSigned. Lab self-signed test is not production.
- **Clean-VM lifecycle:** install/upgrade/repair/uninstall/rollback and updater apply are not accepted; delivery MSI is stale/unsigned.
- **Independent pentest:** outstanding.
- **Real AD/Entra/SAML and group/SCIM lifecycle:** absent; mock/fake only.
- **Licensed RDS/CAL and multi-user session load/soak:** absent.
- **F-001 Critical:** open/release-blocking. **F-020** is mitigated by the fresh step-up (`tests/integration/step-up.test.ts`, UI dialog; federated accounts fail closed). **F-019** is mitigated by the session-epoch guard (migration 023). Independent penetration/concurrency verification remains outstanding.
- **RDP/WAN TURN/drive/virtual printer/real webcam/app media/physical multi-display:** blocked/default-off.
- **Moderate dependency advisory:** i18next CVE-2026-63402 via file-manager; upgrade/replace.
- **Hosted CI/scheduled supply-chain run:** not observed; no Git remote.

## Phase 6 blockers (2026-12-09)

- **B-14 — real AD/Entra tenant:** no test tenant/domain; generic OIDC/LDAP is mock/fake-tested only. Group sync/SCIM, nested groups, IdP logout and automatic deprovisioning are absent.
- **B-15 — independent penetration test:** not funded/available; internal review only.
- **B-16 — load/soak:** no licensed multi-user RDS/host to produce session load evidence.
- **F-020/F6-01 (High):** mitigated 2026-12-09; every login starts with `reauth_at = NULL` and credential minting requires a fresh password/TOTP step-up. Residual: accounts without a local password fail closed; no browser E2E for the dialog.
- **F-001 (Critical, open/blocked):** no OS-level isolation; app-only capture is not a security boundary.
- EDR vendor adapter/detection and firewall enforcement/scheduler remain blocked; only read-only posture on this host exists.

## External / environmental blockers

### B-01 — TSplus runtime behavioral analysis and isolated Windows lab
- Only the official signed **TSplus bootstrappers** were downloaded (Ghidra 12.1.4 + JDK 21 were separately installed user-local for static analysis):
  - TSplus Remote Access `Setup-TSplus.exe` v19.50.0.0, SHA-256 `B731212FE1151CFFB54489D780DF338874AADCCD98AC5642EAF1A65F4ED47BC7`
  - TSplus Advanced Security `Setup-TSplus-Security.exe` v7.5.0.0, SHA-256 `33E781EB5F1A4EE34E71E888A83EF9D04BD2D4471AE70368F566049E6E524897`
- Both Authenticode signatures verify as `Valid`, signer `CN=TSplus SAS`.
- **Media resolved:** the official Windows Server 2022 Evaluation ISO is downloaded and verified at `D:\NetPlusLab\media\SERVER_EVAL_x64FRE_en-us.iso` (5,044,094,976 bytes, SHA-256 `3E4FA6D8...25325`).
- **VM created:** `NP-LAB-BASE` exists (Gen2, 2 vCPU, 2 GB startup / 1.5–3 GB dynamic, 50 GB VHDX). It was unbooted at the 2026-12-05 snapshot; the 2026-12-07 update below supersedes that (Windows Server 2022 Eval booted, `RDS-RD-Server` installed, `clean-os` checkpoint created).
- **Start blocker:** free RAM is 1.9-2.4 GB, below the 2.5 GB floor. Disk headroom is marginal (~57.7 GiB). Host-level feature/firewall changes still require elevation (error 740); VM management itself works under the Hyper-V Administrators token.
- Consequence: feature inventory and static REA evidence exist, but runtime TSplus workflow screenshots and the comparative performance baseline remain **BLOCKED** until the VM is started/installed. Do not claim parity percentages beyond "inventory coverage."
- **2026-12-02 update (REA):** the OpenCode REA MCP connection was repaired (connected, 207 tools) and lawful static analysis was performed: hashes/Authenticode, PE headers, six resources per bootstrapper, embedded manifest (`requireAdministrator`), managed CLI classification, and filtered installer strings. REA portable managed provider did not admit the CLI metadata (duplicate `#GUID` stream); no decompilation or protection bypass was attempted. Ghidra 12.1.4 + Temurin JDK 21 were installed user-local and checksum-verified; Ghidra is available for native PE but rejects the managed TSplus PE with managed_target_unsupported. Native GPL controls timed out at 330 s. No decompilation was produced. Runtime behavior remains **BLOCKED** for the reasons above. The 2FA URL returned a 976-byte Apache 404 HTML page, not a PE. Evidence: `research/evidence/rea-2026-12-02/`, `research/REA_EXECUTION_LOG.md`, `research/reports/TSPLUS_RUNTIME_BEHAVIOR.md`.
- **2026-12-05 P-006 update:** elevated follow-up: `Mount-VHD` on the lab VHDX succeeds (Attached=True) and VDS is running, but elevated `Mount-DiskImage` of the Server Eval ISO fails on D: and C: with `0x80070079` (semaphore timeout), not disk health. The official ISO hash is verified. `sources\install.wim` was extracted with 7-Zip 26.06 (4,340,202,461 bytes; XML byte-identical; index 2 = Standard Desktop Experience). `prepare-image.ps1 -WimPath` and `provision.ps1 -WimPath` now avoid ISO mounting, require a recorded WIM SHA-256 metadata file, and fail closed without it. No WIM apply has run; WIM metadata is recorded at install.wim.metadata.json and its SHA-256 independently matches; no VM was started (RAM 0.45-2.39 GB, 1.77 GB at the final WIM check, below the 2.5 GB floor; D: 41.97 GB after WIM extraction; other agents active). No OS/RDS/`clean-os`. See `docs/WINDOWS_LAB_STATUS.md`.
- **2026-12-07 update — lab booted, RDS-ready (evaluation grace only):** the VM started at 2 GB (dynamic 1.5–3 GB), first logon installed `RDS-RD-Server` and wrote `READY.txt`/`lab-state.json`, a `clean-os` checkpoint was created (2026-12-07 03:35), and **two concurrent independent RDP sessions** (`rdp-tcp#0 labuser1`, `rdp-tcp#1 labuser2`, both `Active`) were captured with `qwinsta`; the RDS grace key appeared on the first session. Evidence: `.data/windows-lab/evidence/rds-two-sessions-2026-12-07.txt` (git-ignored). This is Windows Server 2022 **Evaluation** + RDS grace with **no CALs** — lab `TESTED`, never VERIFIED. Remaining TSplus *runtime* comparison still needs an isolated authorized host and licensing.
- **2026-12-07 Phase 4 update — compatibility lab, legal limits and grace incident:** only the official Server 2022 Evaluation ISO is available; Server 2025 eval is not downloaded and licensed Server editions are absent. The VM is currently Running at ~1–1.5 GiB dynamic (~139 MB free at inspection) with ~1.7 GB free on the host, enough for the MSI lifecycle matrix but not for a stable agent/capture run. The x64 MSI clean lifecycle **PASSED every step** on Server 2022 Eval (`docs/PHASE4_COMPATIBILITY_BENCHMARK.md`): install 0.1.0 exit 0, reboot survival, upgrade 0.1.1, repair, uninstall exit 0; only the documented generated XML remains. A dirty-VM 0.1.0 attempt exited 1603 because a newer build was already present (contamination). The first clean JSON's `ok=false` was only the old preflight scoring; the green confirmation is `ok=true`. **Evaluation-integrity incident:** `clean-os` predates the first RDP logon (03:35 vs 03:44); restoring it reverted the guest to that state, so the RDS `GracePeriod` key is absent and the next RDP logon would start a fresh 120-day grace. Do not restore `clean-os` again and do not open new RDP sessions to re-prove two-session capability. The 180-day Windows evaluation is date-based and was not extended. No **deliberate** grace reset/extension, rearm, clock rollback, `termsrv.dll` patch, CAL/activation bypass or snapshot-based evaluation extension is permitted. TSplus bootstrappers were downloaded and statically verified earlier, but were **not installed, activated or authorized in this pass**; runtime remains **BLOCKED_POLICY**. The public-documentation delta is `research/reports/TSPLUS_V19_ARCHITECTURE_AND_LICENSING.md`. Production RDS (CALs, broker, licensed Server) remains **BLOCKED_EXTERNAL_COST**. Agent-on-Server, reconnect/service lifecycle and resource stability remain **NOT RUN**.

### B-02 — RDP compatibility transport
- Requires a vetted, maintained browser-to-RDP adapter (FreeRDP/Guacamole-class), a licensed Windows RDS/host environment, and a real session test.
- **2026-12-04 Phase 6:** a server-side Guacamole protocol scaffold now exists (`apps/api/src/transport/rdp-gateway/`): one-time tickets, bounded codec, guacd `select`/`args`/`connect`/`ready`, policy-to-parameter mapping, fail-closed tunnel bridge, targeted tests against a protocol-accurate fake guacd, and an opt-in live guacd probe. There is **no** route, browser client, admin target model, real guacd/RDS session, rendering, input or channel acceptance. See `docs/PHASE6_RDP_DEVICE_REDIRECTION.md`.
- No guacd/FreeRDP build is installed in this environment; the Docker daemon is not running and the isolated RDS host has not booted. WebSocket JPEG/WebP frame transport remains the only verified browser transport; it is not RDP.

### B-03 — Native WebRTC transport
- Requires native media stack (encoder/packetizer, ICE/STUN/TURN, codec compatibility), a test network matrix and Windows host capacity.
- **2026-12-07 product slice:** the API bridge is implemented and default-off (`WEBRTC_ENABLED=1`): real host screen JPEGs -> I420 -> VP8 via `@roamhq/wrtc`, signaling on the owner-only authenticated session WS, WS canvas fallback. A real Chromium probe decoded 4 frames/14,250 bytes from a real app; Node/libwebrtc decoded 11 frames. **Still BLOCKED:** TURN/coturn/TLS, WAN NAT traversal, >2 bridges, 960×540/15fps software VP8, audio/mic/webcam over WebRTC, recording/observer media, data-channel input, cross-browser matrix and a codec benchmark (PERF-003). No parity claim.

### B-04 — Remote printing / virtual printer
- Requires a signed virtual printer driver or a validated PDF pipeline plus a real application print test.
- **2026-12-07 local PDF slice:** `PRINT-001` renders the **session view** through the real Microsoft Print to PDF spooler, delivers it via the existing one-time transfer and serves it inline. Real smoke produced a 6,223-byte PDF. This is **not** an application print dialog, virtual/universal printer, queue/preview/cancel, RDP/Guacamole printing or Ghostscript; the signed-driver/app-print path remains BLOCKED. Evidence: `docs/PRINT_TO_PDF.md`, `docs/evidence/phase5-media-2026-12-07/print.pdf`.
- **2026-12-04:** the Phase 6 gateway maps `enable-printing`/`printer-name` only when deployment printing, `RDP_PRINTING_LICENSE_ACKNOWLEDGED=true` and application policy all allow it. No PostScript->PDF conversion, Ghostscript or RDP print test; the local PDF slice above is separate. Ghostscript (AGPL/commercial) remains a hard licensing gate.

### B-05 — OS-level application isolation (the critical acceptance gap)
- **2026-12-07 progress (Phase 2):** AppLocker was enforced in the isolated Evaluation VM with a path-rule policy; as standard user `labuser1` the allowed binary ran and the denied binary was blocked (event 8004); the previous policy was restored and the denied binary ran after reboot. The AppContainer adversarial probe now also measures no dangerous privileges, low integrity, parent-process/named-pipe/SCM/clipboard/junction/network/desktop denials, and proves the Job active-process limit (not AppContainer alone) is the child-process boundary. Two standard local users on the RDS VM could not read/write/delete each other's profile or write to System32. Evidence: `docs/PHASE2_ISOLATION_ACCEPTANCE.md`. **Still missing:** private desktop/per-user session worker, production AppLocker/WDAC distribution, product launch-as-user/credential vault (AUTH-008), AppContainer-in-RDS-VM acceptance, COM/handle duplication and Open/Save dialog escape tests, and a LocalSystem service config-ACL audit.
- **2026-12-07 progress:** the agent now reads the machine's effective AppLocker policy (`Get-AppLockerPolicy -Effective`, no elevation) and reports `not-configured`/`invalid`/`validated` with a non-fatal `applocker-effective-policy` check; on this host it honestly reports that no policy is applied. Lab enforcement is now evidenced, but production deployment does not exist.
- **2026-12-06 progress:** restricted launches now run inside the measured AppContainer boundary (real child token, session-directory-only file grant, per-launch profile deleted on exit). The adversarial probe measured file/registry/network/desktop denials, and a real portal launch of `winver.exe` produced a captured frame. This closes the file-boundary part only; the desktop/shell isolation gaps below remain, and only compatible executables run inside AppContainer.
- This is the hardest unresolved requirement. The current agent captures a single launched process window and kills its process tree, but does **not** provide a Windows security boundary against:
  - shell escapes, file-dialog access to other users' files,
  - child process spawning that is not allowlisted,
  - access to the interactive desktop, Explorer, Task Manager, PowerShell, or other users' sessions,
  - malicious apps executed by an authorized app.
- A real solution needs a dedicated Windows service + per-user session worker, restricted access tokens, a private desktop/window station, NTFS ACLs, AppLocker/WDAC policy, Job Objects as resource control (not the sole boundary), and RDS/VM isolation with correct Microsoft licensing. This requires an isolated authorized host/VM. **Do not mark the application isolation acceptance scenario complete until that is tested.**
- **Phase 4 VM-isolation result:** VM-per-app isolation is **BLOCKED_RESOURCE/POLICY**. The host has 8 GB RAM and ~10.5–12 GB free disk; nested virtualization is disabled; the eval VM cannot be snapshot-reset for high-risk tests because that rewinds evaluation/RDS timers; a licensed disposable VM is external cost. In-VM AppLocker/AppContainer remains **PARTIAL**, not a VM boundary. See `docs/PHASE4_COMPATIBILITY_BENCHMARK.md`.

### B-06 — Multi-user Windows sessions
- Windows 11/10 concurrent independent desktop sessions require Microsoft RDS licensing or per-user VM isolation. No termsrv.dll patching or licensing bypass is used.
- The current agent runs in one interactive session. It can launch multiple application windows, but it does not create multiple isolated Windows users.
- **2026-12-07 update:** on one Windows 11 host a Windows Server 2022 Evaluation VM (`NP-LAB-BASE`) now runs `RDS-RD-Server` and demonstrated **two concurrent independent RDP sessions** (`labuser1`, `labuser2`, both `Active`) in RDS **grace**, with a `clean-os` checkpoint. No RDS CALs, no deployment/broker, no production licensing; this is lab evidence only and is **not** VERIFIED multi-user parity.
- **Evaluation-integrity constraint:** the `clean-os` restore reverted the guest to before the first RDP logon, so the RDS `GracePeriod` key is absent; the next RDP logon would start a fresh 120-day grace. Do not restore `clean-os` again or open new RDP sessions just to re-prove two-session capability. The 180-day Windows evaluation is date-based and was not extended. Per-user NetPlus sessions remain blocked on HOST-009; production RDS is `BLOCKED_EXTERNAL_COST`. See `docs/WINDOWS_LAB_STATUS.md` §4.

### B-07 — Electron clients and installers
- A sandboxed Electron source shell exists (`apps/electron-client`) with a passing source E2E and unsigned NSIS/portable EXEs rebuilt after the dependency upgrade. On 2026-12-07 the source E2E (2/2) added setup-vs-portal preload separation, a portal print-only bridge, explicit portal/admin menu entries, anchored `netplus://admin`/`netplus://session/<uuid>` mapping to the configured server, attacker-link rejection and a sandboxed `window.open` child. The packages remain Authenticode `NotSigned`; no install/uninstall/upgrade test, packaged protocol-registration acceptance, tray acceptance or auto-update apply exists.
- The host-agent MSI exists but is unsigned and stale. On 2026-12-07 an elevated acceptance on one Windows 11 host proved install -> demand-start LocalSystem service -> enrollment -> control-plane connection -> automatic start -> stop/start -> uninstall, but the artifact still installs 32-bit under Program Files (x86), its payload predates the current wxs and the NETPLUS_ENROLL_TOKEN support, uninstall leaves service\NetPlusHostAgent.xml, and there is no per-user session worker or clean-VM test.
- **2026-12-07 Phase 3 build:** the build script now passes `-arch x64`, takes a numeric version and the WXS intentionally retains the generated service XML across major upgrades (the earlier `RemoveFile` rule broke the enrolled service); the config directory is restricted after elevation. Current-payload x64 MSIs (0.1.0/0.1.1) were built in `.data/installer-build` and statically verified (`x64;1033`, ProgramFiles64Folder; no RemoveFile); the checked-in delivery MSI is still the old 32-bit artifact. The 2026-12-07 MSI lifecycle matrix was run on the Server 2022 eval VM (`docs/PHASE4_COMPATIBILITY_BENCHMARK.md`); real agent apply/service capture remains **BLOCKED** on trusted signing, the per-user worker and agent-on-Server acceptance. Per-user worker design: `docs/SESSION_WORKER_ARCHITECTURE.md`; HOST-009 stays BLOCKED.
- Full Electron admin/native multi-window/printing parity and code signing require a signing certificate and more implementation; do not treat the shell as client parity.

### B-08 — Identity federation
- OIDC is implemented and tested against a loopback mock IdP. LDAP/AD simple bind, admin config, group→role mapping and JIT provisioning are implemented and tested against an injected fake directory client (`docs/LDAP_AD.md`). SAML, Kerberos/WIA, Entra-specific claims and real-AD/commercial-IdP acceptance remain; no real IdP/domain test environment is available.
- WebAuthn/passkeys are now implemented (server, DB migration `002_webauthn.sql`, browser UI, 9 integration tests, Chromium CDP virtual-authenticator E2E). Remaining: a physical authenticator test and an attestation/MDS trust policy. See `docs/WEBAUTHN.md`.

### B-09 — Advanced security product parity
- **2026-12-07 partial slices:** trusted browsers (SEC-005) are a tested, default-off software-key control; Defender status (SEC-006) and Windows Firewall readback/drift (SEC-007) are read-only control-plane-host views. None of these is full Advanced Security parity.
- **Still blocked/absent:** EDR vendor adapter/tenant, detection/response validation, ransomware guarantee, firewall enforcement/scheduler/alerting/GPO orchestration, hardware attestation/physical passkey acceptance, and row-by-row REF-014 evidence. The security center must label these as partial/read-only and keep REF-014 BLOCKED.
- WebAuthn/passkeys are implemented as a standalone identity control (`docs/WEBAUTHN.md`); physical-authenticator acceptance is pending.
- Trusted browsers are software-backed: XSS can sign, cloned profiles are not detectable, LAN HTTP is unsupported, and revocation is immediate only in one control-plane process. See `docs/TRUSTED_DEVICES.md`.

### B-10 — TLS termination / certificates
- The API speaks HTTP locally and is designed to sit behind a TLS reverse proxy (IIS/Apache/nginx/Caddy). No built-in certificate manager is included. WSS requires the proxy/server TLS configuration.
- Cookie `Secure` is enabled in production config, but production deployment must provide HTTPS.

### B-11 — Session recording / shadowing
- **Implemented (2026-12-06):** opt-in throttled frame recording with retention, admin list/download and audit; read-only live observation (`SES-007`) with a one-time 60 s ticket, a 15 min window, at most 2 observers, a visible owner notice, an instant owner stop, refusal and audit of every observer control message, and persistent start/end/expiry audit.
- **Consent model is notification-first:** the owner is notified and can stop observation, but there is no blocking pre-attach accept/deny prompt. No hidden monitoring exists.
- **Still absent:** shared observer registry for a multi-instance control plane (the registry is process-local), recording of observed sessions, and an axe sweep of the observer page.

### B-12 — File transfer / drive redirection
- **2026-12-07 shared folder slice:** persistent org-scoped shared folders are implemented server-side with ACLs (owner/org/restricted, direct+group grants, admin override), transactional quota, chunked upload/resume, SHA-256 dedupe, preview, rename, soft delete and audit. Evidence: `docs/SHARED_FOLDERS.md`, `tests/integration/shared-folders.test.ts` (10), `tests/unit/shared-folder-policy.test.ts` (8). This is **not** a drive: no drive letter, WebDAV/SMB, Explorer/Open-Save redirection, grant-editing UI, trash restore or AV/DLP engine.
- **Partial (2026-12-03):** server-mediated upload/download is implemented for a running session: API policy enforcement, one-time HMAC URLs, agent path confinement under the per-session folder and `allowedDirectories`, hash/size checks, audit and the session-page dialog. Evidence: `docs/FILE_TRANSFER.md`, `tests/integration/file-transfer.test.ts` (6 passed), host-agent unit tests and a real Windows filesystem smoke.
- **Still absent:** drive redirection, virtual drive letters, antivirus/DLP/content scanning, file preview, resumable transfers, admin transfer browser, cancellation, per-org disk quota, shared spool/HA, and real-application file-dialog acceptance. Do not advertise drive redirection or safe Open/Save behavior.
- **2026-12-04 Phase 6:** parameter mapping for a Guacamole RDPDR virtual drive (`enable-drive`, per-session `drive-path`, upload/download direction flags) is implemented and tested. No guacd drive, directory provisioning, quota, cleanup or browser file manager exists; `create-drive-path` is forced false.

### B-13 — Audio/microphone/multi-monitor
- **2026-12-07 media slice:** host audio **loopback** (WASAPI via MIT NAudio) and host **webcam preview** (AVICap32) are implemented and delivered owner-only over the authenticated session; a real smoke captured 86 non-silent audio chunks and 3 distinct 640x480 camera frames while a real app ran. Browser `PcmPlayer`/mic capture code exists but is not browser-E2E; microphone is a monitor to host speakers, and a published application still cannot see a virtual camera/microphone. Signed drivers (E2) and per-app audio remain BLOCKED. Evidence: `docs/HOST_MEDIA.md`, `docs/evidence/phase5-media-2026-12-07/`.
- Audio output/microphone **redirection into applications** and WebRTC media are not implemented.
- **Agent-mode multi-monitor is implemented (2026-12-06):** the host reports every display, a desktop launch targets a chosen monitor, and a running desktop session can switch monitors over the session socket without relaunch (`tests/integration/multi-monitor.test.ts`, 5 tests). Physical multi-head and per-monitor DPI acceptance has not been run, so the claim is protocol/UI level only.
- **2026-12-04 Phase 6:** `disable-audio` and `enable-audio-input` parameter gates are tested; no browser playback, `getUserMedia`, consent/mute UI or latency evidence exists. Guacamole 1.6.x has **no** true RDP multi-monitor (`GUACAMOLE-288` open, updated 2026-07-20); a `multiMonitor: true` policy is denied.

### B-14 — Windows packaged/UWP application discovery
- Windows 11 Notepad (`C:/Windows/System32/notepad.exe`) is a launcher for the Store package; the real process runs from `WindowsApps` and the starter exits. The agent process-tree/executable-path discovery returns `no_visible_window` for this class of app. Classic Win32 apps, Chrome, VLC, Firefox and Electron apps passed real-host capture. Do not claim universal application compatibility; a package/app-user-model launcher resolver is future work.

### B-15 — WGC helper deployment, encoding and signing
- The real WGC helper is a C# .NET Framework EXE compiled with the in-box `csc.exe`; the installer now bundles it, but it is **unsigned** and no clean-VM/AV/EDR scan is recorded.
- WGC is per-window only; full desktop sessions still use XCap GDI BitBlt and Desktop Duplication is not implemented. Software JPEG/WebP encoding is CPU-bound (8–15 FPS at 0.85 scale on this GPU); protected/DRM surfaces may fail. No hardware encoder, audio, printing or drive redirection.

## Internal remaining work (executable without external dependencies)

- Real-host acceptance evidence consolidation and opt-in Windows smoke test.
- Harden agent validation (process tree, forced cleanup, clipboard read/write real tests).
- Accessibility/mobile/PWA testing; Playwright smoke.
- Backup/restore scripts and restore verification.
- Feature matrix generator and specs for all 25 groups; SBOM (147 production components) and license inventory exist, `pnpm audit --prod` is clean point-in-time (0/183), but a maintained CVE programme and independent pentest are still missing.
- Electron signing/auto-update and host-agent MSI/service (unsigned shell and packaging exist).
- Local performance measurement of the WebSocket transport (without falsely comparing to RDP).
- Password-reset/invite flows, email delivery, API keys, more admin UI role management.

## Explicit non-claims

No custom cryptography is used. No security control has been claimed as complete merely because a UI or schema exists. TSplus proprietary code/assets were not copied. No deliberate trial restriction, activation, Windows licensing or security-protection bypass was used; the one inadvertent RDS grace-key removal by a snapshot restore is disclosed in B-01.

## Wave 0 truth pass — recorded discrepancies (2026-12-05)

Full record: `docs/TRUTH_PASS_2026-12-05.md`. Matrix regenerated from
`scripts/docs/generate_matrix.py`; 128 rows, 20 VERIFIED / 36 TESTED / 30 IMPLEMENTED /
12 IN_PROGRESS / 2 DISCOVERED / 27 BLOCKED / 1 N/A, 56 verified-or-tested (43.8 %),
41 open rows (27 BLOCKED, 12 IN_PROGRESS, 2 DISCOVERED).

- **W0-02 (open, documentation):** `PARITY_ROADMAP.md`/`PARITY_PROGRAM.md` previously
  claimed 43 open rows (28/12/3); the regenerated truth is 41 (27/12/2). Board text is
  updated; the roadmap body still lists SEC-002/SEC-003/OPS-007 for history.
- **W0-04 / W0-05 (open, documentation drift):** `GAP_ANALYSIS_2026-12-05.md` overstates
  test counts (SEC-002 "35 unit", OPS-007 "21 unit"). Measured: 27 and 18 unit tests.
- **W0-07 (resolved 2026-12-07):** the workspace Beta artifact is
  `75bf7e50…` (137,661,420 B), matching `NEXT_ACTION.md`; `4eb86ff7…` and the
  `faba7c00…` value in `CODE_SIGNING.md` are older builds no longer on disk.
- **Resolved:** committed JSON lagged its generator (SEC-002/003, OPS-007, HOST-011,
  HOST-007, TR-008); generator aligned to verified evidence and regenerated. TR-008
  multi-monitor was honestly downgraded IMPLEMENTED → BLOCKED (primary monitor only).
- Evidence commands: targeted unit 53 passed; real-Postgres integration 16 passed;
  host-binding 1 passed. No product code was changed in Wave 0.
