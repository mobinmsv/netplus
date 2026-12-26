# Recording fix, MFA QR, shared desktops/auto-login, netPlus Manager and unified installer — 2026-12-23

Status: implemented, targeted tests passing, live hot-patched, and a single unsigned
`NetPlus-Setup-x64.exe` built. Clean-VM installer/upgrade, code signing, real RDP
in-session verification and full test suites remain open.

## 1. RDP recording artifacts and seekable duration

- Recording fix: `apps/web/src/lib/capture-canvas.ts` `drawCaptureFrame()` now fills
  the capture canvas opaque black before each `drawImage`, removing ghost frames caused by
  transparent RAIL canvas regions. Unit test `tests/unit/capture-canvas.test.ts`.
- `apps/api/src/lib/webm-duration.ts`: EBML helper inserts/replaces the WebM Segment Info
  `Duration` (float64 in TimecodeScale units) without touching clusters. Tested against a
  real Chrome `MediaRecorder` fixture `tests/fixtures/media/recorder-no-duration.webm`
  (`tests/unit/webm-duration.test.ts`, 5 tests; fixture has no Duration before patch).
- `RdpSessionPage` tracks duration from recorder start; on stop it waits for chunk uploads
  then calls `POST /api/v1/portal/rdp/launches/:id/recording-finalize` with
  `{ durationMs }`. Route enforces cookie session, CSRF, launch ownership/session binding
  and `sessionRecording` policy, same as chunk uploads.
- `recording.ts` `finalizeRecordingVideo` concatenates chunks, patches duration, writes
  sealed `recording.webm` + `recording.json` atomically; listing prefers the sealed file
  (`finalized: true`, `durationMs`) and Range streaming serves it. New chunk uploads
  invalidate any sealed file for re-finalization; unfinalized/crashed recordings keep the
  chunk fallback. Admin session player shows duration when available.
- Integration `rdp-launch.test.ts` verified chunk upload -> finalize -> byte-range 206 on
  sealed patched WebM, and unit verified duration is finite and clusters/trailer intact.

## 2. TOTP MFA QR code

- `ProfilePage.tsx` renders `qrcode.toDataURL(mfaSetup.otpauthUri)` (existing `qrcode`
  1.5.4 dependency) as an accessible QR image with setup instructions; manual secret,
  copy button, `otpauth://` details and 6-digit confirmation input remain.
- `tests/e2e/mfa-qr.spec.ts` (mocked profile API against the rebuilt frontend): QR image
  renders as PNG data URL with natural width > 100, secret/URI/confirmation stay visible.

## 3. Shared Windows desktop account + single-prompt auto-login

- Migration `apps/api/migrations/030_desktop_assignments.sql` adds
  `applications.desktop_user_id` and `rdp_launches.windows_user_id` (FK `ON DELETE RESTRICT`).
- Shared schema `ApplicationFieldsSchema` accepts nullable `desktopUserId`; admin application
  API validates org/active user, rejects it on `kind=application`, writes it on create/update
  and lists it in app details.
- `createRdpLaunch`: for `kind=desktop` with an assigned user, resolves that user's linked
  Windows account on eligible hosts; fails closed if assigned user is missing/suspended
  (`DESKTOP_ASSIGNED_USER_UNAVAILABLE`) or account unsynced
  (`WINDOWS_DESKTOP_ACCOUNT_NOT_SYNCED`); never falls back to the requester. Host selection
  keeps personal-host owner restrictions. A transaction advisory lock on
  `hostId:windowsSid:desktop` rejects a second active shared desktop (statuses requested,
  launching, running, disconnected) with 409 `WINDOWS_DESKTOP_IN_USE`. Stores
  `sessions.windows_sid` of the assigned account, `rdp_launches.windows_user_id`, session
  metadata `windowsUserId/assignedDesktop`, and returns
  `credentialHint.isOwnAccount=false`. RAIL applications always use the requester's own
  account as before.
- Application editor adds «حساب ویندوزی اجراکننده» for desktop apps (org users + default
  requester); RDP credential dialog explains assigned desktop accounts.
- Auto-login: `apps/web/src/lib/session-credentials.ts` is a memory-only per-tab cache
  (30 min TTL, never Web Storage/IndexedDB/cookie/logs). `AuthProvider` remembers the portal
  password after password/directory login and clears on logout/401/passkey login; profile
  password change clears it. `RdpSessionPage` auto-connects when the launch account is the
  requester's own and the portal password is cached, or when a shared desktop's Windows
  account password was entered once in the same tab; a rejected/failed auto attempt clears
  that credential and returns to the form with the error. Manual submit caches the Windows
  password in memory. UI shows «ورود خودکار با حساب ویندوزی…» and a manual fallback button.
- Tests: `tests/unit/session-credentials.test.ts` (3 passed), integration
  `tests/integration/rdp-desktop-assignment.test.ts` (2 passed: assigned account launch,
  SID/windows_user_id/audit metadata, conflict 409, suspended fail-closed, RAIL rejection),
  E2E `tests/e2e/auto-login-shared-desktop.spec.ts` (2 passed: own-account auto attempt and
  reload fallback; shared desktop first prompt then cached retry). Limitations: reload/new
  tab and passkey/OIDC logins have no password in memory and show the form; passwords are not
  stored.

## 4. NetPlus Manager (Electron) and control panel

- New workspace app `apps/desktop-manager` (`@netplus/desktop-manager`) on Electron 45.8.2:
  - `main.cjs` (`contextIsolation`, `sandbox`, no node integration in renderer, CSP,
    blocked navigation/new windows, single-instance GUI lock); headless `--autostart` starts
    the existing bundled Node agent (`runtime\node\node.exe` + `host-agent\dist\index.js`,
    same per-user config/DPAPI key) and exits, `--stop` kills the agent tree; `--host-agent`
    opens directly on the Host Agent tab. Spawn uses `detached: true` so the scheduled task
    process can exit without killing the agent.
  - `preload.cjs` exposes only semantic IPC methods under `window.netplusManager`.
  - Persian RTL dark UI in `renderer/` with tabs: سرویس‌ها (status/Start/Stop/Restart for
    NetPlusPostgres/API/TLS/HostAgent), تنظیمات سرور (public host, HTTP/TLS ports, HTTPS,
    LAN HTTP), سوپرادمین (list + edit/create + full reset), عامل میزبان (status, pairing,
    start/stop, autostart checkbox, logs, open logs folder), درباره.
- `installer/windows/scripts/manager-helper.ps1` (UTF-8 BOM, AST parsed) with allowlisted
  actions: `status`, `service`, `settings-get`, `settings-apply` (validated repair config,
  backup of repair/.env/manifest, runs existing `install-server.ps1 -Repair`, restores on
  failure), `admin-list`, `admin-reset` (password via temp file removed immediately),
  `agent-autostart` (fixed `schtasks` quoting via `Start-Process -ArgumentList`; removes
  legacy HKCU Run/Startup shortcut; task `ONLOGON`/`HIGHEST`/interactive).
- `installer/windows/src/bootstrap.ts` adds `--list-super-admins`, `--reset-super-admin`,
  `--create-super-admin`: transactional reset of selected super_admin updates email/username,
  password hash, status active, clears lockout, revokes sessions, TOTP secret/recovery codes,
  passkeys, trusted devices/challenges, bumps session_epoch, writes `super_admin.reset` audit
  without secrets. Tested against disposable PostgreSQL 17: list returned admin; reset
  returned `ok=true` and deleted the temp password file.
- Live helper verification on installed host: `status` returned 4 services + health 200;
  `settings-get` returned MOBIN:8080; `admin-list` elevated returned both super admins with
  correct Persian names; `service restart NetPlusAPI` returned all statuses and `/health` 200.
- Playwright Electron smoke against the staged `NetPlusManager.exe`
  (`NETPLUS_INSTALL_ROOT=C:/Program Files/NetPlus`, test-only): window title NetPlus Manager,
  4 service cards with running statuses, settings host MOBIN / port 8080, host agent tab
  showing running/active, zero page errors.
- Live scheduled task now runs `"C:\Program Files\NetPlus\manager\NetPlusManager.exe"
  --autostart` (`State=Ready`, `logon=Interactive`, `runlevel=Highest`, `last_result=0`);
  stop old WinForms launcher/legacy exe removed, Start Menu shortcuts updated to Manager,
  agent started via task and authenticated (HOST-LAN online, live picker `C:\Windows` 200/88
  entries). The old `C:\Program Files\NetPlus\NetPlusHostAgent.exe` was removed.

## 5. Single unified installer

- `installer/windows/NetPlus-Setup.iss` replaces `NetPlus-Beta.iss`, `NetPlus-Server.iss` and
  `NetPlus-HostAgent.wxs` (old files and the three old artifacts deleted from
  `installer/windows`). Components: `server` and `hostagent` (both default selected; host-only
  skips server wizard pages/setup). Common payload installs NetPlus Manager (Electron) into
  `{app}\manager`, scripts, Node runtime, notices; server component installs API/web,
  node_modules, PostgreSQL, Caddy, WinSW services; hostagent component installs host-agent
  runtime. Start Menu has NetPlus Manager and NetPlus Host Agent shortcuts (the latter passes
  `--host-agent`). Uninstall runs Manager `--stop` and `uninstall-server.ps1`; data under
  `C:\ProgramData\NetPlus` preserved unless explicit removal.
- `build-installers.ps1` now stages from working-tree sources (captures uncommitted work),
  builds/stages NetPlus Manager, extracts PostgreSQL always, compiles only
  `NetPlus-Setup-x64.exe`, and emits one SHA256SUMS/installer-manifest entry. Added legacy
  cleanup script (`cleanup-legacy-host-agent.ps1`) to stop/remove old WinSW
  `NetPlusHostAgent` service, remove legacy Run/Startup entries, migrate the Scheduled Task
  to Manager, and remove old MSI Start Menu folder; installer invokes it after file copy.
- Final artifact: `installer/windows/NetPlus-Setup-x64.exe`, 386,243,813 bytes,
  SHA-256 `46b0db049441236ba9c232e41ea50760a3d585eb1b299b0eae10faaaec744e04`, NotSigned.
  `SHA256SUMS` and `installer-manifest.json` updated. Includes latest Manager main/renderer
  (detached spawn + elevated admin-list) and fixed helper/cleanup scripts.

## Verification summary

- `pnpm -r typecheck`: passed all 6 workspace projects (including Manager syntax checks).
- Unit: webm-duration 5, session-credentials 3, capture-canvas 1, host-folders 9 = 18 passed.
- Integration (disposable PostgreSQL 16rc1 on 127.0.0.1:55446): `rdp-launch` 8,
  `rdp-desktop-assignment` 2, `host-folders` 9 = 19 passed. Bootstrap list/reset executed
  against the same disposable database.
- Builds: API, web (asset `assets/index-DNqBH8aY.js`), host-agent, Manager stage; unified
  installer compile (Inno Setup 7, 339 s).
- Playwright mocked tests against the rebuilt live frontend: mfa-qr 1, auto-login 2,
  rdp-ironrdp-page 9, rdp-wasm-smoke 1, shared-files 3 = 16 passed. Manager Electron smoke
  passed (staged exe, live install root).
- Live deploy: API hash `1f610ecfea0afac4f9b9f99150d382a91713d632b1d8a3af390b4cc89fd0c29d`,
  web asset `assets/index-DNqBH8aY.js`, host-agent dist hash `965d6f35d57909e0e0469eafb71671d10ef78da0204370639482aee23757a253`,
  Manager exe hash `6c5e608d5ad6aabc47d95d1ff1769187f511c8d25a3c825ea8c06f47a2063391`;
  backup `.data/live-backup-20261223-unified`. `/health` 200, migration 030 applied, host
  HOST-LAN online after API restart, live picker 200, helper service restart verified.

## Not verified / open limitations

- Unified installer was compiled but **not installed/upgraded on a clean or disposable VM**;
  component selection, host-only install, legacy Server/Beta/MSI cleanup, scheduled task
  migration and uninstall must be exercised in clean-VM acceptance. It is unsigned.
- Real RDP live validation was not run on this single-console-session host: recording
  ghosting/duration in a real RemoteApp session, shared desktop run-as-another Windows user,
  auto-login against real RDP auth, and moved-window RAIL visuals remain to be observed
  qualitatively. Recording/mock/unit/integration tests pass.
- `settings-apply` and `admin-reset` were tested via bootstrap/helper components and unit/
  integration paths, not through a real UAC click in the Electron UI on the live host;
  `settings-apply` could alter ports and was not exercised live.
- Auto-login cache is memory-only, expires after 30 min, and is lost on reload/new tab;
  passkey/OIDC/directory-less logins have no portal password to reuse. Shared desktop needs
  the target Windows account password once per tab session.
- Full `pnpm test`, full Playwright suite, production code signing, trusted certificate,
  independent pentest, RDS/CAL multi-user isolation, TURN/WAN media and the temporary
  super-admin (`tempadmin`) cleanup remain open.

## Follow-up fixes (2026-12-23, after user testing)

- **Manager "no response from management tool" root cause:** the UAC-elevated helper call used
  `Start-Process -ArgumentList @(...)`; PowerShell joins array arguments with spaces without
  quoting paths, so `C:/Program Files/NetPlus/scripts/manager-helper.ps1` was split and the
  elevated helper never wrote a result file. Fixed by passing a single properly double-quoted
  argument string, using the absolute WindowsPowerShell path, `-NoLogo -NonInteractive`, and
  read failures now surface helper stderr/exit details. Installed Manager Playwright smoke
  after the fix verified services (4 cards + health 200), settings (host MOBIN / port 8080),
  host agent status/log, and elevated admin list (2 super_admin options with Persian display
  names). Installed resources were updated on the live host.
- **Manager paper/minimal UI:** renderer restyled with VibeFarsi «کاغذ» (Paper) tokens — warm
  paper background, ink text, vermilion brand accent, hairline rules, underline-only fields,
  no shadows, 2px/1px radii, Vazirmatn variable font bundled under
  `apps/desktop-manager/renderer/fonts/`. Navigation icons changed to minimal line SVG.
  Verified computed font `Vazirmatn...`, Paper background oklch, 4 service cards, no page errors.
- **Installer customisation:** new paper-style sidebar/small bitmaps and icon
  (`wizard-sidebar-paper.bmp`, `wizard-small-paper.bmp`, `netplus-paper.ico`), no
  InfoBefore/welcome/directory/components/tasks/ready pages, a custom «Installation type» page
  (`Server + Host Agent`, `Server only`, `Host Agent only`) driving Check functions for files
  and icons, paper colours/fonts applied to wizard labels in `[Code]`. Still built with Inno
  Setup (custom native wizard; input pages are Inno's custom-drawn TInput* controls, not HTML),
  so UAC and title bar remain Windows-owned. Final rebuilt compressed installer:
  `NetPlus-Setup-x64.exe`, 386,243,813 bytes, sha256
  `46b0db049441236ba9c232e41ea50760a3d585eb1b299b0eae10faaaec744e04`, NotSigned; compile
  succeeded with custom ISS (Inno Setup 7, 295 s). Clean-VM visual/install acceptance still
  pending.


## Follow-up: email removal everywhere + custom Electron installer (2026-12-23)

### Email removed; username is the only identity key

- **API/auth:** `AuthUser` has no `email`; `auth/service.ts` login queries only
  `lower(username)`, audit actor labels use usernames, and the TOTP otpauth label uses
  username. `UserCreateSchema`/`UserUpdateSchema` no longer accept email; admin user
  list/create/update/search/response omit email; groups, hosts (`owner_username`),
  sessions (`user_username`), application assignment principal (`principal_username`),
  host folders (`userUsername`), trusted devices (`userUsername`), network settings
  (`updatedBy`), usage reports/CSV and backup export use username/display name only.
  WebAuthn `userName` and identifier lookup use username; trusted-device/observer audits
  use username; session chat actors use username.
- **Directory/OIDC:** LDAP UI/API/config no longer has `emailAttribute`; directory
  provisioning derives username from sAMAccountName/uid/cn and inserts no email.
  OIDC settings no longer include `autoLinkByEmail`; auto-link-by-verified-email was
  removed, mapping is by issuer/subject, username comes from `preferred_username`/
  `username` (new error `OIDC_USERNAME_REQUIRED`), and linked identities return no email.
  Real Entra/AD acceptance remains BLOCKED as before (mock/fake tests only).
- **Notifications:** email/SMTP channel removed end-to-end (admin API schema, settings
  view, delivery dispatch/test, SMTP module deleted). Notifications are webhook-only;
  Settings UI shows only webhook/health thresholds. Email settings fields are rejected
  (strict schemas return 400).
- **Database migration 031_remove_email.sql:** makes legacy `users.email` nullable with
  default `''` and drops its unique index so inserts no longer need email; strips
  `emailEnabled`/`emailRecipients` from stored notification settings and deletes
  historical email delivery rows. Legacy internal columns on users/directory/OIDC
  tables are retained for upgrade compatibility but are never read or returned by the
  product API/UI.
- **Installer/bootstrap/Manager:** `SEED_ADMIN_USERNAME` (default `admin`) replaces
  `SEED_ADMIN_EMAIL`; bootstrap seed/list/reset/create super-admin use `--admin-username`
  only; Manager admin list/reset UI has no email field; install config writes
  `adminUsername`. Login UI label is «نام کاربری»; admin/user/profile/multi-user/reports/
  shared-files/host/host-folders/trusted-devices/working-hours/application-editor pages
  show only usernames; web source has no email strings/fields.
- **Tests updated:** helpers seed username `admin`, test login normalizes legacy
  email-shaped identifiers to their username local-part, user creation sends username,
  and edited integration/unit/E2E fixtures reflect username/webhook-only contracts.

### Custom HTML/Electron installer (replaces Inno Setup)

- New `installer/windows/installer-app/`: frameless Electron app with Paper/Vazirmatn
  HTML/CSS/JS wizard (installation type -> network/ports -> initial admin username/
  password -> review/install -> progress/result), no default Windows/Inno wizard pages
  or InfoBefore screens. **Browse buttons** are provided for install directory, data
  directory, and PEM certificate/key paths via a native directory/file dialog IPC
  (`installer:browse-path` with stubbed-dialog Playwright verification).
- `installer/windows/installer-app/scripts/install-payload.ps1` performs the elevated
  installation (stops old services, cleans app dirs while preserving data, copies shared
  Electron runtime to `{app}\manager` and swaps in Manager app layer, copies common
  runtime/scripts/notices/node_modules, server/host payloads, runs legacy cleanup and
  `install-server.ps1`, creates Start Menu shortcuts and Apps & Features uninstall
  registration). `uninstall-netplus.ps1` removes services/shortcut/registration and
  schedules install-dir cleanup while preserving data by default.
- Native `.NET Framework` C# bootstrapper (`Bootstrapper.cs`, UAC manifest, custom
  icon/version) embeds the compressed runtime+payload. Extraction uses Windows
  `tar.exe` (bsdtar) after `.NET ZipFile` failed on long `node_modules` paths; verified
  final bootstrapper extracts 12,514 payload files and launches the Electron UI.
- Build script now stages current workspace API/web/host-agent/Manager builds, copies
  real hoisted `node_modules` via robocopy, trims unused host-agent duplicate runtime,
  and compiles the custom installer; `NetPlus-Setup.iss` and old BMP/ICO assets removed.
  Final artifact: `installer/windows/NetPlus-Setup-x64.exe`, 362,648,064 bytes, SHA-256
  `3c7b085e7364d64b5df055b24722eb4a07bf20f94d0a40c4ce790ec6fdffdc35`, NotSigned.
- Verification this pass:
  - `pnpm -r typecheck` pass; `pnpm --filter @netplus/web build`,
    `@netplus/api build`, `@netplus/host-agent build`, `@netplus/desktop-manager build`
    pass.
  - Unit: notifications/ldap-adapter/ldap-config/ldap-filter/oidc-config 64 passed.
  - Integration (disposable PostgreSQL 55446): notifications 9, directory-auth 5,
    host-folders 9, personal-hosts 3, OIDC 10, auth-security 12, WebAuthn 9 = 57 passed.
  - Installer UI Electron Playwright smoke: 3-step navigation, browse dialog stubbing
    for install/data/cert/key paths, password validation, review summary, Paper font/
    background, no page errors. Custom installer host-only install+uninstall smoke:
    result ok (Manager runtime + host-agent + node_modules), uninstall removed temp
    install dir, registry key and Start Menu folder. Final exe bootstrapper extracted
    embedded payload and launched UI; `Get-AuthenticodeSignature` = NotSigned.
- Not verified / open: clean-VM full server install/upgrade/rollback/uninstall and
  host-only acceptance of the new exe; real UAC click-through/dialog interaction in
  the packaged installer; live deployment of the updated build was not re-run this pass
  (local NetPlus services were not active); full unit+integration suite and browser E2E
  not rerun; old historical Inno/WiX evidence docs remain as history only.


## Follow-up: install failure after stopping legacy host-agent node (2026-12-23)

- User's first full install failed at copying `node_modules` with `robocopy` exit code 9
  (`Copy failed (9) ... -> C:\Program Files\NetPlus\node_modules`). Diagnosis: the
  installed interactive host agent was running as `{install}\runtime\node\node.exe`
  (not `NetPlusHostAgent.exe`) and kept native `node_modules` `.node` files mapped, so
  cleanup could not remove old files and robocopy failed on locked files.
- Fix in `installer/windows/installer-app/scripts/install-payload.ps1`: stop services
  first, then terminate all processes whose executable path is under the install
  directory (plus Manager/HostAgent names) via `taskkill /T /F`; fail loudly if any old
  path remains locked after removal retry; include robocopy log tail in copy errors.
- Verification: isolated host-only install -> started a node process from the installed
  runtime requiring `koffi`/`sharp` (locks native modules) -> re-ran installer over it;
  second install stopped that process, replaced `node_modules`, and returned ok; uninstall
  removed the temp install. Payload zip was patched in place for the script entry and
  final bootstrapper recompiled. New final artifact:
  `NetPlus-Setup-x64.exe`, 362,648,064 bytes, SHA-256
  `3c7b085e7364d64b5df055b24722eb4a07bf20f94d0a40c4ce790ec6fdffdc35`, NotSigned.
- Still not run: clean-VM full server install of the rebuilt exe, real UAC/dialog click,
  full test suite/E2E, live deployment; the previously failed machine's partial install
  was not completed by agent (the fixed exe should be re-run by the user).


## Follow-up: automatic RDP Wrapper install and organization-host pairing (2026-12-25)

- **RDP Wrapper auto-install:** `installer-app/scripts/install-payload.ps1` now checks the
  Windows edition (`ProductType=WinNT`), runs `scripts/install-rdpwrap.ps1 -Status` before
  install, runs the installer automatically when inactive (full and host-agent modes;
  server-only and Windows Server skip with explicit log), then re-runs `-Status` and fails
  the install if `rdpwrap.dll`/TermService verification is not active. The result JSON now
  carries `rdpWrapper {applicable,beforeActive,afterActive,installed}`.
- **RDP Wrapper script fixes verified live:** fixed invalid `reg.exe` `HKLM:\...` paths and
  idempotent registry writes for read-only TrustedInstaller keys (`Clip/DND/Dynamic VC`), and
  updated the error location log. Live verification on this Windows 11 host: `-Uninstall`
  -> `-Status` exit 1 inactive; installer payload stage auto-installed RDP Wrapper from
  inactive state (`beforeActive=false`, `installed=true`, `afterActive=true`); final
  `-Status` exit 0 (`ServiceDll=C:\Program Files\RDP Wrapper\rdpwrap.dll`, TermService
  loaded=True, supported build 22000.2538). Direct cycle uninstall -> status fail -> install
  -> status pass was also exercised.
- **Host beside Manager always organization:** portal/admin pairing approval now forces
  `scope="organization"` for any approver with `hosts.enroll` (even if a legacy client sends
  `scope=personal`), and allows an administrator to convert their own previously-personal
  host to organization; the PairingApprovalPage shows only the organization action for
  admins, while non-admin personal pairing remains unchanged. `tests/integration/host-pairing.test.ts`
  added a case approving with `scope: personal` and asserting `scope=organization`,
  `ownerUserId=null`, DB `owner_user_id IS NULL` (host-pairing + personal-hosts 7 passed).
  Live MOBIN host was already converted to organization; live API/web/scripts were
  hot-patched and services repaired (NetPlusAPI + NetPlusPostgres Running, API health 200,
  agent online 1, web asset `index-usWDvyGK.js`; Start Menu shortcuts/uninstall entry restored).
- **Final artifact:** `installer/windows/NetPlus-Setup-x64.exe`, 362,648,064 bytes, SHA-256
  `3c7b085e7364d64b5df055b24722eb4a07bf20f94d0a40c4ce790ec6fdffdc35`, version
  `0.1.0-beta.5`, NotSigned. Bootstrapper extraction verified again on final exe (12,514
  payload files, Electron UI launched). Unit `rdpwrap-install-script` 3 passed; typecheck all
  workspaces pass; integration host-pairing 4 + personal-hosts 3 passed.
- Open: clean-VM full server install/upgrade/rollback/uninstall; full suite/E2E; real
  interactive UAC/dialog click; signing; RDS/CAL; TURN/WAN; independent pentest.


## Follow-up: installer missing-script failure on another system (2026-12-27)

- **Report:** beta.5 on another system failed with «اسکریپت نصب در بسته پیدا نشد».
  The released exe/zip did contain `resources/app/scripts/install-payload.ps1`, so the
  loose extracted `.ps1` was unavailable at runtime (temp cleanup/quarantine race); the
  old check depended on that single extracted file.
- **Fix:** `installer-app/scripts/stage.mjs` now also embeds both PowerShell scripts in
  `resources/app/embedded-scripts.cjs`. `installer-app/main.cjs` caches that bundle at
  startup, materializes `install-payload.ps1` and `uninstall-netplus.ps1` under
  `%LOCALAPPDATA%\NetPlus\installer\scripts`, and launches PowerShell from there (only
  falls back to extracted copies if the embedded bundle is unavailable). Temp cleanup
  now checks for a running `NetPlusInstaller.exe` before removing the extracted runtime
  and uses absolute System32 paths. Version bumped to `0.1.0-beta.6` (bootstrapper
  `0.1.0.6` so the old temp cache is not reused).
- **Verification:** `pnpm -r typecheck` pass. Unit `installer-embedded-scripts` 3 +
  `rdpwrap-install-script` 3 passed. Beta.6 bootstrapper extraction produced 12,596
  extracted files including `resources/app/embedded-scripts.cjs`; a Node harness with
  the extracted `resources/app/scripts` folder deleted still materialized both scripts
  under LocalAppData and spawned `powershell.exe -File ...\install-payload.ps1`; the
  extracted Electron installer UI launched and stayed alive for 4 s. Release artifact:
  `installer/windows/NetPlus-Setup-x64.exe`, 362,654,720 bytes, SHA-256
  `3163f6a803877e35f84a3974d87466fda9fe18955c9d2acb3228694604605789`, NotSigned.
- **Still not verified:** real interactive install on the failed second machine or a clean
  VM, real UAC/dialog click-through, full suite/E2E, signing; clean-VM acceptance remains
  open.


## Follow-up: RDP Wrapper false-negative on Windows 10 19045 (2026-12-27)

- **Report:** beta.6 install on Windows 10 19045.3693 completed the server install but
  failed at `RDP Wrapper verification failed after installation`; the log showed
  `ServiceDll=C:\Program Files\RDP Wrapper\rdpwrap.dll`, `rdpwrap.dll loaded=True`, but
  `RDP Wrapper INI ... build 19045.3693 supported=False`.
- **Root cause:** `install-rdpwrap.ps1` checked the INI against the OS registry
  `CurrentBuild` (19045). Windows 10 22H2 uses `termsrv.dll` version build `19041.x`
  (shared 19041 binaries) and the RDP Wrapper INI contains `[10.0.19041.*]` sections, so
  the status check falsely failed even though the wrapper was installed and loaded;
  autoupdate then ran unnecessarily and still could not find a `19045` section.
- **Fix:** `install-rdpwrap.ps1` now reads `System32\termsrv.dll` file version, derives
  both its build prefix and the OS build prefix (`WrapperBuilds`), and checks the INI for
  either via `Test-IniHasBuild` in both `-Status` and `Assert-IniForBuild`. The status
  line also prints the `termsrv` version. Verified: Windows PowerShell AST parse; live
  `-Status` on the Windows 11 host still exits 0 (`termsrv 10.0.22000.1 supported=True`);
  bundled INI check returns true for simulated Windows 10 (`build 19045`, `termsrv
  19041.3636`) and Windows 11 (`22000`). Unit `rdpwrap-install-script` 3 +
  `installer-embedded-scripts` 3 passed; typecheck pass.
- **Artifact:** `installer/windows/NetPlus-Setup-x64.exe`, 362,654,720 bytes, SHA-256
  `6cd7cdcb5aa0af3f4b9e8796946fece50dc93e205b098b2fcc281530da9ba6cd`, version
  `0.1.0-beta.7`, NotSigned. Published GitHub release `v0.1.0-beta.7`.
- **Not re-run:** actual beta.7 install on the Windows 10 second machine (user to retry);
  clean-VM/full suite/signing remain open.
