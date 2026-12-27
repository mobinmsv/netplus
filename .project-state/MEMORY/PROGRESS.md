## RDP language indicator + image-only fullscreen (2026-12-28)

- `RdpSessionPage.tsx`: added connected-state input language badge (`English`/`فارسی`) toggled
  once per `Alt+Shift` chord; on connect detects browser layout (or `en`) and sends RDP
  `keyboard_layout` (`0x409`/`0x429`) so remote starts in the same layout; removed the
  client-side typed-character/localStorage guess that could contradict the remote session.
- Added fullscreen button for desktop + RAIL: root requestFullscreen, hides header/notices/
  print outputs/RAIL toolbar/badge, only remote image visible, Esc exits (also auto-exits on
  disconnect), ResizeObserver refits canvas; CSS `:fullscreen` fallback hides non-stage
  children even before React state. Vendored IronRDP wrapper now exposes `keyboardLayout()`.
- Verified: `pnpm --filter @netplus/web typecheck`; `tests/unit/input-language.test.ts` 4
  passed; web build; local Playwright against real remote host in RAIL + desktop; real
  remote Windows 10 Edge RAIL (badge/typing matched before and after `Alt+Shift`, fullscreen
  image-only, Esc restores). Remote installed web `dist` hot-patched with backups (final
  `index-DL9GnTBm.js`, `index-BGiJDiLt.css`, chunk `ironrdp-master-BCcDfDhm.js`); no installer
  rebuild. Evidence: `docs/evidence/rdp-language-fullscreen-2026-12-28.md`.
- Open: badge is two-state client-side tracking (no RDP `LanguageImeInfo` push; remote layout
  changes outside `Alt+Shift` not reflected); installer still ships prior web bundle; stale
  `netplustest` session cleanup remains manual; full suite/E2E not rerun.

## Windows 10 RDP Wrapper status fix (2026-12-27)

- `install-rdpwrap.ps1` now checks `termsrv.dll` file-version build prefix as well as OS `CurrentBuild`, fixing false-negative RDP Wrapper verification on Windows 10 19045 (termsrv 19041.x). Beta.7 artifact `NetPlus-Setup-x64.exe` 362,654,720 B SHA-256 `6cd7cdcb5aa0af3f4b9e8796946fece50dc93e205b098b2fcc281530da9ba6cd` (NotSigned); GitHub release `v0.1.0-beta.7`. Verified AST, live Win11 `-Status`, simulated Win10 INI match, unit 6, typecheck.

## Installer missing-script fix (2026-12-27)

- Beta.6 embeds install/uninstall PowerShell scripts in the installer app and materializes them under LocalAppData; temp cleanup checks for running installer; Electron UI and missing-extracted-scripts harness verified.
- Release artifact `NetPlus-Setup-x64.exe` 362,654,720 B SHA-256 `3163f6a803877e35f84a3974d87466fda9fe18955c9d2acb3228694604605789` (0.1.0-beta.6, NotSigned); GitHub release `v0.1.0-beta.6`.

## RDP Wrapper auto-install + Manager host organization scope (2026-12-25)

- Installer payload auto-installs/verifies RDP Wrapper on Windows client hosts with before/after `-Status` checks; fixed registry ACL/idempotency bugs; live inactive->active cycle verified.
- Admin pairing approvals always create/hold an organization host; live MOBIN converted, API/web/scripts hot-patched, services repaired; final `NetPlus-Setup-x64.exe` 362,648,064 B SHA-256 `3c7b085e7364d64b5df055b24722eb4a07bf20f94d0a40c4ce790ec6fdffdc35` (0.1.0-beta.5, NotSigned).

## Email removal + custom Electron installer (2026-12-23)

- Removed email fields/SMTP notifications across app/API/UI/Manager/installer; username-only login and admin bootstrap; migration 031.
- Replaced Inno Setup with custom frameless Electron HTML installer + browse buttons + native C# bootstrapper;
  final `NetPlus-Setup-x64.exe` 362,648,064 B SHA-256 `3c7b085e7364d64b5df055b24722eb4a07bf20f94d0a40c4ce790ec6fdffdc35` (NotSigned).
- Verified typecheck/builds, unit 64 + integration 57 targeted tests, installer UI and host-only install/uninstall smoke.
- Open: clean-VM full installer acceptance, full suite/E2E, signing, RDS/CAL/TURN, live deploy recheck. See `docs/evidence/recording-desktop-manager-2026-12-23.md`.

# Current progress

**Updated:** 2026-12-05

- Phase 6 real WGC and browser RemoteApp desktop shell are merged and real-host verified on HOST-01.
- Final beta installer: `installer/windows/NetPlus-Beta-Setup-x64.exe`, 111,318,798 bytes, SHA-256 `41c7d019a5920dec5ca01bd1dfc0a4c3177572c75ac38050458405d3bfd379ad`, Authenticode `NotSigned`.
- In-place silent upgrade passed; services/health OK; installed API/agent/WGC helper/web hashes match the release bundle; Firefox and Chrome sessions passed from the installed product.
- Verification at that checkpoint: typecheck pass; unit 165 passed / 24 files; integration 62 passed / 13 files; desktop-shell E2E 2 passed.
- Evidence: `docs/evidence/phase6-real-app-acceptance-2026-12-04.md`, `docs/INSTALLATION_TEST_REPORT.md`.
- OpenCode optimization (2026-12-05): Superpowers, full UI/UX Pro Max, Understand Anything skills, selected ECC skills/agents, Graphify verified, global context rules and memory added. See `research/opencode-optimization/`.
- LAN/installer/UI hardening (2026-12-05): explicit LAN HTTP mode with `0.0.0.0` API binding, LocalSubnet firewall for Public Wi-Fi, CSP/HSTS disabled for HTTP, silent LAN config, upgrade stop/wait, persistent repair.json and Start Menu Repair, optional password change, full-window sessions, native-control de-duplication and portaled VibeFarsi dialogs. Final installer hash is recorded in `installer/windows/SHA256SUMS`.
- P-001 cursor/session fixes (2026-12-05): local pointer hidden over live canvas with a white Windows-style remote arrow; resize handles moved into an 8 px frame so restored/snapped edges are reachable; rAF pointer coalescing; frame-aspect fitting removes letterbox after a late frame settle; end session closes popups immediately and navigates without waiting for DELETE. Typecheck green; remote-pointer 11/11; full unit 234/30; desktop-shell E2E 9/9; real-host normal/max/snapped/resized probes 8/8 with one cursor and no letterbox; evidence `docs/evidence/p001-session-cursor-acceptance-2026-12-05.md`.
- SEC-002/SEC-003 network access controls (2026-12-05): org-scoped IPv4/IPv6 allow/deny + optional country policy enforced on login/WebAuthn/OIDC and every authenticated API/launch/reconnect; trusted-proxy-only X-Forwarded-For, loopback bootstrap, lockout confirmation, audited denials; optional local MMDB reader and DB-IP/MaxMind downloader with checksum + attribution. Evidence: `docs/NETWORK_ACCESS_CONTROL.md`; unit/integration/axe passing. Real licensed feed remains P-025.

Do not treat the installer/authorization matrix as production-ready.

## 2026-12-05 — Wave 0 truth pass + SEC-004 working hours

- Matrix regenerated from `scripts/docs/generate_matrix.py` after aligning it to verified
  evidence; `docs/TRUTH_PASS_2026-12-05.md` records the discrepancies.
- SEC-004: org/group/user working hours, stricter wins; enforced at launch and reconnect;
  admin CRUD + Security-page panel; unit 8 + integration 4 passing.

## 2026-12-05 — SEC-B expiring IP denials + lab VM guard

- `security_ip_denials` (migration 011) with auto-expiry; enforced in the access guard
  before allow policy and loopback bootstrap; admin CRUD audited.
- Evidence: unit 3, integration 2, typecheck green; docs/NETWORK_ACCESS_CONTROL.md.
- VM `NP-LAB-BASE` prepared (checkpoint pre-first-boot, 2.5GB start, auto-shutdown) and
  armed via scripts/windows/vm-boot-when-safe.ps1; not booted at 1.2GB free RAM.

## 2026-12-06 — TR-002 adaptive quality ladder

- The browser preset is the encoding ceiling; the control plane steps down when more than
  20% of frames in a 5 s window were skipped for a backed-up client socket, and steps back
  up after two clean windows (rungs: 30/65 → 23/55 → 15/50 → 15/45/x0.75).
- `AgentHub` now keeps per-session sent/dropped counters; `services/adaptive-quality.ts` holds
  the pure decision logic; session-page HUD shows `auto` while the ladder is below the ceiling.
- Evidence: unit 10 (adaptive ladder + hub counters), typecheck green, real agent session with a
  non-reading client stepped down through rungs 1–2; `docs/FEATURE_MATRIX.md` TR-002 now TESTED.
- Ceiling: the signal is send-side socket backlog only (no RTT/loss/fairness), JPEG only, and
  no P95 input-to-photon benchmark yet.

## 2026-12-06 — Implementation gap audit

- Full-suite audit against code, not the matrix: `docs/IMPLEMENTATION_GAP_AUDIT_2026-12-06.md`.
  It separates "no code at all" (RDS, VM isolation, audio, WebRTC, printer, SAML, farm, benchmarks),
  "code exists but incomplete" (AppContainer launch, AppLocker enforcement, ACL-only file boundary,
  unsigned installers, file-transfer resume/preview) and two stale matrix rows (SEC-012 already implemented
  + 70 passing tests; TR-003 has RDP page/gateway + 18 transport tests, only real guacd missing).
- Real suite count corrected: `pnpm test` = 529 passed / 2 skipped across 72 files (earlier 444
  counted only unit+integration and missed transport/security/performance).

## 2026-12-06 — Document truth pass + two missing evidence tests

- Matrix drift fixed: `TR-008` multi-monitor was `BLOCKED/"primary monitor only"` while monitor
  enumeration, launch placement, live switching and 5 integration tests existed; now `TESTED`
  (physical multi-head and per-monitor DPI still unverified). `PUB-007` claimed no EXE icon
  extraction while `services/app-icon.ts` is wired into `portal.ts`; limitations corrected.
- `BLOCKERS.md` B-11 (said shadowing absent) and B-13 (said multi-monitor absent) rewritten to
  match the code.
- New evidence: `tests/integration/auth-security.test.ts` recovery-code login (normalised code,
  single use, replay rejected, audited) and `tests/integration/session-messaging.test.ts`
  (admin message delivered as notice, session event + audit, 403 without `sessions.manage`).
- Shared `tests/helpers/ws.ts`; the shadowing spec now imports it instead of duplicating helpers.
- Suite: 328 unit + 116 integration = 444 passed, 1 skipped; typecheck green.

## 2026-12-06 — SES-007 read-only session observation (P-011)

- Admin with `sessions.manage` (or scoped `sessions.shadow`) starts a one-time, 60 s signed
  observation ticket on a live session; the owner gets a visible notice and a "پایان مشاهده"
  button that stops every observer immediately. Window is 15 min, max 2 observers.
- Observers receive frames, cursor, window state, metrics and display only; clipboard, files and
  owner notices are filtered in the hub, every control message is refused (`OBSERVER_READ_ONLY`)
  and the first attempt is audited. Input never reaches the agent.
- Grants end on owner disconnect (`owner_disconnected`), session end (`session_ended`), admin
  DELETE (`admin_ended`), owner stop (`owner_denied`), expiry (`expired`) and are recorded in
  `session_observers`, `session_events` and `audit_events`.
- Evidence: unit 10, integration 11 (read-only, replay, cross-org 404, limit, expiry, owner stop,
  owner disconnect), real agent session: 77 KB frame delivered, control refused, audit chain
  `shadow_requested/started/input_denied/ended`; typecheck and web build green.
- Limitation: notification-first, not a pre-attach approval prompt; process-local socket registry;
  observer page is not in the axe sweep yet.

## 2026-12-06 — ENF-004 AppContainer launch enforcement

- Restricted application launches now run inside the measured AppContainer adapter from
  `apps/host-agent/src/agent.ts` instead of the ACL-only restricted token. The per-launch
  profile is deleted on process exit and on terminate (`withProfileCleanup`), the app's
  working directory is the session directory (the only path granted to the package SID), and
  any AppContainer failure fails the session instead of silently downgrading to ACL-only.
- Evidence: `tests/windows/appcontainer.test.ts` 4/4 opt-in (token, capability, visible window,
  adversarial file/registry/network/desktop denials), `tests/unit/agent-appcontainer-cleanup.test.ts`
  2/2, and a real portal launch on DEMO-HOST with `fileBoundary: "appcontainer"`: `winver.exe`
  window found and an 18 KB JPEG frame received.
- Compatibility measured: winver/mmc show windows; charmap exits 0 without a window; notepad
  crashes; mspaint/regedit fail process creation. Restricted sessions therefore work only for
  compatible executables; full OS/desktop/shell isolation and a per-desktop worker remain open.
- Matrix: ENF-004 and ENF-006 moved from BLOCKED to IN_PROGRESS with the updated evidence.

## 2026-12-06 — UI-011 observer axe coverage and contrast fix

- The supplemental accessibility sweep now covers 15 admin/portal routes including
  `/admin/sessions/:id/observe`; `E2E_A11Y_FULL=1 pnpm exec playwright test tests/e2e/accessibility.spec.ts`
  reports 0 serious/critical violations on every route.
- The sweep found a real contrast bug: the observer notice strip (and two equivalent notices in
  `SessionPage.tsx`) used `text-amber-800 dark:text-amber-200` on a tinted strip. Lapis is the dark
  theme while the browser scheme is light, so the dark text was measured on a dark tint. They now use
  the semantic `warning` tokens.
- Known E2E drift recorded honestly: the accessibility session-canvas keyboard test fails because the
  RemoteApp shell hides the canvas until the first real frame, and `tests/e2e/desktop-shell.spec.ts`
  fails 9/9 because its mocked pages redirect to /login. Both need a repair pass; the AGENTS.md
  "8 E2E passing" claim is stale until then.

## 2026-12-06 — REF-006 chunked resume, cancel and inert preview

- Upload protocol split into create/resume → append chunk → complete. The server
  is the source of truth for the accepted offset; a stale offset returns
  `FILE_OFFSET_MISMATCH` with `details.receivedBytes`, and the browser continues
  from there. The final SHA-256 and size are verified before the agent is asked
  to fetch the spool.
- Owner cancellation (`POST /files/:transferId/cancel`) deletes the spool and
  closes the one-time token's window; a download callback that loses the race no
  longer leaves a spool file behind.
- Preview (`?preview=1`) is allow-listed by extension to text/plain and four
  image types, capped at 512 KB, served inline with nosniff + sandbox CSP, and
  audited as `file.previewed`. HTML/SVG/PDF remain attachments.
- Tests: 3 new integration tests (11 total in the file), zero-file roundtrip
  covered; `pnpm test` 534 passed / 2 skipped; typecheck green.

## 2026-12-06 — AUTH-009 LDAP/AD simple bind

- Wired the parked directory slice into the product: migration 013, the LDAP
  adapter, public status/login routes, admin read/update/test routes and the
  `/admin/identity` page. The login page offers a directory button only when a
  provider is configured and enabled.
- Added RFC 4515 escaping, single-expression filter validation, unique-result
  search, a separate user bind, encrypted bind password, explicit group→role
  mapping (full DN or RDN), JIT provisioning with a no-local-email conflict
  guard, and refusal when the linked account has local TOTP/lockout/suspension.
  Fixed the parked group-mapping code so an `attr=value` mapping such as
  `CN=NetPlus Admins` matches the group DN's RDN.
- Tests: 43 new unit tests (filter/config/adapter) + 5 integration tests
  (password non-leak, invalid mapping, JIT once + role + audit, disabled
  provider, TOTP refusal). `pnpm test` 582 passed / 2 skipped across 77 files;
  typecheck and web build green.
- Honest limits: fake directory client only, no real AD/Entra acceptance,
  Kerberos/WIA, nested/primary AD groups or directory MFA step-up; single-org.

## 2026-12-07 — Bucket 1 evidence slices (ENF-005 readback, HOST-010 signing rehearsal)

- ENF-005: the host agent now reads the machine's effective AppLocker policy
  (`Get-AppLockerPolicy -Effective -Xml`, no elevation) and compares it with the
  generated intent document. Only an exact `Enforced` match is `validated`;
  empty → `not-configured`; partial or `AuditOnly` → `invalid`; cmdlet failure →
  `invalid`. A non-fatal `applocker-effective-policy` check degrades health;
  AppContainer stays the only fatal file boundary. Verified on this host:
  `not-configured` ("none of the N NetPlus rules; child-process control is not
  applied"), which is correct because no policy is deployed.
- Admin: `GET /admin/hosts` now returns `isolation: { reported, health }` via the
  already-existing `hostIsolationSummary`, drops raw `capabilities` from the
  list response, and the hosts card shows isolation status, AppLocker readback
  state and the file boundary.
- HOST-010: the existing lab signing pipeline was run against copies of the
  three real delivery artifacts. All three verified `SIGNED_UNTRUSTED_LAB`
  (untrusted root, no RFC3161 timestamp); the delivery files remain `NotSigned`.
  Current unsigned hashes: Server `2d1a279b…`, MSI `379d0096…`, Beta
  `75bf7e50…` (137,661,420 B) — the Beta value resolves truth-pass item W0-07.
- Real restricted-mode wiring was exercised with a generated policy file:
  `runIsolationHealthCheck` returned `degraded` with
  `applocker-effective-policy:ISOLATION_APPLOCKER_NOT_ENFORCED`,
  `appLockerPolicy: not-configured`, `approved-executables: ok` — so the
  missing policy degrades health without blocking a launch.
- Tests: 7 new unit tests; `pnpm test` 589 passed / 2 skipped across 78 files;
  typecheck and web build green.
- REF-018 apply/rollback was NOT done: it is P-041 (service-safe apply, restart,
  previous-version restore), a real feature, not evidence work.

## 2026-12-07 - HOST-009 host-agent service lifecycle acceptance

- Added `scripts/windows/test-host-agent-service.ps1` (elevated lab harness,
  not shipped) and ran it once on this host: MSI install, demand-start
  LocalSystem service, enrollment with a one-time token, control-plane
  connection, automatic start, stop/start and uninstall all passed.
- `configure-host-agent.ps1` now accepts the one-time token in
  `NETPLUS_ENROLL_TOKEN`, so it is never passed on a process command line.
- Server evidence: host `1442d02a-775d-42b4-8023-e04cced67a95` was created with
  `connected_at` 22:35:25Z and `last_seen_at` 22:35:35Z; the row was deleted
  after the run and DEMO-HOST's hostname restored.
- Honest gaps: the artifact installs 32-bit from a payload older than its
  source, uninstall leaves `service\NetPlusHostAgent.xml`, hostname uniqueness
  blocks a second agent on one machine, no per-user session worker, no clean-VM
  test. HOST-009 stays BLOCKED.
- Tests: no new unit tests (the harness is the test); `pnpm test` unchanged at
  589 passed / 2 skipped.

## 2026-12-07 - ENF-009/REF-016 multi-user RDS lab (eval grace)

- Booted NP-LAB-BASE (Server 2022 Eval Desktop Experience) at 2 GB dynamic and
  completed RDS-RD-Server install via first-logon; READY.txt/lab-state.json ok.
- Demonstrated two concurrent independent RDP sessions (labuser1 Active,
  labuser2 Active) captured by qwinsta; RDS grace key present; clean-os
  checkpoint created; VM cleanly Off.
- Evidence: .data/windows-lab/evidence/rds-two-sessions-2026-12-07.txt
  (git-ignored).
- Honest gaps: evaluation OS + RDS grace, no CALs, single standalone host, two
  users, no per-user app isolation -> lab TESTED, not VERIFIED.

## 2026-12-10 - one-click host pairing (operator request)

- Replaced token entry in the per-session Start Menu launcher with an
  agent-initiated pairing request: `--pair` archives the old config, opens
  `/admin/host-pairings/<id>` and polls for approval.
- Approval needs `hosts.enroll` plus fresh step-up; same-hostname re-pair
  replaces the host row in place (stable hostId, new public key).
- Verified by integration test 3/3 and one real installed-launcher run against
  the demo API (`agentsOnline=1`). Evidence:
  `research/competitive/evidence/host-pairing-2026-12-10.log`.
- The installed artifact lacked `scripts/start-host-agent.ps1` (the Start Menu
  target); it was copied from the repo for this host. Future installer builds
  include the current source.
- Not verified: clean-VM upgrade, HTTPS/Caddy pairing origin, UI-driven step-up.

## 2026-12-10 - desktop capture speed pass

- Added WGC monitor capture (`CreateForMonitor`) for full desktop sessions,
  labelled `wgc-monitor`, with GDI fallback. Same-host 1600x900:
  GDI capture+encode P50 65.6 ms -> WGC encode P50 15.5 ms; live encodeMs 69 -> 19.
- Replaced the fixed 70 ms `Atomics.wait` focus stall with a 2 ms poll and added
  a 250 ms capture burst after discrete input. Mouse moves do not hold the burst.
- Fixed an unhandled stdin EPIPE that could crash the agent when a hardware
  H.264 encoder exits. Tested encoders: AMF runtime missing, QSV no device,
  MF ~4.8 fps; libx264 remains latency-worse than JPEG.
- WebRTC not enabled: the current bridge re-encodes JPEG->VP8 in the API at a
  15 fps cap, which adds a hop; no native agent->browser WebRTC exists.
- Evidence under `research/competitive/evidence/E-004-*`, `E-005-*`.

## 2026-12-10 - full suite after the speed pass

- `pnpm test`: **826 passed + 3 skipped, 104 passed + 1 skipped files, 0 failed**
  in 618.59 s. Includes the 3 host-pairing integration tests and the 2 WGC
  targeting tests.
- Typecheck (api/web/host-agent/shared) and the web/host-agent builds are green.
- The WGC monitor change is manually verified on this host; the full suite does
  not exercise a real monitor capture (Windows-only, manual evidence in
  `research/competitive/evidence/E-004-*`).

## 2026-12-10 - input latency after the focus/burst fix

- Same harness (real API/agent, headless Chrome, JPEG, marker):
  clean run **P50 75.3 ms / P95 92.0 ms / P99 104.1 ms, 30 samples, 0 failures**
  versus the 2026-12-09 baseline 106.6 / 136.6 ms.
- A prior run under load was P50 89.1 ms with 4/20 failed toggles; the benchmark
  is environment-sensitive. Evidence: `research/competitive/evidence/E-006-*`.
- Not camera/photon, not WAN, not an RDP/TSplus comparison; no "maximum" claim.

## 2026-12-10 - DXGI partial frames end-to-end

- Implemented `--dxgi --partial` union dirty/move-rect crops, full resync,
  persistent RGB buffer and reusable staging.
- Added partial frame metadata to the shared frame header, the Node wrapper's
  bounded ordered queue, agent crop scaling/gating and browser owner/observer
  compositing with seq/gap recovery.
- Fixed `CopySubresourceRegion` being declared as HRESULT (it returns void).
- Live page: 14 FPS / 111 KB/s with DXGI monitor partial on a test session;
  motion-fixture harness 2.73 FPS / 97% CPU on the active host. Not a clean
  benchmark; WGC remains default; no FPS claim.
- Evidence: E-009, E-008; docs/DXGI_DUPLICATION.md.

## 2026-12-10 - full suite after partial frames

- `pnpm test`: **829 passed + 3 skipped, 105 passed + 1 skipped files, 0 failed**
  in 771.35 s. Includes the new partial-frame roundtrip test.

## 2026-12-10 - recording + DXGI partial (option 2)

- Recording no longer disables partial frames. The agent passes a 1 s full
  interval; the helper sends full keyframes, the gateway records only complete
  frames and forwards partials.
- Live session: DXGI partial active on the real recording app, 6 FPS /
  102 KB/s at 1414x795; 50 full recorded JPEGs (~1/s); active union 1093x706.
- Trade-off: ~1 fps audit recording, not 30 fps; H.264/WebRTC full-only.
  WGC remains default; no clean FPS claim.
- Evidence: E-010.

## 2026-12-10 - DXGI tile atlas (option 3)

- Replaced the union crop with 128x128 dirty tiles in a single atlas (max 64,
  full fallback >60% area). Browser composites each tile; agent encodes once.
- Live recording app: DXGI tile, 3 tiles/256x256, 10 FPS/60.3 KB/s, encodeMs 4;
  recording received 272 complete frames. Screenshot correct.
- WGC 2 FPS / union 6 FPS / tile 10 FPS under the active host; not a clean
  3-run matrix. WGC default; tile opt-in; no FPS claim.
- Evidence: E-011; docs/DXGI_DUPLICATION.md.

## 2026-12-10 - tile stale-partial ordering fix

- Cause: browser full-frame handling cleared partials that arrived after the
  full; later partials hit a sequence gap and were ignored until the next full.
- Fix: one ordered bounded queue for all binary frames in owner and observer;
  full resets the canvas in order, later partials apply; 64-frame overflow waits
  for a full.
- Real tile session 12 tiles/512x384; screenshot correct; FPS host-bound (1 in
  the active run, 10 earlier); tile remains opt-in/WGC default.
- Evidence: E-012.

## 2026-12-10 - WGC staging readback fix (default path)

- Root cause of the ~1.5 fps default path: byte-wise reads from uncached mapped
  D3D11 staging memory in the helper (copy+hash 394-714 ms).
- Fix: one Marshal.Copy into a reused cacheable buffer, then hash/convert from
  RAM. Helper-only motion 1.16-1.49 -> 3.49 fps (~110 ms steady); end-to-end
  browser 1.28-1.42 -> 6.36 fps, agent 8.2 fps, frame age 20/40 ms P50/P95.
- Host still loaded (paging, 17.6 GB commit); one run, contaminated.
- Tile partial remains OFF/REJECTED_UNVERIFIED for default (stale regions).
- Evidence: E-013; docs/competitive/parity/performance/.

## 2026-12-10 - desktop/session feasibility evidence

- Host is Windows 11 Pro: session 0 services, one active console session (2),
  RDP listener; no RDS/CALs.
- Private desktop probe: `CreateDesktop` on WinSta0 stays in session 2;
  WinForms window real (12 windows) but not the input desktop; PrintWindow
  black; WGC helper `target window is not valid`. REJECTED as isolation.
- Shared-console desktop acceptance: real desktop, Win+R launched Notepad,
  Alt+Tab changed the host foreground, reconnect preserved windows; remote
  input changed the host console -> isolation FAIL by design.
- Docs: docs/competitive/parity/desktop/ (mission, session research, isolation,
  broker/worker design, capture compatibility, security, acceptance, status,
  blockers). Evidence: E-014.
- Next: worker/service split (HOST-009) for correct capture location; RDS host
  or VMs are the only path to per-user isolation.

## 2026-12-10 - desktop input fixes (Win / Alt+Tab)

- Found: the web client treated Ctrl and Meta as one modifier and silently
  dropped Meta+R/L/T/W, so Win+R could not reach the desktop; an earlier
  acceptance claim was invalid (the Notepad was pre-existing) and E-014 was
  corrected.
- Fixed: only Ctrl suppresses browser shortcuts; Meta combos now go to the
  session. Added Win and Alt+Tab toolbar buttons because the local OS
  intercepts those physical keys before the browser.
- Verified on the shared console: Win button opens Search/Start, Alt+Tab button
  changes the host foreground, remote Win+Down minimizes (iconic=True),
  Alt+Space/M/arrows moves the window. Maximize/pointer drag still unverified.
- Web typecheck/build green; no full suite after the UI change.

## 2026-12-10 - Windows Session Supervisor (CYCLE 03.2)

- Added `session-supervisor.ts` (pure lifecycle/backoff/ownership), `wts-session.ts`
  (WTS/token/job koffi bindings), `supervisor-platform.ts` (session SID, spawn,
  pipe, registry, JSON logs), `worker.ts` (HMAC worker bootstrap) and
  `supervisor.ts` (CLI entry). Build now emits dist/worker.js and dist/supervisor.js.
- Worker spawn uses the real token path (duplicate + verify session/SID +
  CreateProcessAsUser + kill-on-close job); same-session spawn is a dev fallback only.
- Verified: 14 unit tests and 5 real-Windows tests (spawn/hello/heartbeat,
  worker kill -> restart, graceful stop, forced supervisor kill -> job kills
  worker + stale record cleanup, wrong SID/session refusal). Typecheck green.
- Not verified: SYSTEM WTSQueryUserToken/cross-session spawn, pipe DACL across
  users, service install, capture engine behind the pipe.
- Evidence: E-015; docs/competitive/parity/desktop/SUPERVISOR_IMPLEMENTATION.md
  and SESSION_LIFECYCLE.md.

## 2026-12-10 - real Windows session worker + supervisor hardening

- Worker diagnostics: real session 2/SID/WinSta0\Default, 64-window
  EnumDesktopWindows (truncated), 135-process session snapshot, clipboard
  availability (no contents), 400x225/6852-byte capture probe, 0 handle delta
  over 20 enumerations. 8/8 Windows tests.
- Supervisor hardening from the independent security review: bounded pre-auth
  pipe connections (8 s, no worker exit on failed auth), protected state dir
  under ProgramData/NetPlusHostAgent + SYSTEM ACL, named-mutex singleton,
  5-minute circuit breaker instead of a permanent failure latch, exception-safe
  stop, public-only config, suspended-process session check, monotonic clock,
  async log stream, pre-auth message guard, TOKEN_USER pointer fix.
- 20 unit + 13 Windows tests pass; full suite running/see E-016.
- Pipe default DACL measured to include Everyone/Anonymous read; explicit
  native SDDL and GetNamedPipeClientProcessId remain pending.
- Worker does not stream frames or inject input yet.

## 2026-12-10 - secure supervisor-worker IPC (CYCLE 03.4)

- AF_UNIX bind failed EACCES on this Node/Windows build; replaced with a native
  pipe guard (NetPlusPipeGuard.exe) that creates the public pipe with an
  explicit SYSTEM+session-user SDDL and proxies to the worker's internal pipe.
- IPC v2: mutual HMAC hello, then ordered frames with HMAC-SHA256; replay,
  out-of-order and tampered frames close the channel; 1 MiB limit.
- Requests: UUID correlation, allow-list identity/windows/status/capture,
  50/s, 10 s worker / 5 s supervisor timeout, cancel-ack; no privileged op.
- Tests: 31 unit + 14 Windows, including malformed/oversized/wrong proof/wrong
  session/SID, concurrent requests, forbidden op, cancel, replay, ACL SDDL.
- Residual: same-user boundary, guard internal pipe, GetNamedPipeClientProcessId,
  SYSTEM/cross-user run, capture engine/input not attached.
- Evidence: E-017; docs SECURE_IPC_IMPLEMENTATION.md, IPC_SECURITY_TESTS.md.

## 2026-12-10 - worker capture/input (CYCLE 03.5)

- Worker now runs real WGC monitor capture itself (helper spawned in the worker
  session): 400x225 JPEG/6,437 bytes, source wgc-monitor, session-bound; GDI
  monitor fallback.
- Worker input ops over the authenticated IPC: Win+R/text/Enter launched a real
  cmd/Windows Terminal (host process verified); mouse move/click; focus,
  minimize/maximize/restore, move (18,26 -> 118,106), resize (834x627);
  Alt+Tab changed the real foreground (0xc0466 -> 0x1034e).
- Window handles are session-checked (ProcessIdToSessionId); a bogus/foreign
  handle is rejected, worker stays alive. Reconnect spawns a new worker and
  captures again in the same session.
- Cross-session live test BLOCKED: one interactive session on Windows 11 Pro.
  Browser/control-plane streaming and browser input routing are not attached.
- Evidence: E-018; docs CAPTURE_INPUT_SESSION_RESULTS.md.

## 2026-12-10 - Windows isolation/security acceptance (CYCLE 03.6)

- Security acceptance (real worker): session 1, WinSta0/Default, Medium 8192,
  non-elevated, non-AppContainer, admin absent, no SeDebug; SYSTEM winlogon
  terminate denied; SAM unreadable; HKLM\SECURITY denied; HKCU allowed;
  public pipe deny NU/AN + ReadWrite for SYSTEM/user; job active 3; worker kill
  leaves no guard and the supervisor stand-in alive.
- 12 required security tests mapped: wrong proof/malformed/oversized/replay/
  crash/reconnect/same-user PASS or expected; cross-session/input/capture
  leakage BLOCKED (one interactive session); service boundary BLOCKED.
- Fixed: one-frame parser, creationTime 0 fail-closed, state-dir owner/ACL,
  pipe deny Network/Anonymous + ReadWrite, guard env override removal, AF_UNIX
  removal, capability gate, KAT, inbound/status rate bounds.
- Docs: ISOLATION_ACCEPTANCE_MATRIX.md, SECURITY_TEST_RESULTS.md,
  SECURITY_FINDINGS.md; evidence E-019.
- Same-user isolation REJECTED; private desktop REJECTED; per-user/multi-user
  BLOCKED_EXTERNAL; SYSTEM service IMPLEMENTED_UNVERIFIED.

## 2026-12-10 - Isolation acceptance audit follow-up

- Independent security audit found A-01..A-09; fixed A-01 (token probe ABI:
  groups offset 8/stride 16, privileges 4/stride 12), A-02 (exact ACL masks:
  D:P, 0x12019b SYSTEM/user, NU+AN 0x1f019f, no other allow; guard live
  readback; external second open impossible ERROR_PIPE_BUSY), A-03 (capture/
  security.probe/status capture/startup status capability gate + negative test),
  A-04 (kill worker with client open; bounded guard wait), A-05 (identity.pid,
  worker hello-ok proof verified by the test client, whoami cross-check), A-07
  (64 frames/drain), A-08 (creation time captured while suspended; no PID-only
  fallback kill), A-09 (SAM openSync, canonical SystemRoot validation).
- Corrected evidence: adminGroup is deny_only, not absent; no SeDebug present.
- Windows suites: 17 passed (2 security acceptance incl. capability denial).
- A-06 reparse-point state dir and independent cross-process ACL read remain
  open service residuals (S-03/S-07).

## 2026-12-10 - Windows user discovery / host capability (MULTI-USER 01)

- Read-only collector: CIM Win32_UserAccount/LogonSession/LoggedOnUser +
  Win32_ComputerSystem, WTS session table, registry OS/RDS/BIOS facts.
- Real host: 7 local accounts (SID/disabled/guest), 3 sessions (1 active,
  listener, services), WORKGROUP, client OS -> no/1, no domain users.
- API: GET capability (cached), POST capability/refresh, POST users/discover;
  new hosts.discover permission; org scoped; CSRF; 6/min; audit counts only;
  agent result schema-validated; malformed/offline paths tested.
- Tests: 16 unit + 4 integration + 1 real Windows.
- NetAPI/LSA evaluated but not shipped (koffi USER_INFO_1/entriesread=0;
  LSA->WTS mapping unproven); documented. Domain/RDS/multi-user BLOCKED.
- Docs: MULTI_USER_DISCOVERY.md, WINDOWS_HOST_CAPABILITIES.md,
  MULTI_USER_LIMITATIONS.md; E-021.

## 2026-12-10 - Multi-user session broker (MULTI-USER 02)

- Migration 025: windows_identities (SID key, no credentials), sessions.windows_sid,
  shared-console partial unique index, session_workers, session_connections.
- Broker: SID ownership + capability-gated allocation; one shared-console
  session per client host; second owner HOST_SINGLE_SESSION_IN_USE; RDS without
  a per-session worker MULTI_USER_WORKER_UNAVAILABLE; capacity 1/exhausted and
  unknown-CAL rules; duplicate login reuse; create/attach/detach/disconnect/
  reconnect/logoff/recover.
- APIs under /portal/windows + admin windows-identity link; Windows LogonUser
  auth endpoint (opt-in, no credential storage; invalid path tested).
- Tests: 11 unit + 6 integration (real Postgres + fake agent); Windows discovery
  opt-in test 1 passed with corrected 7-account attribution/logon types.
- Real two-user/RDS remains BLOCKED_EXTERNAL; Kerberos/NTLM SSO NOT_IMPLEMENTED.
- Docs: MULTI_USER_SESSION_BROKER.md, MULTI_USER_AUTHENTICATION.md; E-022.

## 2026-12-10 - Multi-user frontend scope (MULTI-USER 04)

- Dedicated multi-user dashboard/application admin panel NOT_IMPLEMENTED.
- Existing full desktop + published app modes verified (E-020); broker APIs
  ready (E-022). Two-session browser E2E BLOCKED_EXTERNAL (no RDS/VM).
- Docs: MULTI_USER_FRONTEND.md, APPLICATION_PUBLISHING.md,
  MULTI_USER_E2E_TESTS.md; E-024.
- Broker concurrent-duplicate test de-flaked (accepts 201/409 loser, then a
  sequential reuse must be 201); 6/6 integration green.

## 2026-12-10 - Multi-user dashboard (MULTI-USER 05)

- /admin/multi-user: host capability overview, real Windows user discovery +
  search, my broker sessions with attach/disconnect/reconnect/logoff
  (confirmation + backend refresh), selected-user allowed apps.
- Uses existing APIs; permission hosts.discover enforced server-side; admin
  users list now returns windowsSid.
- Tests: 3 mocked Playwright tests pass; web build + API typecheck pass.
- Two-session real acceptance remains BLOCKED_EXTERNAL.

## 2026-12-10 - Running applications API (MULTI-USER 06)

- GET /portal/windows/applications: owner-scoped app sessions with metadata,
  SID/session/PID/lifecycle/worker, opaque windowRef; executable path only with
  applications.read. POST /sessions/:id/window (min/max/restore/focus) with
  owner+SID checks and app-only refusal. Agent focus action.
- Dashboard running-apps section with lifecycle buttons + backend refresh.
- Tests: 7 integration + 4 dashboard E2E pass; build/typecheck pass.
- Two-user concurrent windows remain BLOCKED_EXTERNAL.

## 2026-12-11 - Real per-session worker foundation (MULTI-USER 09)

- Non-elevated host; supervisor ran in the current user session: WTS discovery,
  worker PID 3780 in session 1 with the correct SID, worker_ready over
  authenticated IPC, WinSta0\Default, 400x225/12,234 B capture, clean teardown.
- SYSTEM service/WTSQueryUserToken/second session remain BLOCKED (no elevation,
  no RDS/VM). Admin diagnostic script: scripts/windows/run-session-supervisor-admin.ps1.
- Evidence E-029; test matrix/blockers updated.

## 2026-12-11 - Windows local account management vertical

- Agent NetAPI module (`windows-accounts.ts`): elevation precheck, local SAM
  list with SID/groups (Administrators/RDP)/sessions/description, create
  (standard flags, optional RDP only), enable/disable (USER_INFO_1008), delete,
  protected SIDs (current/SYSTEM/admin 500/Guest 501/503-504/builtin groups).
- Protocol `host.accounts.request/result`, strict shared zod, API routes with
  hosts.read (list) / users.write (mutations), CSRF, rate limit, org scope,
  audit without password; 409 BLOCKED_PRIVILEGE mapping; Admin UI page.
- Tests: 10 unit + 7 integration pass; opt-in Windows test measured
  BLOCKED_PRIVILEGE (agent non-elevated) and skipped mutations. Full suite
  933 passed + 3 skipped.
- Elevated create/disable/delete on a disposable lab remains pending.

## RDP-first foundation, automatic Windows accounts and RAIL wallpaper (2026-12-21)

- Product flow is now application-driven: `/app/:applicationId` launches IronRDP/RDCleanPath
  `desktop` (full RDP) or `remoteapp` (RAIL) from `applications.kind`, without manual RDP targets.
  Manual target CRUD/API, legacy guacd `/ws/rdp` route, `/rdp/:targetId`, `/session/:id`, `/sessions`
  and `/handoff` are retired from product routes/UI. `RDP_GATEWAY_ENABLED` defaults on as a
  kill-switch; `RDP_ALLOWED_TARGETS` is no longer required.
- Host agent reports RDP port + pinned leaf certificate SHA-256 (local X.224+TLS probe), elevation
  and RemoteApp sync state; API stores `host_rdp_state`, derives address from the authenticated
  agent peer and syncs deterministic `NetPlus_<appId>` allow-list entries.
- Automatic Windows local accounts (`user_windows_accounts`, `users.windows_password_version`):
  creation provisions every online eligible host (rollback + fail closed if none/failure), login
  reconciles missing/pending accounts, password change/admin reset push `set-password`, suspend/
  delete disable and reactivate enables (`set-enabled`). Passwords remain in memory only. New
  portal usernames are Windows-valid 3–20 chars. Launch guard requires synced/enabled account
  and RemoteApp path.
- RDP launches create `sessions.transport='rdp'` + `rdp_launches` records, use one-time gateway
  tickets bound to launch/JTI, atomic DB consume and pinned certificate; relay sockets close on
  session termination/revocation; sweeper/admin/portal session lifecycle works on RDP rows.
- RAIL wallpaper: rebuilt pinned IronRDP WASM (commit `afe191d7...`) with transparent RAIL
  background, opaque window pixels, alpha-preserving RAIL canvas draws; authorized wallpaper proxy
  reads profile `TranscodedWallpaper` or default `img0.jpg` (8 MiB cap, cache + ETag/304).
- Verified on the Windows 11 lab host with an elevated agent: automatic report (port 3389, leaf
  SHA-256 `26bb81b4...b1d4`, Elevated), automatic RemoteApp registry sync, auto-created `labuser`
  in Remote Desktop Users, real `LogonUser` password change/reset and suspend/reactivate,
  remoteapp/desktop launches, Notepad over the real Windows wallpaper (transparent canvas corners
  `[0,0,0,0]`), typing/minimize/restore/maximize/relaunch, desktop RDP mode, and admin UI status.
  Evidence: `docs/evidence/rdp-ironrdp-remoteapp/09`…`18` + `2026-12-21-acceptance.md`;
  docs: `docs/RDP_IRONRDP.md`, `docs/RDP_FOUNDATION_AUTOMATIC_ACCOUNTS.md`.
- Mocked Playwright `rdp-ironrdp-page.spec.ts` + `portal-multi-session.spec.ts`: 8 passed. Retired
  legacy agent/WGC/handoff E2E specs are skipped with explicit reasons. Still open: RDS/CAL
  multi-user isolation, signed/elevated agent deployment, full clean-VM acceptance,
  `productAvailable=false`.

## 2026-12-21 — Personal hosts, automatic discovery and UX simplification

- Research `docs/UX_RESEARCH_2026-12-21.md`; design
  `docs/superpowers/specs/2026-12-21-personal-hosts-ux-redesign-design.md`; implementation/limits
  `docs/PERSONAL_HOSTS_AND_UX_REDESIGN.md`; evidence `docs/evidence/ux-redesign-2026-12-21.md`.
- Migration 029 adds `hosts.owner_user_id`. `/pair/:id` one-click pairing is open to any active
  portal account (fresh step-up, CSRF, audit) as a personal host; admins approve organization hosts
  inline on `/admin/hosts` or on `/pair/:id`. Hostname hijacking/cross-owner re-pairing rejected.
- Host `hello` auto-reconciles RDP, Windows accounts and inventory discovery (`host_connected`
  audit); manual scan stays recovery-only. Personal hosts provision only the owner's Windows
  account (login + personal-only reauth sync), are launchable only by the owner, and are preferred
  when ready. Portal `/computers` lists owned hosts, inventory and Windows-account preparation.
- Web: PowerShell/token onboarding removed; guided installer + browser approval; server
  search/pagination on hosts/applications/sessions (users/audit aligned); searchable `Combobox`
  in the app editor; recognizable `AppIcon` glyphs; simplified admin nav (pairing + Windows
  accounts removed from primary nav; Windows accounts reachable from Hosts); visual polish.
- Installer sources now compile a native WinForms `NetPlusHostAgent.exe` launcher for Start
  Menu/uninstall (no PowerShell); tracked installer binaries were not rebuilt.
- Verified: `pnpm -r typecheck`; `pnpm --filter @netplus/web build`; 8 targeted unit/integration
  files / 28 tests passed (3 new personal-host integration tests); 5 new mocked Playwright tests
  + 8 existing mocked E2E tests; disposable real-server axe sweep 17 routes with 0 serious/critical
  WCAG 2.2 A/AA violations (6 passed + 1 skipped); launcher compiled with csc.exe and `--stop`
  smoke exit 0. Full single suite not re-run; installer rebuild/clean-VM/signing remain open.

## 2026-12-23 — Design/UX review, monitoring fix, test runs

- Fixed monitoring page errors: `/api/v1/health` alias + authenticated
  `GET /api/v1/admin/monitoring/metrics` (`users.read`); public `/metrics` unchanged
  protection. Added `tests/integration/monitoring.test.ts` (2 passed, RED→GREEN).
- Redesigned UI direction "calm, legible workspace" per
  `docs/DESIGN_REVIEW_2026-12-23.md` / `docs/UI_DESIGN_SYSTEM.md`: readable type scale
  and 4px spacing, token-only background, sign-in with password toggle and plain copy,
  portal quick help/tiles/sessions, computers onboarding/readiness, skeleton/error/
  empty/stat components, monitoring plain labels/focusable metrics, profile MFA dialog,
  404, codemod removal of all `text-[9..13px]` uses in TSX (29 files).
- Verification: typecheck/web build pass; `tests/e2e/ux-design.spec.ts` + existing
  mocked specs 16 passed; disposable API/PG axe WCAG suite 6 passed + 1 gated skip
  (0 serious/critical on 17 routes); full `pnpm test` on disposable PG 980 passed +
  12 skipped, 3 late integration files timed out and passed 9/9 on fresh retry. Logs:
  `.data/e2e-design3.log`, `.data/e2e-a11y-design5.log`, `.data/integration-3-retry.log`.
- Deployed updated Beta Setup on host after rebuilding artifacts: exit 0, services
  running, hashes/secret preserved, migrations 0/29 skipped, `/api/v1/health` 200 and
  admin metrics 401; portal health warning due PowerShell probe persists.
- Not yet: single all-green full suite, clean-VM acceptance, signing, RDS isolation,
  independent pentest.

## 2026-12-23 — Firewall-order fix + all three installer rebuilds

- `installer/windows/scripts/install-server.ps1`: moved the firewall rule block before
  health checks so the portal health probe sees the LocalSubnet rule. Added
  `tests/unit/install-server-script.test.ts` (watched fail, then pass).
- Rebuilt from `.data/release-20261221` with `-ReuseDeps`: Beta Setup 213,804,595 B
  `34af791e…`, Server Setup 90,396,481 B `a7581f57…`, Host Agent MSI 88,920,364 B
  `5c3963f3…`; merged 3-line `SHA256SUMS` (`sha256sum -c` 3/3 OK) and
  `installer-manifest.json`; all `NotSigned` BUILD ONLY.
- Verification: 1 new unit test passed, `pnpm -r typecheck` pass, `pnpm verify:matrix`
  pass (129 rows, 20/48/25/23/10/1/2, 52.7%); PowerShell parser OK. Evidence:
  `docs/evidence/installer-rebuild-2026-12-23.md`.
- Full `pnpm test` attempted after the fix did not complete within 1800 s: integration
  tests hit PostgreSQL `ECONNRESET`/60 s timeouts (`updates`, `trusted-devices`,
  `shared-folders`); not green. Targeted unit suite 43 passed.
- Not performed: clean-VM install/upgrade/rollback (VM `NP-LAB-BASE` off; host only
  ~1.3 GB free RAM), installing new binaries on host, launcher GUI acceptance, signing.

## 2026-12-23 — Electron desktop client retired

- Removed `apps/electron-client` (source, build assets, release output, node_modules),
  `specs/011-electron-client`, `tests/e2e/electron.spec.ts`,
  `tests/unit/electron-updater.test.ts`, `scripts/dev/electron-packaged-smoke.ps1`,
  Electron copy rules from `scripts/release/build-release.ps1`,
  `scripts/release/build-beta-release.ps1`, `installer/windows/build-installers.ps1`,
  the Docker build reference and `tsconfig.json` exclusion.
- Updated `pnpm-lock.yaml` via `pnpm install --lockfile-only` (Electron/electron-builder removed).
- Matrix generator now marks REF-017 NOT_APPLICABLE (Electron retired); regenerated
  `docs/FEATURE_MATRIX.*`, `docs/REQUIREMENTS_TRACEABILITY.csv` and status docs
  (129 rows: 20 VERIFIED / 48 TESTED / 25 IMPLEMENTED / 23 IN_PROGRESS / 10 BLOCKED /
  1 DISCOVERED / 2 N/A; 52.7% evidence coverage, not parity).
- Browser portal/PWA is the sole client path; no native desktop shell is planned or claimed.
  Historical evidence/audit reports remain dated and may mention the former shell.
- Verification: `pnpm -r typecheck` pass; `pnpm verify:matrix` pass (129 rows,
  20/48/25/23/10/1/2, 52.7%); PowerShell parser pass for release/installer scripts;
  `python -m py_compile` pass; targeted update tests: 3 unit files 42 passed +
  `tests/integration/updates.test.ts` 17 passed (fresh rerun after a transient
  Postgres connection failure; 283 s); full suite/E2E not re-run after retirement.
  Lockfile regenerated (47 insertions / 2141 deletions; no `apps/electron-client`
  importer or electron/electron-builder packages).

## 2026-12-21 (later) — global clean upgrade to 0.1.0-beta.2 + per-host app presence

- Built fresh 0.1.0-beta.2 installers (Beta Setup 213,800,360 bytes sha256 `c8c202cb…` with
  zip/1; Host Agent MSI 88,924,460 bytes sha256 `a3142225…`; unsigned) after fixing stale
  `-ReuseDeps` hoisted node_modules that missed `ldapts`, raising API health timeout 90→240 s
  (cold first start ~104 s), and suppressing silent-mode failure MsgBox. Server Setup not
  rebuilt. Evidence: `docs/evidence/install-upgrade-2026-12-21.md`.
- Installed globally to `C:\Program Files\NetPlus` for all users; All Users Start Menu has
  `NetPlus Host Agent` → native `NetPlusHostAgent.exe` launcher (old PowerShell host-agent
  shortcuts gone). Services `NetPlusPostgres`/`NetPlusAPI` Running/Automatic from Program Files;
  NetPlusTLS/NetPlusHostAgent absent. Old `D:\Apps\NetPlus Server`, stale services and
  `C:\ProgramData\NetPlusHostAgent` removed. API bound 0.0.0.0:8080 behind LocalSubnet firewall
  rule; LAN health/computers verified on `192.168.1.14:8080` and `MOBIN:8080`; installed files
  hash-match release artifacts.
- Preserved existing installation DB: migrations 9 → 29 (`029_personal_hosts.sql`), counts
  unchanged (users=1, applications=13, hosts=1, sessions=37, audit_events=1564), active
  SESSION_SECRET hash preserved, pre-upgrade `pg_dump` backup at
  `C:\ProgramData\NetPlus\backup-pre-upgrade-20261221.dump`, temporary env backups removed,
  `install-result.json` ok. Old manual `:8080` demo process was stopped; `/computers` 200 and
  `/api/v1/portal/computers` 401 (no longer 404).
- Per-host app presence: host agent RemoteApp sync now registers/reports only existing
  executables (`filterInstalledRemoteAppEntries` + `statSync().isFile`), so launch only selects
  hosts where the app is installed and returns 409 `REMOTEAPP_NOT_READY` if none. RDP launch
  response adds `hostName`; RDP credential page shows read-only account/host and only asks for
  the Windows password (username/domain inputs removed). Tests: 4 targeted files / 16 passed;
  13 mocked Playwright passed against installed frontend.
- Follow-ups: move firewall rule before portal health probe (benign warning in install log),
  rebuild Server Setup, clean-VM upgrade/rollback + signing, launcher GUI E2E; prior RDS/TURN/
  device/pentest blockers unchanged.

## 2026-12-23 — explicit existing Windows account link/adopt

- Added `POST/DELETE /api/v1/admin/users/:id/windows-accounts` and Users → Windows account
  manage dialog to link/unlink an existing local Windows account (`demouser`) to a portal user,
  plus `UserCreateSchema.linkExistingWindowsAccount` explicit opt-in to adopt a same-named
  existing local account during creation. Link is agent-verified (host scope, local,
  unprotected, unclaimed), RDP/enabled enforced, starts password-pending until login/admin
  reset, and unlink removes only the mapping. Audits `user.windows_account_linked` /
  `user.windows_account_unlinked` without secrets.
- Verification: typecheck pass; `tests/integration/windows-provisioning.test.ts` 9 passed;
  8 related unit/integration files 32 passed; mocked Playwright Users tests 3 passed;
  API/web builds pass. Host hot-patched with backup (API hash `0b513964…`, web
  `index-QYt4hI0_.js`), service/health OK. Full suite and installer rebuild not re-run.
  Evidence: `docs/evidence/windows-account-link-2026-12-23.md`.
- Follow-up after user feedback on the misleading "no unlinked local account" message:
  `GET /admin/hosts/:id/windows-accounts` now includes `linkedUser`, the dialog disables accounts
  linked to other portal users with the owner's name, and empty-state copy distinguishes
  already-linked from genuinely accountless hosts. Integration (2 files, 16 passed) and mocked
  Playwright (4 passed) re-verified; second hot-patch deployed (API `8c47a1b0…`, web
  `index-BqAVXr1S.js`). Live portal `demouser` is created and linked/synced to local `demouser`.

## 2026-12-23 — recording, media/chat/call, shared files, rail WASM, autostart

- RDP recording: browser MediaRecorder WebM chunks -> `/api/v1/portal/rdp/launches/:id/recording-chunks`
  (CSRF, session/launch bound, `sessionRecording` policy), server storage + Range streaming at
  `/api/v1/admin/sessions/:id/recording.webm`, admin `<video>` playback and legacy-frame WebM
  conversion. Integration test covers upload + 206 range.
- RDP media/chat/call: policy-gated audio playback (`RdpPcmAudioPlayer`), printers + job stream
  callbacks (NetPlus PDF -> downloadable bytes), mic PCM side-channel fallback to host speakers,
  bidirectional `chat.message` in `session_events` with portal/admin APIs, and cookie-auth `/ws/call`
  SDP/ICE relay between owner and `sessions.manage` admin. Integration tests cover chat and call
  signaling + outsider denial; real hardware/running-session audio/print/mic unverified.
- Shared files: dedicated `/files` portal page and `/admin/shared-files` admin page; host folder
  picker protocol (`host.folders.request/result`), agent `listHostDirectories`, AgentHub waiter and
  `GET /api/v1/admin/hosts/:id/folders`; `HostFolderPickerDialog`; read-only virtual RDP drive
  "NetPlus Shared" backed by per-user shared-folder/host-grant APIs. Live picker against real agent
  returned drive roots and directory entries; unit/integration/E2E tests pass.
- RAIL transparency fix: patched vendored IronRDP (`rail/desktop.rs`, `canvas.rs`, `session.rs`) and
  rebuilt WASM (`wasm-bindgen 0.2.129`); E2E smoke confirms load + extensions; real moved-window
  visual check still pending.
- Autostart: launcher migrates to logon Scheduled Task `NetPlusHostAgent` with `Highest` /
  `Interactive` privileges; live task created, legacy HKCU Run/Startup shortcut removed, agent
  restarted via task and connected (`HOST-LAN` online, 51 apps scanned). Installers not rebuilt.
- Live hot-patch: API `4fbff196…`, web `assets/index-1KxCXaWv.js`, host-agent `d16a3dbf…`,
  launcher `d79df299…`; health 200. Evidence: `docs/evidence/rdp-features-2026-12-23.md`.
- Still open: live RAIL visuals/recording/audio/print/mic/drive; WebRTC real media + TURN/WAN;
  branding upload live save; full `pnpm test`/E2E; clean-VM, signing, RDS/CAL, pentest, F-001;
  temp super-admin `tempadmin` cleanup after user confirms.

## 2026-12-23 — recording fix, MFA QR, shared desktops/auto-login, Manager, single installer

- Recording ghosting fixed by clearing capture canvas black before draw (`capture-canvas.ts`);
  WebM chunks finalized with EBML Duration (tested against real Chrome MediaRecorder fixture) and
  sealed/Range-streamed; MFA QR rendered from otpauth URI.
- Shared desktop account assignment via migration 030 (`applications.desktop_user_id`,
  `rdp_launches.windows_user_id`, fail closed, host+SID conflict guard); RAIL unchanged.
  Memory-only per-tab credential cache provides auto-login for own RAIL/desktop accounts and
  once-per-tab shared-desktop Windows account; cleared on logout/401/password change/failure.
- Electron NetPlus Manager (`apps/desktop-manager`, 45.8.2) with services/settings/super-admin/
  host-agent tabs; helper + bootstrap list/reset/create super-admin; scheduled task migrated to
  Manager `--autostart` (detached spawn keeps agent alive); live helper/service/Electron smoke passed.
- Unified `NetPlus-Setup-x64.exe` (Inno, 386,157,898 B, sha256 `d6d221d3…`, NotSigned) built from
  working tree with server/hostagent components; old Beta/Server/MSI artifacts removed; legacy
  cleanup script added. Live hot-patch applied (API `1f610ecf…`, web `index-DNqBH8aY.js`, agent
  online, picker 200). Not clean-VM tested; real RDP session flows still unverified.
