# Recording fixes, MFA QR, shared desktops, Electron Manager and unified installer — design

Date: 2026-12-23
Status: proposed for approval

## Intent

Fix the RDP recording artifacts and non-seekable playback observed in the lab, add a scannable
TOTP QR code, let a Windows desktop be bound to a specific Windows account (so an accountant can
open an administrator's Windows desktop while normal RAIL apps still run as the requesting user),
remove the second password prompt with an opt-in transient auto-login, replace the WinForms host
agent launcher with a polished Electron "NetPlus Manager" that also acts as a XAMPP-like service
control panel, and ship everything as one Windows installer instead of three artifacts.

User decisions already taken:

- One combined Electron app (`NetPlus Manager`), not two separate Electron apps.
- Shared desktop accounts do not have passwords stored on the server; the launch asks for the
  target Windows account password when needed. A transient in-memory cache avoids asking twice in
  the same browser tab/session.
- Both questions were approved; implementation follows this design.

## Goals

1. Recorded RDP video has no ghost frames from previous frames and is a normal seekable file with
   finite duration, not an open-ended stream.
2. Profile MFA setup shows a QR code from `otpauthUri` plus the manual secret and confirmation code.
3. `kind=desktop` applications can have an assigned Windows account (a portal user with a linked
   Windows account). Assignments still grant portal access; RAIL applications always run as the
   requesting user's own linked Windows account.
4. A portal password login lets the same browser tab auto-connect RAIL or a desktop as the user's
   own linked account without asking for the password again. Shared desktops ask once for the
   target account's Windows password, remember it only in memory for the tab session, and reuse it.
5. One Electron Manager app provides Host Agent onboarding/status/autostart/logs and XAMPP-like
   service start/stop/restart, server port/settings, and super-admin credential reset under UAC.
6. One unsigned Inno Setup `NetPlus-Setup-x64.exe` replaces the Beta Setup, Server Setup and Host
   Agent MSI artifacts, with selectable Server / Host Agent installation modes.

## Non-goals and anti-goals

- Do not store Windows passwords, portal passwords, or secrets in localStorage,
  sessionStorage, IndexedDB, cookies, server logs, audit details, or files. No new server-side
  credential vault.
- Do not run shared desktops on personal hosts owned by another user; keep personal-host isolation.
- Do not break RAIL authorization or make the assigned Windows account skip application access,
  deny precedence, schedules, instance limits, or audit.
- Do not add Session-0 host-agent services; the agent remains an interactive per-user process.
- Do not require a new network service, TURN, or WAN behavior for this work.
- Do not fake installer/signing/clean-VM claims; artifacts remain unsigned until signing exists.

## Existing findings

- The capture canvas in `RdpSessionPage` draws the shadow-DOM canvas without clearing it. Since
  RAIL canvas pixels can be transparent after the 2026-12-23 transparency patch, `drawImage`
  leaves old pixels in transparent areas, producing ghost frames.
- `MediaRecorder` produces WebM clusters without a finite Duration in Segment Info; the admin
  `<video>` therefore behaves like a live stream (`Infinity` duration / poor seeking).
- `qrcode` 1.5.4 and `@types/qrcode` are already dependencies of `apps/web`; MFA setup currently
  only shows the secret and `otpauth` URI.
- `createRdpLaunch` currently always calls `listLaunchReadyWindowsAccounts(db, requesterId)` and
  fails if the requester has no synced account on the chosen host.
- The installed setup has three artifacts (`NetPlus-Beta-Setup-x64.exe`, `NetPlus-Server-Setup-x64.exe`,
  `NetPlus-Host-Agent-x64.msi`) and a C# WinForms `NetPlusHostAgent.exe` launcher. The Beta Inno
  Setup already contains server + host-agent payload; the MSI uses WiX and a WinSW Session-0
  service.
- Server install state lives in `C:\Program Files\NetPlus`, data in `C:\ProgramData\NetPlus`,
  server env in `server\api\.env`, and sanitized repair/settings in `repair.json`. Privileged
  scripts already exist (`install-server.ps1 -Repair`, `manage-server.ps1`, bootstrap helper).
- Portal login (`AuthProvider.login` / `loginWithDirectory`) receives the password in memory;
  there is no persistent auth password and passkey/OIDC login does not receive one.

## Approaches considered

### Recording timeline and ghosting

- **Chosen: client canvas reset + server-finalized WebM.** Fill the capture canvas with opaque
  black before each `drawImage`, and add a CSRF/session-bound finalize call on stop carrying
  `durationMs`. The server concatenates numbered chunks, injects/updates the WebM Segment Info
  Duration element with a small tested EBML helper, writes one sealed `recording.webm`, and serves
  it with Range; unfinalized crash recordings keep the existing chunk fallback.
  - Pros: no ffmpeg dependency, bounded browser memory, server-side artifact is seekable and
    downloadable by any player; fits existing chunk upload and policy checks.
  - Cons: EBML helper must be correct for Chrome MediaRecorder output; finalized file duplicates
    chunk bytes until chunks are pruned.
- Alternative: switch to WebCodecs + a WebM muxer in the browser. More code and browser API
  coupling; not needed for Chrome/Edge product path.
- Alternative: run ffmpeg/ffprobe on the API host after stop. Works but adds external binary and
  operational dependency; reserved as a later recovery/transcode option only.

### MFA QR

- **Chosen:** render `QRCode.toDataURL(otpauthUri)` client-side with the already-installed
  `qrcode` package and show an accessible `<img>` plus step instructions, keeping the manual
  secret/copy button and confirmation code. No server change needed (no secret in URL/query).
- Alternative: server generates PNG/SVG; duplicates dependency and exposes setup secret in a
  response binary route.

### Desktop assigned Windows account and launch identity

- **Chosen:** add nullable `applications.desktop_user_id` (portal user whose linked Windows
  account runs the desktop; `NULL` keeps existing "requester's own account" behavior for old
  rows; FK is `ON DELETE RESTRICT` so deleting an assigned user cannot silently turn a shared
  desktop into a personal one). If the assigned user is later suspended or has no active linked
  account, launch fails closed with an explicit assigned-desktop-account error and never falls
  back to the requester. For `kind=desktop` with an assigned user:
  - resolve that assigned user's launch-ready Windows account on eligible hosts instead of the
    requester's account; RAIL remains requester-only;
  - store requester as session owner and record the assigned Windows user in launch metadata /
    `rdp_launches` for audit;
  - keep existing application assignment checks for access; personal hosts remain owner-only, so
    shared desktops must run on organization hosts (or a host owned by the requester);
  - serialize host selection for the assigned account and reject a second active desktop for the
    same host+SID with 409 `WINDOWS_DESKTOP_IN_USE`. "Active" covers `requested`, `launching`,
    `running`, and `disconnected` sessions (a disconnected RDP session can still hold the
    desktop); existing per-user instance/timeout rules still apply. A requester can terminate
    their own session in «نشست‌های من»; admins with `sessions.manage` can terminate any org
    session; the timeout sweeper continues to clear expired sessions. No automatic takeover of
    another user's session is added.
  - return the assigned account in `credentialHint` with a flag indicating whether it is the
    requester's own account, so the browser knows whether portal-password auto-login applies.
- Alternative: expose all local Windows accounts to admins for direct selection. More UI and
  identity-binding complexity; linked portal users already provide a managed account.
- Alternative: store the assigned account password. Rejected by the no-secrets invariant.

### Auto-login without double password entry

- **Chosen: in-memory, per-tab credential cache.**
  - After a successful password/directory login, keep the portal password in a module-level
    memory store keyed by `user.id` (never persisted anywhere). Clear it on logout, 401/user
    change, password change, or page unload.
  - On a launch whose assigned account is the requester's own, the RDP page auto-connects using
    the cached portal password, showing a brief "اتصال خودکار" state with a fallback "تغییر رمز"
    option. RAIL and own-account desktop both benefit.
  - For a shared desktop assigned to another Windows account, the first launch asks for that
    Windows account's password (fixed username shown); after entry it is cached only in memory
    keyed by `domain\\username` for the tab session and reused by later launches. The cache is
    cleared if the connection reports an authentication error so the form reappears.
  - If no credential is cached (page reload/new tab, passkey/OIDC login where no password exists,
    or expiry), fall back to the existing credential form; never block the user.
- Alternative: persist encrypted passwords in browser storage or on the server. Rejected:
  expands credential exposure and violates current policy.
- Alternative: browser password manager / WebAuthn only. Cannot auto-fill IronRDP reliably, no
  cross-browser contract.

### Electron Manager and service control

- **Chosen: one `apps/desktop-manager` Electron app (`NetPlus Manager`).**
  - Built as a Vite/React renderer (Persian-first RTL, VibeFarsi-like tokens, light/dark) plus an
    Electron main/preload with a narrow allowlisted IPC API. `contextIsolation`, `sandbox`,
    `nodeIntegration=false`, CSP, block navigation/new windows; no remote content.
  - Tabs: «سرویس‌ها» (status/start/stop/restart of NetPlusPostgres, NetPlusAPI, NetPlusTLS,
    NetPlusHostAgent), «تنظیمات سرور» (validated HTTP/TLS/public-origin settings reusing
    repair/install config flow), «سوپر ادمین» (set email/username + new password, optional
    disable TOTP, via the bundled bootstrap helper), «عامل میزبان» (pairing wizard, status,
    start/stop, autostart Scheduled Task, logs), «درباره».
  - App starts `asInvoker`; privileged actions invoke a fixed bundled PowerShell/Node helper with
    `Start-Process -Verb RunAs` (UAC). User-supplied values are passed as argv arrays or a
    restricted temporary file; passwords are written to a 0600-equivalent temp file only for the
    existing bootstrap `--admin-password-file`, never to command line/logs, and the helper deletes
    the file immediately. Service queries work without elevation; mutations/restart require UAC.
  - Host Agent behavior reuses the existing bundled Node runtime and `host-agent/dist/index.js`
    and the per-user `%LOCALAPPDATA%\NetPlus\agent\agent.json` + DPAPI key. Electron replaces the
    WinForms launcher UI; `NetPlusManager.exe --autostart` is the headless scheduled-task entry
    and `--stop` stops the agent tree. Autostart uses the existing `NetPlusHostAgent` Scheduled
    Task migration (`ONLOGON`, `HIGHEST`, interactive user) with the Manager path, and removes
    legacy HKCU Run/Startup entries. Pairing opens the browser pairing link and polls state.
  - Installer creates Start Menu shortcuts for Manager and «NetPlus Host Agent» (opens the host
    agent tab) and packages Electron runtime once.
- Alternative: keep WinForms + add WebView2/HTML skin. Much smaller but does not meet the
  explicit Electron request.
- Alternative: two Electron apps (Host Agent + control panel). Duplicates ~200 MB runtime and
  two update paths; rejected.

### Single installer

- **Chosen: one Inno Setup `NetPlus-Setup-x64.exe`** replacing `NetPlus-Beta-Setup-x64.exe`,
  `NetPlus-Server-Setup-x64.exe`, and `NetPlus-Host-Agent-x64.msi`.
  - Wizard/component choice: Server + Manager (PostgreSQL, API, portal, services, config wizard),
    Host Agent + Manager (Electron Manager, Node runtime, host-agent payload, shortcuts), or Both.
  - The same payload contains server, host-agent, runtime and Manager; Inno Setup `[Components]`
    / tasks and conditional `[Run]` entries route install. Host-only skips DB/server setup;
    server mode keeps existing `install-server.ps1` (DB, migrations, seed, firewall, env,
    services); upgrading over the current Beta install preserves `C:\ProgramData\NetPlus` and DB.
  - Drop the separate Host Agent MSI/WinSW Session-0 service path from releases; agent remains
    the interactive per-user Manager/Scheduled Task flow already shipped in Beta. Remove the
    three old output artifacts and update `build-installers.ps1`, manifests, SHA256SUMS, docs and
    parser/unit tests. Silent installs accept `/VERYSILENT /COMPONENTS=...`.
  - Electron packaging runs before Inno staging (electron-builder `--dir` or equivalent) so the
    single exe contains `manager/` once.

## Detailed behavior and interfaces

### Recording

- `RdpSessionPage.startRecording`: each draw fills the temporary canvas with `#000` before
  `drawImage`; no alpha accumulation. Keep 5 fps/1.2 Mbps WebM/VP8 capture.
- Client tracks `recordStartedAt = performance.now()`; on stop, after `MediaRecorder` stops,
  calls `POST /api/v1/portal/rdp/launches/:id/recording-finalize` with `{ durationMs }` (same
  cookie/CSRF/session/policy checks as chunk upload). Failures mark recording error but keep
  chunks available.
- `services/recording.ts`: add EBML helper to read/insert the Segment Info `Duration` (float64,
  `0x4489`) and rewrite Info/Segment sizes without touching cluster payloads; test against a real
  Chrome MediaRecorder WebM fixture (generated in Playwright or committed test fixture). Sealed
  file `recording.webm` written atomically under the session dir; `listRecordingVideo` prefers it
  and reports `finalized: true` plus `durationMs`; Range streaming serves the sealed file, or
  concatenates chunks when unfinalized. Limit finalized size/cap consistently with chunk cap.
- Admin player uses the same `<video controls>`; finalized duration is finite and seeking works.
  Legacy JPEG frame conversion stays unchanged.

### Desktop assigned account + auto-login internals

- Migration `030_desktop_assignments.sql`:
  - `ALTER TABLE applications ADD COLUMN desktop_user_id uuid REFERENCES users(id) ON DELETE RESTRICT;`
  - record assigned Windows user on launch/session for audit (either add
    `rdp_launches.desktop_user_id uuid` or store in session metadata; choose explicit column for
    queryability).
- Shared schema (`applications`): add `desktopUserId: uuid.nullable()`; reject non-null for
  `kind=application`; API verifies user belongs to same org and is active at create/update.
- `createRdpLaunch`: determine `runAsUserId = mode === "desktop" && application.desktop_user_id
  ? application.desktop_user_id : input.userId`. If an assigned desktop user is missing,
  suspended, or has no active window account record, deny with
  `DESKTOP_ASSIGNED_USER_UNAVAILABLE` (or `WINDOWS_DESKTOP_ACCOUNT_NOT_SYNCED` when the user is
  active but the account is not synced) instead of silently using the requester. Load ready
  accounts for `runAsUserId`. For shared desktop, skip requester-account requirement; keep
  requester host ownership rules; take advisory lock `${host.id}:${account.sid}:desktop` in the
  transaction and check the active status set (`requested`, `launching`, `running`,
  `disconnected`) on the same host+SID -> 409 `WINDOWS_DESKTOP_IN_USE`. Store `windows_sid` from
  the assigned account and record `runAsUserId` in `rdp_launch_created` audit/session event
  metadata. Return `credentialHint: { username, domain, isOwnAccount: runAsUserId ===
  input.userId }`.
- `ApplicationEditorPage`: for `kind=desktop`, show a Combobox «حساب ویندوزی اجراکننده» listing
  org users; leave option/blank labeled «کاربر درخواست‌کننده (بدون تخصیص)». Sends null for RAIL.
  List/detail UI shows the assigned user's name when set. Help text explains shared desktops run
  as that Windows user, access is via assignments, and personal hosts cannot be shared.
- RDP credential page copy uses fixed username and, for shared desktops, explicitly says which
  Windows account it signs in as; never shows another user's email or password.
- Frontend `lib/session-credentials.ts`: in-memory Map stores `{ portalPasswordByUserId,
  windowsPasswordByAccountKey }`; clears on logout, auth user change, password change, `storage`
  is never touched. `AuthProvider.login`/`loginWithDirectory` call remember; `logout`/401 clear.
  `RdpSessionPage` auto-connect effect: if launch credential matches self and portal password
  exists, or assigned Windows account has cached password, start connect automatically without
  showing the credential form; on auth/launch failure clear the matching cached secret and show
  the form with the error. Manual submit caches the password and proceeds. Show a small «اتصال
  خودکار» indicator during auto-connect and a «ورود دستی» fallback link to show the form.

### Manager APIs/helpers

- `bootstrap.ts` gains `--list-super-admins` (read-only id/email/username/org list, no secrets)
  and `--reset-super-admin --user-id <uuid> --admin-email <email> --admin-username <user>
  --admin-password-file <path>` operating on `DATABASE_URL`. The Manager's super-admin tab lists
  existing `super_admin` users across organizations (or creates one if none exists), then resets
  the explicitly selected account:
  - updates email/username (unique validation across the org), password hash, status active,
    `must_change_password=false`, clears failed login count/lockout, bumps `session_epoch` and
    revokes sessions;
  - clears all MFA/recovery factors for that account: deletes TOTP secret and recovery codes,
    WebAuthn passkeys, trusted devices and their challenges, so a reset cannot be bypassed by a
    previously enrolled passkey/trusted browser; the UI states this warning before applying;
  - records an audit event (`super_admin.reset`) without password/secret values and prints/logs
    no secret. It never changes other accounts or other organizations.
  It is bundled into installed `server/api/dist/bootstrap.js` (or installed `scripts/`) for the
  Manager helper; in host-only installs the tab is hidden/disabled.
- Manager helper script (`scripts/manager-helper.ps1`) with allowlisted actions:
  - `status` (non-admin read): SCM query for known NetPlus services and install manifest info.
  - `service start|stop|restart <name>` (elevated): validates allowlisted service names.
  - `settings apply` (elevated): validates a JSON payload of permitted repair-config fields
    (HTTP port, HTTPS/TLS port, public origin/LAN binding), backs up `repair.json`/`.env`, writes
    the updated repair config, runs `install-server.ps1 -Repair` preserving DB/admin, verifies
    health, rolls back files on failure.
  - `admin reset` (elevated): takes a restricted temp password file, runs bootstrap reset, deletes
    the temp file and returns only success/error.
  - `agent start|stop|pair|autostart` (elevated when needed): same commands/paths as the old
    launcher, writes pid/pairing files under `%LOCALAPPDATA%\NetPlus\agent`.
- Electron preload exposes only these semantic methods; renderer never gets raw child_process or
  filesystem access. All actions validate inputs in main and helper; errors are plain messages.

### Single installer layout

- Staging payload includes `server/`, `host-agent/`, `manager/` (Electron dir), `scripts/`
  (including `manager-helper.ps1`, install/uninstall), `runtime/`, `postgres/`, `caddy/`,
  `service/`, docs/notices. Inno Setup components:
  - `server`: server files, DB/service setup, repair/manager scripts, server shortcuts.
  - `hostagent`: host-agent files, Manager app, host-agent shortcut; optional autostart is
    configured by the Manager UI/pairing as today (no MSI service).
- Upgrade/legacy scope:
  - In-place upgrade from the current Beta install in `C:\Program Files\NetPlus` uses the same
    AppId/dir and preserves `C:\ProgramData\NetPlus` (DB, keys, env, recordings).
  - The installer also detects and replaces old separate `NetPlus-Server-Setup` installs in the
    standard install directory (same data preservation; remove old uninstall/Start Menu
    entries), and detects old `NetPlus-Host-Agent-x64.msi` / WinSW `NetPlusHostAgent` service
    installs: stops/removes the Session-0 service and old per-machine agent payload, preserves
    per-user agent config under `%LOCALAPPDATA%\NetPlus\agent`, and removes stale shortcuts so
    one Manager-based installation remains. Legacy service removal is recorded in install logs
    and covered by the uninstall/upgrade checklist; clean-VM legacy upgrade still must be tested
    on a disposable VM.
- Since Inno Setup scripts are compiled with the payload, `build-installers.ps1` builds API, web,
  host-agent, Manager and stages once; emits only `NetPlus-Setup-x64.exe` + `SHA256SUMS` +
  `installer-manifest.json` (not 3 binaries). Existing Beta/Server/MSI files are removed from
  `installer/windows` in the repo (or only kept in historical docs references), and
  `NetPlus-Beta.iss`, `NetPlus-Server.iss`, `NetPlus-HostAgent.wxs` are replaced by
  `NetPlus-Setup.iss`.
- Uninstall: stop agent via Manager `--stop` or old launcher, stop/remove services via
  `uninstall-server.ps1`, remove Scheduled Task/HKCU Run/Startup shortcut, remove shortcuts;
  preserve `C:\ProgramData\NetPlus` data unless explicitly reset.

## Verification plan

- Unit: EBML duration patch (fixture from real Chrome MediaRecorder + boundary/error cases),
  session credential store (no storage access, clear on logout/401/user change, key/expiry)
  maybe browser-less pure module test; desktopUserId schema validation; manager helper input
  allowlists if testable in Node/PowerShell parser tests.
- Integration: desktop launch assigned user (requester without own account can launch assigned
  desktop; RAIL still requires own account; host/SID conflicts; audit/session sid;
  credentialHint `isOwnAccount`); recording finalize endpoint (CSRF/session/policy checks, sealed
  file duration finite bytes + Range 206, idempotent/oversize); admin app CRUD desktopUserId
  org/user validation.
- Playwright (mocked API + built frontend): MFA QR renders for setup URI; recording capture
  canvas clears between frames (canvas pixel test) and stop calls finalize with duration; login
  then launch auto-connects without showing credential form and falls back after reload; shared
  desktop prompts first time then auto-connects on second launch; application editor desktop
  assigned-user field; Electron Manager renderer navigation/state (Playwright Electron or
  browser test of built renderer) + helper unit checks.
- Build/live: typecheck, targeted integration tests on disposable PG cluster, API/web/host-agent/
  Manager builds, single installer build (PowerShell parser + Inno compile check), hot-patch live
  host (API/web/agent/Manager), scheduled task updated to Manager path and agent online, live
  picker/health, mocked Playwright against rebuilt server. Full `pnpm test`/E2E, clean-VM install/
  upgrade/rollback, signing, RDS/CAL and real moved-window RAIL visuals remain separately tracked.

## Known limits to disclose

- Auto-login cannot survive a full page reload/new tab because passwords are kept only in JS
  memory; passkey/OIDC logins do not provide a password, so the credential form still appears.
- Shared desktops ask for the target Windows account password the first time per tab session;
  they cannot log in automatically without storing credentials. A shared desktop uses the
  assigned account's single Windows session; a second launch is refused while active.
- The Electron Manager's UAC-elevated actions require the user to approve the UAC prompt; service
  status is readable without elevation.
- Single installer remains unsigned until a code-signing certificate exists; clean-VM
  acceptance/reboot/upgrade/rollback still must be tested on a disposable VM.
