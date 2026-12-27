# Next executable — RDP language indicator + image-only fullscreen (2026-12-28)

- Added a `Alt+Shift`-driven `English`/`فارسی` badge in `RdpSessionPage`, synced the remote
  session's initial keyboard layout (`keyboard_layout` extension, `0x409`/`0x429`), and
  removed the local-layout character reset. Added fullscreen for desktop and RAIL that hides
  all chrome (header, notices, print output, RAIL toolbar, badge) and shows only the remote
  image; Esc exits; `ResizeObserver` refits the canvas.
- Verified: typecheck, unit 4, web build; local Playwright against the real remote host in
  both RAIL and desktop modes; real remote Windows 10 Edge RAIL (initial `a` Latin with
  badge English; after `Alt+Shift` badge فارسی and `a` typed as `ش`; fullscreen image-only,
  Esc restores). Hot-patched installed remote web `dist` (backups kept), no full reinstall.
- Evidence: `docs/evidence/rdp-language-fullscreen-2026-12-28.md`.
- Next: rebuild unified installer on the next release when requested; consider stale
  `netplustest` session cleanup (manual logoff still required between launches); full
  suite/E2E, clean-VM, signing, RDS/CAL, TURN/WAN still open.

# Next executable — Windows 10 RDP Wrapper status fix (2026-12-27)

- Beta.6 failed on Windows 10 19045.3693 with RDP Wrapper verification failure even
  though `rdpwrap.dll` was loaded: status checked INI for build 19045, but Win10 22H2
  termsrv build is 19041.x. `install-rdpwrap.ps1` now checks both termsrv build and OS
  build prefixes and prints termsrv version. AST/parse, live `-Status` (Win11), simulated
  Win10 INI check, unit 6 + typecheck pass.
- Built `NetPlus-Setup-x64.exe` 362,654,720 B SHA-256
  `6cd7cdcb5aa0af3f4b9e8796946fece50dc93e205b098b2fcc281530da9ba6cd` (0.1.0-beta.7,
  NotSigned); published GitHub release `v0.1.0-beta.7`.
- Next: user retries beta.7 on the Windows 10 machine. Open: real UAC/clean-VM, full
  suite/E2E, signing, RDS/CAL, TURN/WAN, independent pentest.

# Next executable — GitHub installer missing-script fix (2026-12-27)

- Fixed beta.5 failure «اسکریپت نصب در بسته پیدا نشد»: stage embeds install/uninstall
  scripts in `resources/app/embedded-scripts.cjs`; main.cjs materializes both under
  `%LOCALAPPDATA%\NetPlus\installer\scripts` and uses them even if extracted scripts are
  missing; temp cleanup checks for a running installer first. Version 0.1.0-beta.6.
- New `NetPlus-Setup-x64.exe`: 362,654,720 B, SHA-256
  `3163f6a803877e35f84a3974d87466fda9fe18955c9d2acb3228694604605789`, NotSigned.
  Verified extraction, missing-scripts harness, Electron UI launch, unit 6, typecheck.
  Published GitHub release `v0.1.0-beta.6`.
- Next: re-run the downloaded beta.6 exe on the failed second machine (and clean VM),
  confirm real UAC/install; then continue clean-VM acceptance, full suite/E2E, signing,
  RDS/CAL, TURN/WAN, independent pentest.

# Next executable — RDP Wrapper auto-install + organization-host pairing (2026-12-25)

- Auto-install RDP Wrapper on Windows client hosts during custom installer payload stage
  (full/host-agent modes) with `-Status` pre-check, install-if-needed, post `-Status`
  verification and failure on inactive result; server OS/Server-only skip. Fixed
  install-rdpwrap.ps1 registry path/idempotent ACL handling. Verified live before/after:
  inactive (exit 1) -> auto install -> active (exit 0, rdpwrap.dll loaded), result
  `beforeActive=false installed=true afterActive=true`.
- Manager host always organization: host-pairing approval coerces admin approvers
  (hosts.enroll) to organization scope even if personal is requested; admins see only the
  organization action; own personal host can be converted on re-pair. Live MOBIN owner
  cleared; live API/web/scripts hot-patched and services repaired (health 200, agent online).
- Built final `NetPlus-Setup-x64.exe` 362,648,064 B SHA-256
  `3c7b085e7364d64b5df055b24722eb4a07bf20f94d0a40c4ce790ec6fdffdc35` (0.1.0-beta.5,
  NotSigned); bootstrapper extraction verified. Tests: typecheck; unit 3; integration
  host-pairing 4 + personal-hosts 3.
- Open: clean-VM full installer acceptance, full suite/E2E, signing, RDS/CAL, TURN/WAN,
  independent pentest, clean uptime soak.

# Next executable — email removal + custom HTML/Electron installer (2026-12-23)

- Removed email fields/SMTP notifications across API, web UI, auth, admin, OIDC/LDAP,
  Manager, installer and bootstrap; login/users/super-admins/ownership/audit now use
  username; migration `031_remove_email.sql` makes legacy `users.email` optional and
  strips notification email settings/deliveries; email notification channel deleted
  (webhook-only). Legacy internal email columns retained but never exposed.
- Replaced Inno installer with custom frameless Electron HTML/CSS/JS wizard
  (`installer/windows/installer-app/`) using Paper theme, custom pages, browse buttons
  for install/data/cert/key paths, elevated `install-payload.ps1`, shared Electron
  runtime for Manager, custom uninstall/shortcut registration, and native .NET C#
  bootstrapper embedding compressed payload (Windows tar extraction).
- Built `installer/windows/NetPlus-Setup-x64.exe`: 362,648,064 B, SHA-256
  `3c7b085e7364d64b5df055b24722eb4a07bf20f94d0a40c4ce790ec6fdffdc35`, NotSigned.
- Verification: `pnpm -r typecheck`; web/api/host-agent/Manager builds; unit 5 files/64;
  integration 7 files/57 (notifications, directory, host-folders, personal-hosts, OIDC,
  auth-security, WebAuthn); installer UI Playwright smoke with browse IPC; host-only
  install+uninstall smoke; final bootstrapper extraction+launch.
- Open: clean-VM full installer/upgrade/rollback/uninstall; real packaged UAC/dialog
  click-through; full suite/E2E; independent pentest; signing; RDS/CAL; TURN/WAN;
  live deploy/Manager-on-live recheck. Evidence:
  `docs/evidence/recording-desktop-manager-2026-12-23.md`.

# Next executable — recording fix, MFA QR, shared desktops/auto-login, NetPlus Manager and unified installer (2026-12-23)

- Recording: capture canvas clears opaque black before each frame (`drawCaptureFrame`, unit test),
  server finalizes WebM chunks with EBML Duration patch (`webm-duration.ts` tested against real
  Chrome fixture) via CSRF/session/policy-bound `/recording-finalize`, sealed Range-streamed file
  and admin duration display; ghost frames/stream-like playback addressed in code and tests.
- MFA: Profile setup renders `qrcode` QR from otpauth URI plus manual secret/copy/URI (mocked E2E).
- Shared Windows desktops: migration 030 `applications.desktop_user_id`/`rdp_launches.windows_user_id`;
  assigned desktop runs under chosen user's linked Windows account, fails closed if inactive/unsynced,
  blocks concurrent active desktop by host+SID (`WINDOWS_DESKTOP_IN_USE`), RAIL keeps own account;
  app editor selector. Auto-login via memory-only session credential cache (portal password for own
  account; target Windows password once per tab for shared desktop) with fallback form; unit E2E
  tests pass. No passwords stored.
- NetPlus Manager Electron app (`apps/desktop-manager`, Electron 45.8.2): Persian RTL UI for service
  start/stop/restart, server host/ports/HTTPS settings, super-admin list/reset/creation, host-agent
  pairing/status/start/stop/autostart/logs; sandboxed preload/IPC; elevated allowlisted
  `manager-helper.ps1`; bootstrap `--list-super-admins/--reset-super-admin/--create-super-admin`
  (full credential/factor revocation + audit). Live helper status/settings-get/admin-list/service
  restart verified; staged Electron smoke via Playwright verified; scheduled task now runs
  `C:\Program Files\NetPlus\manager\NetPlusManager.exe --autostart` (Interactive/Highest/result 0),
  legacy launcher removed, agent online; fix detached spawn so task exits while agent stays running.
- Unified installer: `NetPlus-Setup.iss` single exe with `server`/`hostagent` components replacing
  Beta/Server/HostAgent MSI (old artifacts/definitions removed), Manager packaged once, legacy
  Session-0 agent cleanup/migration script, working-tree build staging. Built
  `installer/windows/NetPlus-Setup-x64.exe` 386,243,813 B sha256 `46b0db04…` (NotSigned).
- Verification: `pnpm -r typecheck` pass; unit 18 passed; integration 19 passed (rdp-launch 8,
  desktop-assignment 2, host-folders 9); Playwright mocked 16 passed (mfa 1, auto-login 2,
  rdp-ironrdp-page 9, rdp-wasm-smoke 1, shared-files 3); Manager Electron smoke passed; live deploy
  backup `.data/live-backup-20261223-unified`; web `assets/index-DNqBH8aY.js`/API hash
  `1f610ecf…`, health 200,
  HOST-LAN online, live picker 88 entries. Evidence:
  `docs/evidence/recording-desktop-manager-2026-12-23.md`.
- Not verified: clean/legacy VM install/upgrade/uninstall/host-only of unified exe; live real RDP
  recording/shared-desktop/auto-login/RAIL visuals; real UAC click for settings-apply/admin-reset;
  full suite/E2E, signing, RDS/CAL, TURN/WAN, pentest. `tempadmin` still present for user checks.

# Next executable — recording, media/chat/call, shared-files, RAIL WASM and elevated autostart (2026-12-23)

- Feature slice implemented and hot-patched live: RDP WebM chunk recording + Range playback with
  legacy frame-to-video fallback; policy-gated RDP audio output, NetPlus PDF print redirection,
  host-speaker microphone fallback side-channel, bidirectional chat, `/ws/call` WebRTC support-call
  signaling; shared-files redesign with dedicated `/files` and `/admin/shared-files` pages, clean
  portal explorer and host-folder picker protocol/route/agent/dialog; read-only "NetPlus Shared"
  virtual RDP drive; file-upload branding/icon controls; launcher autostart migrated to Scheduled
  Task `NetPlusHostAgent` (`ONLOGON`, `HIGHEST`, `Interactive`) with legacy HKCU Run/Startup removed.
- RAIL black-background fix: patched vendored IronRDP (`rail/desktop.rs` transparent background,
  `canvas.rs` `draw_preserving_alpha`, `session.rs` RAIL draw) and rebuilt WASM via wasm-bindgen
  0.2.129; old package backed up at `.data/ironrdp-pkg-backup-20261223`. WASM init smoke-tested in
  Chrome; real moved-window visual acceptance not run (single-console-session risk).
- Verification: `pnpm -r typecheck` pass; unit host-folders/host-rdp/windows-provisioning 14 passed;
  integration `rdp-launch` 8 passed (recording Range 206, chat, WebRTC signaling, policy) and
  `host-folders` 9 passed (picker route via fake agent, error codes, grants); API/web/host-agent
  builds pass; mocked Playwright against rebuilt live frontend: `rdp-ironrdp-page` 9, `shared-files`
  2, `rdp-wasm-smoke` 1 passed.
- Live deploy: API hash `4fbff196…`, web `assets/index-1KxCXaWv.js`, host-agent hash `d16a3dbf…`,
  launcher hash `d79df299…`; `/health` 200; real agent picker returned 200 for `C:\` (20 entries),
  `C:\Program Files\NetPlus` (11), `C:\Windows` (88). Scheduled Task created and agent restarted
  through it (`last_result=0`, authenticated, host online; inventory 51 apps). Details:
  `docs/evidence/rdp-features-2026-12-23.md`.
- Not verified / open: live RAIL moved-window visuals; live RDP recording/audio/print/mic/drive
  session; real print bytes; camera/mic hardware; WebRTC real media/TURN/WAN; branding upload live
  save E2E; installers not rebuilt; full `pnpm test`/E2E, clean-VM, signing, RDS/CAL isolation,
  independent pentest and F-001 remain open. Temporary super-admin `tempadmin` remains for user
  checks.

# Next executable — explicit Windows account link/adopt (2026-12-23)

- Added Users → Windows account dialog + `POST/DELETE /api/v1/admin/users/:id/windows-accounts`
  to link/unlink an existing local Windows account (for example `demouser`) to an existing
  portal user, plus explicit `linkExistingWindowsAccount` opt-in when creating a portal user
  with an already-existing local username. Protected/domain/unknown/already-linked accounts
  are rejected; link starts password-pending until next login/admin reset; unlink removes only
  the NetPlus mapping; all actions audited without secrets.
- Verification: `pnpm -r typecheck` pass; `tests/integration/windows-provisioning.test.ts`
  9 passed (3 new); 8 related unit/integration files 32 passed; mocked Playwright Users tests
  3 passed against built preview; API/web builds pass. Evidence:
  `docs/evidence/windows-account-link-2026-12-23.md`.
- Live host hot-patched (backed up installed dist, rebuilt API/web copied, `NetPlusAPI`
  restarted): health 200, new API hash matches workspace, web asset `index-QYt4hI0_.js`
  served; new link route verified live (400 invalid body, 409 already-linked guard).
  Installers not rebuilt; full `pnpm test`/full E2E not re-run.
- Follow-up (user feedback): host account list now includes `linkedUser` so the dialog disables
  accounts linked to other portal users and explains already-linked vs no-account states without
  misleading "create a new account" copy. Re-verified typecheck, 16 integration tests (2 files),
  4 mocked Playwright tests, builds; second live hot-patch (API hash `8c47a1b0…`, web
  `index-BqAVXr1S.js`, health 200) and live dialog check confirmed. Live state: portal `demouser`
  created with opt-in adoption and linked/synced to local `demouser`; `tempadmin` linked to local
  `tempadmin`; portal `admin` has no linked account. Full `pnpm test`/E2E suites and installers
  still not re-run/rebuilt.
- Next: user can use the portal `demouser` account (or unlink `demouser` from portal `demouser`
  in Users → «مدیریت حساب‌ها» and link it to another portal user, then log in/reset password to
  sync). Temporary super-admin `tempadmin` still exists for user checks; delete when done.

# Next executable — design/UX review + monitoring fix (2026-12-23)

- Fixed the monitoring page always-error bug: added `/api/v1/health` alias and an
  authenticated `GET /api/v1/admin/monitoring/metrics` endpoint (permission `users.read`;
  public `/metrics` stays loopback/token-protected); MonitoringPage now uses them.
- Implemented calm, legible workspace redesign: readable type scale/spacing, token-only
  backdrop, sign-in redesign with password visibility toggle, portal quick-start help
  and clearer cards, personal-computer onboarding/readiness labels, skeleton/error/empty/
  stat components, plain-language monitoring labels, profile MFA dialog, 404 page, and
  global replacement of 9–13px arbitrary text sizes.
- Verification: typecheck/build pass; monitoring integration 2/2; 16 mocked Playwright
  pass; real-server axe E2E 6 passed + 1 gated skip, 0 serious/critical on 17 routes;
  full `pnpm test` 980 passed + 12 skipped with 3 files timing out on temp PG; those 3
  files re-ran 9/9 on fresh PG. Evidence: `docs/DESIGN_REVIEW_2026-12-23.md`.
- Next: re-run one all-green full suite when host is stable, rebuild/deploy updated
  API/web into new installers, then clean-VM/signing/F-001/pentest remain external.

# Next executable — firewall-order fix + installer rebuild (2026-12-23)

- Fixed `installer/windows/scripts/install-server.ps1`: firewall rule now runs before the
  portal health probe. Added `tests/unit/install-server-script.test.ts` (RED→GREEN);
  PowerShell parser check passed.
- Rebuilt all three unsigned artifacts from `.data/release-20261221` with the fix:
  - `NetPlus-Beta-Setup-x64.exe` 213,804,595 B sha256 `34af791e…` (`-Beta -BuildMsi -BetaCompression zip/1`)
  - `NetPlus-Server-Setup-x64.exe` 90,396,481 B sha256 `a7581f57…`
  - `NetPlus-Host-Agent-x64.msi` 88,920,364 B sha256 `5c3963f3…`
  - merged `installer/windows/SHA256SUMS` (3/3 `sha256sum -c` OK) and
    `installer-manifest.json`; all three `NotSigned`.
  - Evidence: `docs/evidence/installer-rebuild-2026-12-23.md`.
- Verification: new unit test 1 passed, `pnpm -r typecheck` pass, `pnpm verify:matrix`
  pass (129 rows, 20/48/25/23/10/1/2, 52.7%).
- Not done / blocked: installing the rebuilt binaries on clean VM (lab VM off; ~1.3 GB
  free RAM), clean-VM lifecycle/rollback, launcher GUI enrollment/autostart, production
  Authenticode signing (no CA/HSM), RDS/CAL isolation, independent pentest, TURN/device
  parity. New binaries were not installed on the host after this rebuild.
- Full `pnpm test` attempted after the fix timed out at 1800 s with PostgreSQL
  `ECONNRESET`/60 s timeouts in integration files (`updates`, `trusted-devices`,
  `shared-folders`); log `.data/test-after-installer-fix.log`. Not a green full suite.

# Next executable — Electron desktop client retired (2026-12-23)

- Removed the Electron desktop client from the development, build and release path:
  `apps/electron-client` (including node_modules/release artifacts), `specs/011-electron-client`,
  Electron E2E/updater tests, smoke script, release/installer copy rules, Docker/tsconfig
  references and Electron/electron-builder lockfile entries.
- Matrix REF-017 is now NOT_APPLICABLE (browser portal/PWA is the sole client path);
  `docs/FEATURE_MATRIX.*`, `docs/REQUIREMENTS_TRACEABILITY.csv` and current status docs regenerated.
- Verification: `pnpm -r typecheck` pass; `pnpm verify:matrix` pass (129 rows,
  20/48/25/23/10/1/2, 52.7%); PowerShell parser pass for release/installer scripts;
  `python -m py_compile` pass; targeted update tests: 3 unit files 42 passed +
  `tests/integration/updates.test.ts` 17 passed (fresh rerun after a transient
  Postgres connection failure; 283 s); full suite/E2E not re-run after retirement.
  Lockfile regenerated (47 insertions / 2141 deletions; no `apps/electron-client`
  importer or electron/electron-builder packages).
- Next executable in-repo remains: move firewall rule before portal health probe, rebuild Server
  Setup, clean-VM install/upgrade/rollback and launcher GUI acceptance; then production signing.
- Ignored `release/` bundles from earlier builds may still contain historical Electron EXEs;
  they are not part of the development path.

# Next executable — installed 0.1.0-beta.2 follow-ups (2026-12-21, later)

- Installed globally in `C:\Program Files\NetPlus`; clean upgrade preserved/migrated the existing
  DB (29 migrations, same row counts) and session secret, removed the old Server install and stale
  host-agent service/data; `:8080` LAN HTTP and `/computers` work. Evidence:
  `docs/evidence/install-upgrade-2026-12-21.md`.
- Next executable in-repo: move the firewall rule step before the portal health probe in
  `install-server.ps1` (install log shows a benign pre-firewall portal health warning); rebuild the
  Server Setup binary with the same fixes; run clean-VM install/upgrade/rollback and launcher GUI
  acceptance; sign release artifacts.
- Code follow-ups done: per-host RemoteApp presence filter (installed call-service no longer routes
  an app to a host that lacks it); RDP credential UI shows fixed account/host and only asks for the
  Windows password; launch response includes `hostName`. Targeted tests 16 passed; mocked E2E 13
  passed against the installed bundle. Full suite and clean-VM not re-run.
- Remaining external/blocked: signing, clean-VM install/upgrade/rollback, RDS/CAL isolation, TURN/WAN,
  drive/virtual printer, independent pentest; `productAvailable=false`.

# Next executable — personal hosts + UX simplification (2026-12-21)

- Implemented: personal host ownership (`029_personal_hosts.sql`), any-account `/pair/:id`
  one-click pairing with fresh step-up, `/portal/computers` APIs/UI, automatic inventory scan on
  agent `hello`, owner-scoped Windows account provisioning and launch preference, searchable
  `Combobox`, paginated/searchable lists, recognizable app glyphs, simplified admin nav, guided
  Add-computer dialog (no PowerShell/token UX in the web app).
- Docs/evidence: `docs/UX_RESEARCH_2026-12-21.md`,
  `docs/superpowers/specs/2026-12-21-personal-hosts-ux-redesign-design.md`,
  `docs/PERSONAL_HOSTS_AND_UX_REDESIGN.md`, `docs/evidence/ux-redesign-2026-12-21.md`.
- Next executable in-repo: rebuild the Windows installer binaries with the updated launcher
  pipeline (`installer/windows/build-installers.ps1`, Inno/WiX) and run the launcher enrollment,
  autostart, upgrade and uninstall flow on a clean VM; then re-run the elevated-agent lab
  acceptance from the installed product. The checked-in installers still ship the old PowerShell
  shortcuts.
- Remaining external/blocked scope unchanged: RDS Session Host + CALs or VM-per-user isolation,
  production signing, clean-VM install/upgrade/rollback, independent pentest, protected/DRM
  surfaces, TURN/WAN, drive/virtual printer. Keep `RDP_GATEWAY_CAPABILITY_TRUTH.productAvailable=false`.
- Verification done: `pnpm -r typecheck`, `pnpm --filter @netplus/web build`, 28 targeted
  unit/integration tests (incl. `tests/integration/personal-hosts.test.ts`), 5 new mocked
  Playwright tests (`tests/e2e/ux-redesign.spec.ts`), 8 existing mocked E2E tests, real-server axe
  sweep 17 routes (0 serious/critical WCAG 2.2 A/AA), launcher source compiled + `--stop` smoke.
  Full single all-green unit/integration suite was not re-run.

# Next executable — RDP-first foundation follow-ups (2026-12-21)

- RDP-first application launch, automatic Windows account provisioning/password sync, automatic
  RemoteApp allow-list sync, launch-bound RDCleanPath relay and RAIL host wallpaper are implemented
  and verified on the single Windows 11 lab host. Canonical details/evidence:
  `docs/RDP_FOUNDATION_AUTOMATIC_ACCOUNTS.md`, `docs/RDP_IRONRDP.md`,
  `docs/evidence/rdp-ironrdp-remoteapp/2026-12-21-acceptance.md`.
- Remaining external/blocked scope: RDS Session Host + CALs or VM-per-user isolation for multi-user,
  elevated host-agent service/MSI deployment and signing, clean-VM install/upgrade/uninstall,
  independent pentest, protected/DRM surface handling, TURN/WAN, drive/virtual printer. Keep
  `RDP_GATEWAY_CAPABILITY_TRUTH.productAvailable=false`.
- Next executable in-repo: wire the elevated management actions into the packaged host-agent
  service/installer (so `managementElevated` is true without a manual elevated process), then run
  the same lab acceptance from the installed agent and clean-VM environment. Remove/refresh stale
  legacy E2E coverage for the retired `/session` agent path if that dormant code is later deleted.

## Next executable — desktop/session isolation (2026-12-10)

- Shared console desktop is real and verified (Explorer/taskbar/Start/apps/
  input/reconnect) but NOT isolated. Private desktop is REJECTED as isolation
  (same session, not input, capture fails).
- Do not implement a fake session engine. Per-user isolated desktops require
  Windows Server RDS + CALs or one VM per user (BLOCKED_EXTERNAL here).
- Supervisor, secure IPC, worker capture/input and isolation acceptance are
  tested in-session (E-015..E-019). The public pipe ACL is explicit via
  NetPlusPipeGuard.exe; same-user/private-desktop isolation is rejected and
  per-user isolation is BLOCKED on RDS/VM. IPC v3 (per-connection nonce,
  directional HKDF/MAC, transcript, v2 rejected) is integrated and
  Windows-verified (E-031/E-032). Remaining IPC items: GetNamedPipeClientProcessId
  PID/creation/SID binding, worker pre-hello challenge, secret zeroization,
  secure-required, first-pipe-instance and the internal pipe DACL. Also add
  app-scoped API authorization for frame/input, install the supervisor as a
  Session-0 service, and run cross-user acceptance on RDS/VM.
- Acceptance matrix: `docs/competitive/parity/desktop/SESSION_ACCEPTANCE_TESTS.md`;
  evidence E-014.

## Next executable — remote desktop performance (2026-12-10)

- Default path: WGC full-frame, JPEG, WebSocket. The helper readback fix is in
  (bulk copy of mapped staging memory; E-013). Loaded-host motion bench:
  browser 6.36 fps, agent 8.2 fps, frame age P50/P95 20/40 ms.
- Tile partial is OFF for default use (stale regions not accepted). Do not
  re-enable until a deterministic atlas/compositing test passes and the
  sequence-gap/drop/resize/rotation/monitor-switch/access-lost matrix is green.
- Next: quiet-host 3-run matrix (WGC full vs tile only after correctness);
  then explain the ~8-9 fps helper ceiling (4.3 MB/frame readback+pipe) or
  remove it with a tested partial path.
- Host blockers: 17.6 GB commit on 8 GB RAM, vmmemWSL 3.3 GB; close WSL and
  extra browsers before any clean benchmark. Do not kill user work silently.
- Benchmarks/decisions: `docs/competitive/parity/performance/`.

## Next executable — parity program (2026-12-09)

- Master plan: `docs/superpowers/plans/2026-12-09-tsplus-parity-superiority.md`; Wave 0 plan: `docs/superpowers/plans/2026-12-09-parity-wave-0-truth-tools.md`.
- Done: `pnpm verify:matrix`; `pnpm bench:reference`; `docs/REFERENCE_LAB.md`; F-019 session-epoch mitigation; F-020 fresh step-up + UI dialog; i18next 26.3.4 (0 advisories); AppContainer real-host probe 5/5 (`docs/evidence/appcontainer-2026-12-09/`).
- Next: F-001 private desktop/session worker (HOST-009/P-041) and multi-user/RDS acceptance; then rebuild the RC with these changes.
- Blocked: same-host TSplus benchmark needs more RAM/second VM; see `docs/REFERENCE_LAB.md`.

## Next executable — release blockers (2026-12-09)

- Do not tag/GA. RC `netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09` (commit `243f54e`, checksums 65/65 OK, 0 advisories) exists as an unsigned internal evaluation artifact.
- F-020 and F-019 are mitigated with tests; close F-001 (private desktop/session worker + multi-user acceptance) next.
- Obtain a CA certificate/HSM and sign all Windows artifacts; run clean-VM install/upgrade/rollback and updater apply/rollback.
- Run licensed RDS load/soak and an independent pentest; test real Entra/AD; upgrade the i18next moderate.
- Re-run docs/traceability and the GA audit only after every release-blocking item is closed.

## Next executable — Gate C (2026-12-09)

- Gate C is NOT PASSED. Do not claim enterprise identity, EDR/firewall enforcement, step-up completeness or GA.
- First close F-020 with a real step_up_at + UI reauth + federated-session test; close F-001 isolation and F-019 atomic revocation or record formal release blocks.
- Run an independent pentest, a licensed RDS load/soak, and a real Entra tenant/AD domain acceptance; upgrade the i18next moderate.
- S6.5 explicit consent is implemented and tested; HA observer registry remains process-local.

## Next executable — Phase 5 gate (2026-12-09)

- Phase 5 gate is NOT PASSED. Do not claim full media/device parity, app-level microphone/webcam, drive redirection, physical multi-monitor or TURN/WAN.
- First close Gate B/Phase 2 and the S5 blockers: signed virtual devices + camera, drive/WebDAV design, public coturn/TLS/WAN, multi-display/DPI lab.
- Then rerun the full media matrix and update the matrix/report. S5.1 audio device selection and S5.7 branding/roles are usable slices with documented limits.

# Next executable action

## Next executable — close Gate B, then HA/RDS (2026-12-09)

- Phase 4 gate is NOT PASSED; do not claim multi-user/HA/parity/performance superiority.
- First close Gate B/Phase 2: native WTS/IPC service/worker, WDAC/AppLocker production, trusted signing, clean-VM MSI/updater matrix.
- Then implement Postgres lease/fencing/routing + failure-injection for two-node HA; licensed RDS/CAL for S4.1; TURN/WebRTC or demote it.
- Extend the input benchmark to shaped/WAN/multi-user if hardware/network is available. H.264 default is a bandwidth choice, not latency.

## Next executable — Gate B prerequisites (2026-12-09)

- Phase 3 Gate B is NOT PASSED. Do not ship the unsigned candidate as GA.
- Required: trusted code-signing cert + timestamp, clean-VM MSI/updater matrix, real InstallerRunner/ServiceController for apply/rollback, and Phase 2 service/worker/isolation acceptance.
- Independent next work: rebuild the RC bundle with the i18next 26.3.4 override and the F-019/F-020/AppContainer changes; rebuild Electron artifacts from current source; run the clean-VM matrix when a disposable VM is available.
- Do not claim stable packaging/updates, WDAC, service isolation or multi-user until these gates pass.

## Next executable — finish Phase 1, then close S2.1 (2026-12-09)

- Phase 2 Gate is NOT PASSED. Do not start Phase 3 or claim service isolation/multi-user/clean install.
- Finish Phase 1 first: S1.1 raw-frame + NVENC/QSV/AMF runtime validation, S1.3 clipboard image/HTML, S1.6 SAML, S1.10 Electron/device parity. S1.4 remains BLOCKED on guacd/RDS.
- For S2.1: implement the native WTS/IPC adapter + `service.ts`/`worker.ts`, then run a clean-VM two-user/logoff/reboot acceptance. Pure protocol foundation is already tested 5/5.
- S2.2 open items: WDAC, AppLocker production, OpenInputDesktop; S2.3/S2.4/S2.6 need Windows token/DPAPI, clean VM and signing.

## Next executable — Phase 1 Stable 1.0 (2026-12-08)

- Phase 0 Gate A PASS at `adf394c`; ledger: `docs/execution/STABLE_RELEASE_LEDGER.json`; report: `docs/execution/PHASE_0_REPORT_FA.md`.
- Start S1.1 (H.264 raw-frame + hardware encoder benchmark) first; parallel E0 tasks S1.2 file transfer, S1.3 clipboard, S1.5 single-host HA, S1.6 SAML/OIDC, S1.7 mobile/QR, S1.9 E0 compatibility, S1.10 Electron parity. S1.4 RDP remains BLOCKED on guacd/RDS + licensing.
- Do not claim Stable/Parity: external gates (CALs, signing cert, signed drivers, real IdP, TSplus runtime, pentest) remain open; E2E is not yet in GitHub CI.

## Stable release master plan (2026-12-08)

- `docs/superpowers/plans/2026-12-08-netplus-stable-release.md`
- Start with Phase 0 (S0.1-S0.5). Start external procurement now (RDS CALs, code-signing cert, signed drivers, real IdP, pentest); no GA/parity claim before gates A-C.

## Performance slice — H.264/WebCodecs (2026-12-08)

- Implemented H.264 over the authenticated session WebSocket. The browser asks
  for `preferredFormat: "h264"` only in a secure context and when recording is
  off; the agent uses an operator-installed ffmpeg (`NETPLUS_FFMPEG_PATH` or
  PATH) to encode Annex B with x264 `ultrafast`/`zerolatency` (baseline, no
  B-frames, IDR every 30 frames, even dimensions).
- WebCodecs decodes in-band SPS/PPS (`avc: { format: "annexb" }`) and draws
  `VideoFrame` to the existing canvas. Static screens re-feed the last JPEG at
  ≤12.5 Hz so ffmpeg flushes and a late decoder still gets fresh frames.
- Fallbacks: no WebCodecs or plain HTTP → JPEG; recording on → JPEG; missing
  ffmpeg/encoder failure/decoder error → JPEG. The status bar shows the real
  codec from agent metrics.
- Evidence: real Chromium over `https://192.168.1.74:8443` showed 84 H.264
  frames (first two keyframes, delta frames ~51 B) and the `H.264` badge; a
  scripted mouse sweep measured 42 frames/206,886 B (~33 KB/s) versus JPEG
  25 frames/1,462,051 B (~210 KB/s) on the same app. Tests: H.264 parser plus a
  real-ffmpeg encoder test (skipped when ffmpeg is absent); full suite pending
  in this pass.
- Limits: ffmpeg is not bundled (licensing is the operator's choice); H.264
  needs TLS (the demo uses a self-signed `:8443` terminator); WebRTC VP8 remains
  opt-in and unproven for frame delivery; session recording is JPEG-only; no
  input-to-photon harness and no RDP/TSplus comparison, so PERF-002 stays
  BLOCKED/IN_PROGRESS.
- Next executable: finish the full `pnpm test` run on this change set, commit,
  and (only with a disposable/elevated lab) exercise the same flow through a
  trusted TLS reverse proxy and a hardware H.264 encoder.

## Phase 6 — advanced security / trusted devices / endpoint posture (2026-12-07, partial)

- Delivered as tested slices, not parity:
  - **SEC-005 trusted browsers:** migration 017, P-256 WebCrypto challenge/response,
    HttpOnly `np_device` identifier, MFA-assured + recent-auth enrollment, 60 s
    single-use challenge, `auth_sessions.device_id/assurance`, reciprocal
    revocation, per-org default-off policy, admin/user UI, audit. Software key;
    no attestation. `tests/unit/trusted-devices.test.ts` 24; integration suite
    on real PostgreSQL; `tests/e2e/device-key.spec.ts` 1 real-Chrome pass.
  - **SEC-006 Defender status:** read-only `Get-MpComputerStatus`/`Get-MpPreference`/
    SecurityCenter2; honest `protected|degraded|at_risk|unknown`; exclusions not
    collected; no mutation route. Real host is `degraded` (CFA/NP off, no ASR).
  - **SEC-007 firewall readback:** effective `ActiveStore`, per-rule filters,
    remote/duplicate/canonical/inactive/GPO/logging/profile drift; on-demand only;
    no runtime mutation. Lab script refuses non-elevated/no-Execute/Any/internet.
- Evidence: `docs/evidence/phase6-security-2026-12-07/`,
  `docs/TRUSTED_DEVICES.md`, `docs/SECURITY_AUTOMATION.md`.
- Next executable:
  1. Run the focused integration suites (`trusted-devices`, `security-posture`)
     serially on `netplus_test`, then the full `pnpm test` and web build.
  2. Add the remaining adversarial session-revocation WS test and an audit
     no-secrets scan; add browser login E2E (register → logout → password-only
     login skips TOTP; clear IndexedDB → TOTP returns).
  3. Lab-only (elevated, disposable VM): firewall Plan → Apply → Apply → rollback,
     verify one canonical rule and unrelated rules untouched. Do not run on this host.
  4. Keep SEC-006/007 IN_PROGRESS and REF-014 BLOCKED; no EDR integration,
     detection/response, ransomware guarantee or firewall enforcement claim.
  5. Optional hardening from the adversarial review: per-route registration rate
     limits, registration-failure audit, duplicate public-key rejection, and a
     periodic drift collector (only then may "drift detected" imply monitoring).
- Do not touch: `clean-os` VM restore, Defender/Firewall settings, paid EDR/CA
  resources, or the untracked vendor `skills/` catalog.

## Phase 5 — media/devices (2026-12-07, partial)

- Delivered: WebRTC LAN VP8 bridge (real Chromium 5 frames/15,794 bytes), host webcam preview (3 distinct 640×480 frames), host audio loopback (non-silent), print-to-PDF (6,238-byte real PDF), secure shared folders (10 integration + 8 policy tests), media/print policy hardening.
- Evidence: `docs/PHASE5_MEDIA_DEVICES.md`, `docs/WEBRTC_TRANSPORT.md`, `docs/HOST_MEDIA.md`, `docs/PRINT_TO_PDF.md`, `docs/SHARED_FOLDERS.md`, `docs/evidence/phase5-media-2026-12-07/`.
- Next executable:
  1. Browser E2E of the full SessionPage webcam/audio/print UI and microphone capture (the current Chromium proof uses the probe page).
  2. TURN/coturn free lab (WSL/pion) + relay candidate/selected-pair evidence; no paid TURN.
  3. Signed virtual camera/microphone driver (E2) and arbitrary app print driver (E2) remain external/blocked.
  4. WebRTC multi-session/codec benchmark (PERF-003) remains blocked by host capacity; full `pnpm test` already passed 669/2 skipped.
- Do not claim WAN/multi-user media, app-level device redirection, drive mapping or RDP/TSplus parity.

## Phase 4 — compatibility / RDS / benchmark (2026-12-07, partial)

- **MSI lifecycle matrix:** PASS on the Server 2022 eval VM (`NP-LAB-BASE`) with
  x64 0.1.0/0.1.1; green JSON `ok=true` at
  `.data/windows-lab/evidence/phase4-msi-matrix-2026-12-07-green.json` (committed
  `docs/evidence/phase4-msi-matrix-2026-12-07-green.json`). The VM is cleanly Off.
  The earlier bullet below is historical.
- **Agent on Server:** NOT RUN. The guest has 1 GiB (~139 MB free) and no Node;
  the API is loopback-only. To proceed: stop the VM, raise it to 2 GB startup
  (min 1.5, max 3), ensure host free RAM ≥2.5 GB, run the agent/API reachable on
  the lab switch (or in-guest), and use VMConnect/console — **not RDP** — to
  avoid starting a new RDS grace.
  restore left the RDS grace key absent; the next RDP logon would start a fresh grace. Clean in place or use
  a fresh licensed lab.  capability. See `docs/WINDOWS_LAB_STATUS.md` §4.
- **TSplus runtime remains BLOCKED_POLICY:** no trial was downloaded, installed
  or activated. Public-documentation delta:
  `research/reports/TSPLUS_V19_ARCHITECTURE_AND_LICENSING.md`. Production RDS
  (CALs/broker) and trusted signing remain BLOCKED_EXTERNAL_COST.
- **Benchmark:** the honest input-to-software-display harness is designed but
  not implemented/run (`docs/PHASE4_COMPATIBILITY_BENCHMARK.md`). PERF-002 stays
  BLOCKED for the comparative baseline. No photon/WAN/load measurement exists.
- Next executable: green MSI JSON confirmed `ok=true`; update Phase 3/REF-018/
  HOST-010 evidence (still unsigned and not agent acceptance). Then either
  (a) free RAM and run the agent-on-Server console test, or (b) implement the
  NetPlus-only latency harness and produce raw JSON.

## Phase 3 — service/install/update (2026-12-07, partial)

- **x64 MSI:** build script passes `-arch x64`; WXS takes `ProductVersion` and
  intentionally retains the generated `service\NetPlusHostAgent.xml` across
  upgrades (the earlier RemoveFile rule broke MajorUpgrade); the config ACL is
  restricted after elevation. Current-payload x64 0.1.0/0.1.1 MSIs are in
  `.data/installer-build` and statically verified (`x64;1033`,
  `ProgramFiles64Folder`, extracted hashes match current source). The checked-in
  delivery MSI is still the old 32-bit artifact. The 2026-12-07 MSI lifecycle
  clean lifecycle passed every step on the Server 2022 eval VM; see Phase 4.
  running eval VM and clean in place. Install → reboot → upgrade to 0.1.1 →
  repair → uninstall was executed on 2026-12-07; result in
  `.data/windows-lab/evidence/phase4-msi-matrix-2026-12-07.json`.
- **Update apply/rollback:** `apps/host-agent/src/update-apply.ts` re-verifies the
  signed manifest/artifact, enforces the rollback floor, locks and journals
  atomically, quarantines rejected artifacts, and tests stop→install→start,
  installer failure→uninstall+previous MSI, reboot codes and crash recovery with
  fake ports (51 unit tests). No real `msiexec`/service adapter is shipped; that
  remains BLOCKED on the clean-VM matrix and trusted signing.
- **Signing:** self-signed lab pipeline revalidated (`SIGNED_UNTRUSTED_LAB`,
  untrusted chain; optional free DigiCert RFC3161 timestamp). Trusted production
  signing remains BLOCKED on a CA-issued certificate; delivery artifacts stay
  NotSigned.
- **Per-user worker:** design only (`docs/SESSION_WORKER_ARCHITECTURE.md`);
  Session-0 supervisor + per-session worker, HMAC pipe, WTS/CreateProcessAsUser,
  backoff and no Session-0 capture. HOST-009 remains BLOCKED; do not merge a
  half-wired service.

## Phase 2 isolation pass (2026-12-07)

- AppContainer adversarial suite **5/5**: only SeChangeNotify, low integrity,
  parent process/named pipe/SCM/clipboard/junction/network/desktop denied; the
  Job active-process limit (not AppContainer alone) is the child-process
  boundary. Evidence: `docs/APPCONTAINER_ISOLATION.md`,
  `docs/PHASE2_ISOLATION_ACCEPTANCE.md`, commit `da0765d`.
- AppLocker in `NP-LAB-BASE`: path-rule policy Enforced; as `labuser1` the
  allowed binary ran and the denied copy was blocked (event 8004); empty policy
  restored and the denied binary ran after reboot. Local-account separation:
  both users non-admin/medium integrity/no dangerous privileges; cross-profile
  read/write/delete and System32 write denied. VM restored to `clean-os`, Off.
- Next executable: T3.1 per-user session worker (P-041); product AUTH-008
  launch-as-user/credential vault remains BLOCKED (no UI/vault/worker);
  AppContainer-in-RDS-VM needs a packaged agent; LocalSystem service config-ACL
  audit remains. Do not move ENF-004/ENF-006 to VERIFIED.

## Program plan (2026-12-07)

- Full phased plan for all 38 open matrix rows: `docs/PARITY_EXECUTION_PLAN_FA.md`
  (phases 0-7, tasks T0.1-T7.5, 38-row coverage table).
- Next executable tasks: T0.1 (repair the two failing E2E specs) and T0.3
  (regenerate and reconcile the matrix), then T2.2 (deploy AppLocker in the
  now-bootable lab VM).

## ENF-009 / REF-016 multi-user RDS lab (2026-12-07)

- Booted `NP-LAB-BASE` (Windows Server 2022 Eval, Desktop Experience) at 2 GB
  (dynamic 1.5-3 GB) from the already-applied offline image; first logon
  installed `RDS-RD-Server`, rebooted once, and stage 2 wrote
  `C:\NetPlusLab\READY.txt` + `lab-state.json` (ok=true, RDS Installed, WinRM
  up, IP 172.27.40.44).
- Created two throwaway local users (`labuser1`, `labuser2`; creds in the
  git-ignored `.data/windows-lab/lab-users-credentials.txt`) in Remote Desktop
  Users; launched two `mstsc` sessions from the host.
- `qwinsta` captured two concurrent independent sessions:
  `rdp-tcp#0 labuser1 2 Active` and `rdp-tcp#1 labuser2 3 Active`; the RDS
  grace key appeared on the first session. Evidence:
  `.data/windows-lab/evidence/rds-two-sessions-2026-12-07.txt` (git-ignored).
- `clean-os` checkpoint created 2026-12-07 03:35; VM cleanly Off afterwards.
- Honest limits: Windows Server 2022 **Evaluation** + RDS **grace**, no CALs,
  single standalone host with no deployment/broker, two users, no per-user app
  isolation. ENF-009/REF-016 stay **BLOCKED** and are lab `TESTED (eval grace)`,
  never VERIFIED.
- Next: production parity still needs RDS CALs and a real deployment; the lab is
  now available for authorized TSplus runtime comparison and for wiring the
  NetPlus agent into a real multi-user host.

## HOST-009 host-agent MSI service lifecycle acceptance (2026-12-07)

- `scripts/windows/test-host-agent-service.ps1` ran the full lifecycle once in an
  elevated PowerShell against `http://127.0.0.1:8080` and passed every step:
  remove previous product/stale service -> install the MSI (53,249,806 B,
  SHA-256 `379d0096...`) -> demand-start LocalSystem service -> enroll with a
  one-time token (host `1442d02a-...`) -> `connected to control plane` and server
  `connected_at`/`last_seen_at` -> automatic start -> stop -> start -> uninstall.
- Report: `.data/host-agent-service-acceptance/report.json` (git-ignored);
  docs: `installer/windows/BUILD_EVIDENCE.md`, `installer/windows/README.md`.
- `configure-host-agent.ps1` now reads the one-time token from
  `NETPLUS_ENROLL_TOKEN`, so automation never puts it on a command line.
- Open findings: the shipped MSI installs 32-bit (`Program Files (x86)`) and its
  payload predates the current wxs and the env-token change; uninstall leaves
  `service\NetPlusHostAgent.xml`; `hosts(org_id, hostname)` plus no CLI hostname
  override means a machine with an existing host row gets 409 `HOSTNAME_EXISTS`
  on a second enrollment (KNOWN_LIMITATIONS 41/42).
- HOST-009 stays BLOCKED: the per-user session worker does not exist and the
  Session-0 service cannot capture or drive an interactive desktop.
- Next executable options:
  1. Rebuild the host-agent MSI from current source (decide x64 vs x86), then a
     clean-VM install/reboot/uninstall pass.
  2. Start the Windows Server VM work for ENF-009/REF-016 (RAM floor is the
     blocker on this host).

## ENF-005 effective AppLocker readback + HOST-010 real-artifact signing rehearsal (2026-12-07)

- ENF-005: `classifyAppLockerReadback`/`readAppLockerPolicyXml` in
  `apps/host-agent/src/isolation-policy.ts` compare the generated AppLocker
  intent with `Get-AppLockerPolicy -Effective -Xml` from the machine. Only an
  exact `Enforced` match is `validated`; empty is `not-configured`; partial or
  `AuditOnly` is `invalid`; cmdlet failure is `invalid`. The probe needs no
  elevation and is non-fatal (`applocker-effective-policy` degrades health;
  AppContainer remains the only fatal file boundary). Real-host result:
  `not-configured` — no policy is deployed.
- `GET /admin/hosts` now returns `isolation: { reported, health }` through the
  existing `hostIsolationSummary` and no longer echoes raw `capabilities`; the
  hosts card shows isolation status, AppLocker readback and the file boundary.
- HOST-010: the lab signing pipeline was rehearsed on copies of the three real
  delivery artifacts: Server EXE, Host-Agent MSI and Beta EXE all verified
  `SIGNED_UNTRUSTED_LAB` (untrusted root, no RFC3161 timestamp). Delivery files
  remain `NotSigned`. Beta workspace hash `75bf7e50…` (137,661,420 B) resolves
  truth-pass item W0-07.
- Evidence: `tests/unit/isolation-effective-policy.test.ts` (7);
  `pnpm test` 589 passed / 2 skipped across 78 files; typecheck and web build
  green; `.data/code-signing/real-artifacts/report.json` (git-ignored);
  `docs/CODE_SIGNING.md` §5.2 and `installer/windows/BUILD_EVIDENCE.md`.
- Honest limits: readback only — no AppLocker deployment/enforcement, no WDAC
  readback (needs elevation), no CA certificate or timestamp, no clean-VM
  install or service start/stop. ENF-005 and HOST-010 stay BLOCKED.
- Not done, deliberately: REF-018 apply/rollback is P-041 (service-safe apply,
  restart, previous-version restore), a feature slice rather than evidence.
- Next executable actions:
  1. One elevated run to install/start/stop/enroll the WinSW host-agent service
     (HOST-009) and, in a VM, deploy a test AppLocker policy and prove a probe
     denial (ENF-005 enforcement).
  2. Repair the two stale Playwright suites (session canvas + desktop-shell).
  3. `COMP-003`: run a real compatibility pass with the apps actually installed.
  4. Decide REF-018: implement P-041 apply/rollback or keep it BLOCKED.


## AUTH-009 LDAP/AD simple bind, admin config and JIT provisioning (2026-12-06)

- The parked adapter is wired into the product: migration `013_directory.sql`
  (`directory_providers`, `directory_identities`), `auth/directory/ldap.ts`,
  `routes/auth-directory.ts` (public status + login), `routes/admin-directory.ts`
  (read/update/test) and `pages/admin/IdentityProvidersPage.tsx` at
  `/admin/identity`. The login page shows a directory button only when a
  provider is configured and enabled.
- Security properties: RFC 4515 escaping, one-expression filter template, a
  single search result, a separate connection for the user bind, AES-256-GCM
  bind-password storage (never returned), explicit group-to-role mapping
  (full DN or RDN, case-insensitive), no auto-link of an existing local email,
  and a hard refusal when the linked account has local TOTP/lockout/suspension.
- JIT provisioning creates a local account only when no local account with the
  directory email exists; the stored password hash is `!directory-password-not-set`
  so password login stays impossible until an administrator sets one.
- Evidence: `tests/unit/ldap-filter.test.ts` (15), `ldap-config.test.ts` (10),
  `ldap-adapter.test.ts` (18), `tests/integration/directory-auth.test.ts` (5).
  `pnpm -r typecheck` green, `pnpm test` 582 passed / 2 skipped across 77 files,
  web build green.
- Honest limits: no real AD/Entra/OpenLDAP acceptance (fake client only), no
  Kerberos/WIA, no nested/primary AD group expansion, no directory MFA step-up,
  and the server resolves the first organization (single-tenant).
- Next executable actions:
  1. `ENF-005`: effective AppLocker/WDAC readback with fail-closed health, or
     keep it BLOCKED; do not claim enforcement.
  2. Repair the two stale Playwright suites (session canvas + desktop-shell).
  3. `COMP-003`: run a real compatibility pass with the apps actually installed.
  4. If a real AD/Entra lab becomes available, run acceptance and move AUTH-009
     to TESTED-with-real-directory; SAML remains BLOCKED.

## REF-006 chunked resume, cancellation and inert preview (2026-12-06)

- Uploads are now chunked and resumable: `POST /files/uploads` creates or resumes
  (same name + SHA-256), `PUT /files/uploads/:id` appends at the exact confirmed
  offset (`409 FILE_OFFSET_MISMATCH` with the real `receivedBytes`), and
  `POST /files/uploads/:id/complete` hashes the whole spool before dispatch.
  The browser resumes after a failed chunk without restarting the file.
- `POST /files/:transferId/cancel` cancels a pending/in-progress transfer, deletes
  the spool and makes the one-time agent token unclaimable; completed rows return
  `409 TRANSFER_NOT_CANCELLABLE`. The history list shows a cancel button.
- `GET /files/:transferId/content?preview=1` serves the first 512 KB inline only
  for a hard-coded text/image allow-list (`text/plain`, png/jpeg/gif/webp) with
  `nosniff` + sandbox CSP; everything else stays an attachment. HTML/SVG/PDF are
  never rendered. The dialog renders text in a `<pre>` and images from a blob URL.
- Evidence: `tests/integration/file-transfer.test.ts` 11/11 (3 new: resume from a
  confirmed offset + stale-offset rejection + empty-file roundtrip; cancel with
  spool deletion and late-cancel refusal; preview cap/content-type/audit).
  Verified: `pnpm -r typecheck` green, `pnpm test` 534 passed / 2 skipped.
- Honest limits: resume needs the user to re-select the file after a page reload
  (no persisted file handle); no parallel chunks, no admin transfer browser,
  no AV/DLP; the offset check is stat-then-open, so concurrent appends rely on
  the final SHA-256 check to reject interleaving.
- Next executable actions:
  1. `AUTH-009` LDAP/AD — done 2026-12-06 (see the top section).
  2. `ENF-005`: either effective AppLocker/WDAC readback with fail-closed health
     or keep it BLOCKED; do not claim enforcement.
  3. Repair the two stale Playwright suites (session canvas + desktop-shell).
  4. `COMP-003`: run a real compatibility pass with the apps actually installed.


## UI-011 observer axe coverage + real contrast fix (2026-12-06)

- The supplementary sweep (`E2E_A11Y_FULL=1`) now includes
  `/admin/sessions/:id/observe` and passes on all 15 routes with 0 serious/critical violations.
- It found a genuine WCAG contrast violation on the observer notice strip (hardcoded
  `text-amber-800` on a dark tint because Lapis is dark while `prefers-color-scheme` is light).
  The observer strip and two equivalent `SessionPage` notices now use `text-warning` /
  `bg-warning/10` tokens tuned per theme.
- E2E drift found and recorded, not hidden: the accessibility session-canvas keyboard test fails
  because the RemoteApp shell hides the canvas until the first real frame, and
  `tests/e2e/desktop-shell.spec.ts` fails 9/9 because the mocked pages are redirected to /login.
  Both suites predate the RemoteApp desktop/auth changes; they need their own repair pass before
  the AGENTS.md "E2E passing" claim can be restored.
- Next executable actions:
  1. Repair the two Playwright suites (seed a real auth cookie for desktop-shell; mock the WS frame
     for the session-canvas test) or move their invariants to component tests.
  2. `REF-006` file-transfer resume/cancel/preview.
  3. LDAP/AD (`AUTH-009`) from the parked `.data/wip` adapter.
  4. Keep `docs/TRUTH_PASS_2026-12-05.md` and `prompts/` untracked until their provenance audit is done.

## ENF-004 AppContainer launch wired (2026-12-06)

- Landed: restricted application launches now use the measured AppContainer adapter
  (`apps/host-agent/src/agent.ts`); the per-launch profile is deleted on exit/terminate
  (`withProfileCleanup`), the session directory is the working directory, and incompatible
  executables fail as `no_visible_window` instead of silently using ACL-only isolation.
- Evidence: `tests/windows/appcontainer.test.ts` 4/4 opt-in (token, capability, visible
  window, adversarial probe), `tests/unit/agent-appcontainer-cleanup.test.ts` 2/2, and a real
  portal session on DEMO-HOST: health `fileBoundary: appcontainer`, `winver.exe` window and
  an 18 KB frame. Docs: `docs/APPCONTAINER_ISOLATION.md`.
- Honest limits: only compatible executables work inside AppContainer (winver/mmc yes;
  charmap/notepad/mspaint/regedit no), no per-desktop session worker, no RDS/restricted-user
  acceptance. Matrix `ENF-004`/`ENF-006` moved BLOCKED → IN_PROGRESS (20 VERIFIED,
  41 TESTED, 27 IMPLEMENTED, 14 IN_PROGRESS, 23 BLOCKED).
- Next executable actions:
  0. `ENF-005`: AppLocker/WDAC is generation-only. Either implement effective-policy readback
     (`Get-AppLockerPolicy -Effective`, WDAC `SiPolicy` status) with honest fail-closed health,
     or keep it BLOCKED — do not claim enforcement.
  1. `REF-006` file-transfer resume/cancel/preview, then `UI-011` axe coverage for the observer page.
  2. LDAP/AD (`AUTH-009`) from the parked `.data/wip` adapter.
  3. Keep `docs/TRUTH_PASS_2026-12-05.md` and `prompts/` untracked until their provenance audit is done.

## After the document truth pass (2026-12-06)

- Landed: `TR-008` multi-monitor and `PUB-007` EXE icon rows corrected, `BLOCKERS.md` B-11/B-13
  rewritten, recovery-code login test and admin↔user message test added, shared `tests/helpers/ws.ts`.
- Gap audit: `docs/IMPLEMENTATION_GAP_AUDIT_2026-12-06.md` (what has no code, what is partial,
  and two stale matrix rows: SEC-012 and TR-003).
- Next executable actions:
  0. Correct the two stale rows in `scripts/docs/generate_matrix.py` (`SEC-012` → TESTED, `TR-003` → IN_PROGRESS) and regenerate.
  1. Continue with LDAP/AD (`AUTH-009`) from the parked `.data/wip` adapter, then file-transfer resume/quota (`REF-006`).
  2. Add the observer page and admin routes to the axe sweep (`UI-011`).
  3. Decide whether the boundary sweep should terminate running sessions at the working-hours edge.
  4. Keep `docs/TRUTH_PASS_2026-12-05.md` and `prompts/` untracked until their provenance audit is done.

## After SES-007 shadowing (2026-12-06)

- Landed: read-only session shadowing with consent/notification. Migration `012_session_observers.sql`,
  `services/session-observer.ts`, gateway observer-ticket branch, admin `POST/DELETE /api/v1/admin/sessions/:id/shadow`,
  observer page + admin eye action + owner notice banner, `shadow.stop` owner stop. Evidence: unit 21,
  integration 11, real-agent session 77 KB frame with `OBSERVER_READ_ONLY`, audit chain
  `shadow_requested/started/input_denied/ended`; full suite 444 passed/1 skipped.
- Next executable actions:
  1. Decide whether the boundary sweep should terminate running sessions at the working-hours edge, or record that as accepted (reconnect-only today).
  2. Add the observer page to the accessibility sweep (axe on `/admin/sessions/:id/observe`).
  3. Continue Wave 1 with SEC-B abuse controls (flood/ticket-guessing limits, honeypot) or SEC-C trusted devices; do not open a third card while two are unproven.
  4. Keep `docs/TRUTH_PASS_2026-12-05.md` and `prompts/` untracked until their provenance audit is done.

## Lab VM (2026-12-05)

- `NP-LAB-BASE` is Off, healthy, with checkpoint `pre-first-boot-2026-12-05`; dynamic
  memory 2.5 GB startup / 2 GB min / 3 GB max; AutomaticStopAction=ShutDown.
- Host free RAM was 1.2 GB, so it was **not** booted (the guest would have paged the
  host). `scripts/windows/vm-boot-when-safe.ps1` is running in the background: it polls
  free RAM and starts the VM only at >= 3 GB free, then waits for the guest heartbeat
  (log `D:\NetPlusLab\logs\vm-boot.log`, exit file in the runner temp dir).
- After the guest heartbeat, the next steps are: verify `READY.txt`, RDS first-logon
  completion, then snapshot `clean-os` and run clean-VM/RDS acceptance.

## After SEC-004 working hours (2026-12-05)

- Landed: migration 010, shared stricter-wins evaluator, launch + reconnect enforcement,
  admin CRUD and the Security-page panel. Evidence: unit 8, integration 4, typecheck green.
- Next executable actions:
  1. Decide whether a boundary sweep should terminate running sessions when the working
     window closes (currently reconnect-only), or record that as accepted behaviour.
  2. Add the working-hours panel to the accessibility sweep (axe on the Security route).
  3. Reconcile the two installer SHA-256 values recorded in `BLOCKERS.md` (W0-07) before
     any release claim.
  4. Continue Wave 1 with SEC-B abuse controls (flood/ticket-guessing limits, honeypot)
     or SEC-C trusted devices; do not open a third card while two are unproven.

Updated: 2026-12-05 20:00 (session-performance build)

## Session performance build (2026-12-05)

Commit `1d59de2` — stale-frame backpressure, 30 Hz cursor, 60 fps WGC, cheaper
encode, 8 MiB WS payload. See `.project-state/PARALLEL_EXECUTION.md` for the
measurements that motivated each change.

- Release bundle: `release/netplus-0.1.0-pre-1d59de2fb356-20261205T161908Z`
  (50 files, 352,082,281 B, audit NO_KNOWN_VULNERABILITIES)
- Setup: `installer/windows/NetPlus-Beta-Setup-x64.exe` and a copy in the bundle
  - 137,661,420 bytes
  - SHA-256 `75bf7e5006eac4eaa7cf6e977181799789e8cdf57d190a8bd39d2d4374d42511`
  - Authenticode `NotSigned`, ProductVersion `0.1.0.1`
- Verified in staging: new `dist/index.js` (512 KiB agent backlog, WGC fps 60)
  and the rebuilt `NetPlusWgcCapture.exe` (sha256 `65f3ecbe…`).
- Not verified: install/upgrade on the second computer, real FPS/latency numbers,
  and whether WGC (not the composited fallback) is active there.

Next executable actions:
1. Run the setup on the test host, confirm `Windows Graphics Capture` in the
   session HUD and read the FPS/latency values back; if it still feels slow,
   capture the host-agent log line `WGC unavailable (code)`.
2. Only then consider H.264/WebCodecs hardware transport — JPEG at 30 fps is the
   practical ceiling of this path.
3. Wave A cards (LDAP, shadowing, posture, backup) stay parked in
   `.data/wip/wave-a-2026-12-05/` until they can be integrated and accepted.

## Parity programme (2026-12-05)

`docs/PARITY_ROADMAP.md` maps all 43 open FEATURE_MATRIX rows (28 BLOCKED, 12 IN_PROGRESS, 3 DISCOVERED). Board: `.project-state/PARITY_PROGRAM.md`.

Running/parallel work:
- **P-001** session cursor de-duplication, white Windows cursor, pointer mapping, restore/letterbox, end-session exit.
- **P-002** IP allow/deny + geo-policy plumbing (migration 006).
- **P-003** SMTP/webhook alerts + heartbeat thresholds (migration 007).
- **P-006** offline Windows Server Eval image preparation in `NP-LAB-BASE` (lab-conditional, RAM-constrained).
- **P-007** Authenticode pipeline + lab self-signed certificate (production CA cert still blocked).
- **P-032** CI CVE/SBOM programme.
- Follow-ups: DB-IP Lite GeoIP data path, local SMTP sink.

Lab facts: `NP-LAB-BASE` exists (Gen2, 2 vCPU, 3 GB, Off); VHDX is ~4 MB so Windows Server is not installed; Server 2022 Eval ISO is present. Host: Windows 11 Pro, 7.9 GB RAM total, ~0.8 GB free. Do not boot the VM until free RAM is at least ~2.5 GB and Wave 1 tests are finished.

Next executable actions:
1. Merge Wave 1 only with typecheck + targeted tests + real-host evidence; serialise `pnpm test` because it drops `netplus_test`.
2. Start P-040 (AppContainer launch adapter) and P-034 (LDAP/AD mock) after the Wave 1 hot files are merged.
3. Install/snapshot Server Eval, then run RDS/clean-VM/isolation acceptance; production RDS CALs remain external.
4. Rebuild the installer only after all merged changes; keep Authenticode unsigned until a CA certificate exists.

## Phase 6 release status (2026-12-04)

## Phase 6 release status (2026-12-04)

Final Phase 6 installer built and upgrade-tested:

- `installer/windows/NetPlus-Beta-Setup-x64.exe`
- 111,318,798 bytes
- SHA-256 `41c7d019a5920dec5ca01bd1dfc0a4c3177572c75ac38050458405d3bfd379ad`
- Authenticode `NotSigned`
- Release bundle `release/netplus-0.1.0-pre-9c2dfff615bd-20261204T183021Z` (clean worktree, 44 files, 351,228,023 B)
- In-place silent upgrade: `install-result.json` ok, services/health ok, installed API/agent/WGC helper/web hashes match, Firefox and Chrome real sessions pass.
- Evidence: `docs/INSTALLATION_TEST_REPORT.md`, `docs/evidence/phase6-real-app-acceptance-2026-12-04.md`.

Next executable actions (not started):

1. Clean-VM install/reboot/upgrade/uninstall acceptance on a disposable Windows VM; the current evidence is an in-place upgrade on the build host.
2. Authenticode signing and timestamping for the setup, host-agent helper/MSI and Electron binaries; do not bypass SmartScreen.
3. Windows package/UWP launcher resolver so Store apps such as Windows 11 Notepad can be discovered; keep `no_visible_window` honest until then.
4. Browser RDP/printing/audio/microphone/drive and true RDP multi-monitor remain BLOCKED on a licensed RDS host + guacd; Desktop Duplication for desktop sessions is not implemented.
5. 24/7 lab hardware and a controlled network/performance matrix.

## Phase 6 result (RDP/device scaffold)

Server-side Guacamole protocol scaffold is implemented and targeted-tested; end-to-end browser RDP, printing, audio, microphone, drive and multi-monitor remain **BLOCKED**. Do not flip capability flags. See `docs/PHASE6_RDP_DEVICE_REDIRECTION.md`.

Next executable RDP actions:

1. **Lab** — provide a licensed Windows Server RDS host and a Linux guacd 1.6.0 sidecar with pinned hashes; record the RDS grace/CAL state. Current host RAM is below the documented floor.
2. **M2 probe** — run `NETPLUS_GUACD_LIVE=1 npx vitest run tests/transport/rdp-gateway-guacd-live.test.ts`; record the advertised RDP parameter list.
3. **M3 route/model** — additive migration for `rdp_targets`/`execution_mode`, a CSRF/ticket mint endpoint, a ticket-subprotocol WebSocket route with Origin checks, and a vendored Apache Guacamole JS client. No placeholder UI.
4. **Printing decision** — Ghostscript commercial/operator-provided/alternative SDK; only then run a real app print test. `print_jobs` remains unused.
5. **Multi-monitor** — do not claim RDP multi-monitor through Guacamole 1.6.x; `GUACAMOLE-288` is open. Agent-mode monitor selection is a separate feature.

## Phase 4 result

Final clean bundle: `release/netplus-0.1.0-pre-977935288be5-20261202T231602Z` (43 files, 351,027,348 B, 42/42 checksums, UNSIGNED, source commit `9779352`).  
Tests: **174 passed + 1 skipped, 29 files**; Playwright portal/accessibility/Electron/WebAuthn; Windows isolation 6/6 and file-transfer 1/1. Audit 0/211; SBOM 147. Feature matrix 128 rows, 39.1% verified/tested, not parity.

## Next executable actions

1. **Code signing** — obtain an Authenticode certificate, sign/timestamp the server EXE, host-agent MSI and Electron binaries, verify `Status=Valid`; do not bypass SmartScreen.
2. **Clean-VM installer acceptance** — elevated server install, service start/stop, HTTPS login, host-agent enrollment, upgrade/repair/uninstall, PostgreSQL prerequisite; record evidence. The existing installers are BUILD_ONLY.
3. **Isolation acceptance** — implement the AppContainer launch adapter and per-desktop session worker, then run adversarial filesystem/shell/desktop tests with restricted identities; the current token/Job/desktop/ACL primitives pass 6/6 but are not full isolation.
4. **WebRTC product integration** — add the host-agent NV12/GDI→encoder path, RTP bridge, TURN/TLS, ticket-bound media authorization and real network/latency acceptance. The POC is verified at 640×360/15 (44/79 ms p50/p95) but is not the product transport.
5. **Browser RDP** — integrate a Guacamole/FreeRDP-class gateway and test against a licensed RDS host. The FreeRDP adapter is build-only.
6. **Printing/audio/device redirection** — signed virtual printer or validated PDF pipeline, audio/mic, multi-monitor, drive/device redirection.
7. **Federation** — SAML/LDAP/AD/Entra/commercial OIDC and physical WebAuthn; generic OIDC and virtual WebAuthn are tested.
8. **Lab runtime** — start `NP-LAB-BASE` after freeing ≥2.5 GB RAM, install Windows Server 2022 Desktop Experience, snapshot `clean-os`, then run TSplus reference workflows and RDP/performance comparisons.
9. **Supply chain** — maintained CVE scanning in CI, SBOM refresh on dependency change, independent penetration test.
10. **Release** — only after gates 1–9 pass; currently ALPHA/INTERNAL, not stable.

## MULTI-USER 01 follow-up

- Domain/AD discovery is IMPLEMENTED_UNVERIFIED: test on a real domain host.
- Add a native NetAPI/LSA helper if exact USER_INFO_2/logon-session data is
  required (documented koffi failure).
- Multi-user capability remains BLOCKED_EXTERNAL: Windows Server RDS + CALs
  (or VM-per-user), two active sessions, cross-session denial, licensed load.

## MULTI-USER 02 follow-up

- Wire the portal UI to /portal/windows (identity link, capacity, create/attach).
- Add a per-session Windows worker (RDS/VM) before enabling a second RDS session.
- Test a successful Windows logon on a real domain/local test account; add
  Kerberos/SPNEGO only with a real domain front end.
- Run licensed RDS + CAL acceptance and cross-session denial on a Server/VM lab.
