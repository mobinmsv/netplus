# RDP-first foundation: automatic Windows accounts and app-driven launches

Status (2026-12-21): **implemented and verified on the single Windows 11 lab host; multi-user/RDS,
OS isolation and production signing remain open.** This document describes the product flow that
replaced manual RDP targets and the legacy agent/WGC normal-session path.

## Product flow

- Portal tiles navigate to `/app/:applicationId`. There is no manual RDP target page or target CRUD.
- `POST /api/v1/portal/applications/:id/launch` is the single launch surface:
  - `kind = "desktop"` creates a full RDP desktop launch.
  - `kind = "application"` creates a RemoteApp/RAIL launch using the application's
    `executable_path`, `arguments` and `working_directory`.
  - Assignment, explicit deny, schedule, working hours, maintenance mode, instance limits, a
    per-user RDP connection cap, one-time ticket binding and audit are enforced server-side.
  - The response contains `launchId`, `ticket`, `expiresAt`, `wsPath`, `destination` (pinned by the
    server), `mode`, `credentialHint`, `remoteApp` (RAIL only), `wallpaperUrl` (RAIL only),
    `application`, the capability truth snapshot, plus (2026-12-23) `sessionId`, side-channel
    `wsToken`, effective `policy` (`audio`, `microphone`, `webcam`, `printing`, `fileTransfer`,
    `clipboard`) and `recording`. Passwords never enter this flow.
- The browser connects to `/ws/rdp/cleanpath?launch=<launchId>&ticket=<ticket>`. The relay verifies
  the cookie session, Origin, ticket binding, launch ownership and DB JTI, atomically consumes the
  launch (single use/expiry), dials only the stored `host:port` and requires the pinned leaf
  certificate SHA-256 reported by the host agent. Active relays are closed by session termination,
  assignment revocation, password reset/suspension and logout.
- `/rdp/:targetId`, `/session/:id`, `/sessions` and `/handoff` are retired from the SPA and redirect
  to the portal. The legacy manual target API (`/api/v1/admin/rdp/targets`, `/api/v1/rdp/targets`)
  and the legacy guacd `/ws/rdp` product route are not registered. `RDP_GATEWAY_ENABLED` is an
  emergency kill-switch (default enabled); `RDP_ALLOWED_TARGETS` is no longer required.

## Host agent reports and RemoteApp synchronization

- The host agent reports its local RDP listener port (from `Terminal Server\WinStations\RDP-Tcp`,
  default 3389) and the SHA-256 of the leaf certificate obtained through a local X.224+TLS probe.
  It also reports whether the process is elevated (`managementElevated`).
- The API derives the reachable RDP address from the authenticated agent WebSocket peer address and
  stores the report in `host_rdp_state`. A changed certificate is re-pinned and audited
  (`host.rdp_certificate_changed`).
- When the elevated agent connects and whenever applications change, the API sends the published
  RemoteApp list (`kind = "application"`, enabled, not deleted, host-scoped or global). The agent
  maintains deterministic `NetPlus_<applicationId>` entries under
  `HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Terminal Server\TSAppAllowList\Applications`
  (`Name`, `Path`, `IconPath`, `IconIndex`, `CommandLineSetting=0`, `ShowInTSWA=1`) and removes stale
  `NetPlus_*` entries only; administrator-created entries are untouched. Non-elevated agents return
  `BLOCKED_PRIVILEGE` and fail closed.
- A RAIL launch fails closed with `REMOTEAPP_NOT_READY` unless the host is RDP-ready, the agent is
  elevated and the app's exact executable path is in the host's synced paths. Desktop launches need
  an RDP-ready host and a synchronized user account.

## Automatic per-host Windows accounts

New tables/columns (`apps/api/migrations/028_rdp_foundation.sql`): `user_windows_accounts`,
`users.windows_password_version`, `sessions.transport` (`agent` | `rdp`), `host_rdp_state` and
`rdp_launches` (server launch records with JTI, mode, destination, pinned certificate, RemoteApp
program and linked account).

- **User creation:** the portal username is validated as a Windows local username (3–20 characters
  via the shared rules; email remains the portal identifier). The initial portal password (given or
  generated) is passed once in memory to every online RDP-ready, management-elevated host agent
  (`host.accounts.request` `create` with `rdp: true`). The password is never stored, logged,
  audited or returned. If any eligible host fails, accounts created in this request are deleted and
  the portal user is removed; if no eligible host exists creation fails with
  `WINDOWS_HOST_UNAVAILABLE`.
- **Login reconciliation:** after a successful password login (including the trusted-device
  challenge path while the password is still in memory), the server best-effort creates missing
  accounts on eligible online hosts and pushes pending password versions. Offline hosts are
  skipped. This is how hosts that join later are provisioned without storing secrets. A pre-existing
  local account with the same name is never silently taken over; the agent returns `ACCOUNT_EXISTS`
  and the admin sees the failure (only a matching legacy `windows_identities` SID/username row may
  be adopted by resetting its password).
- **Explicit link/adopt of existing local accounts (2026-12-23):** admins with `users.write` can
  attach a pre-existing unprotected local Windows account to a portal user even when the usernames
  differ. In Admin → Users, the «حساب ویندوزی» column has a manage dialog backed by
  `POST /api/v1/admin/users/:id/windows-accounts` `{ hostId, sid }` and
  `DELETE /api/v1/admin/users/:id/windows-accounts/:hostId`. Link re-reads the live agent account
  list, allows only local unprotected accounts within the admin's host scope (org hosts or the
  user's own personal computer), rejects protected/unknown/domain/already-claimed accounts, enables
  the account for active users, adds it to Remote Desktop Users when missing, and stores the link
  with `synced_password_version = 0` so launches stay closed until the next password-bearing login
  or admin password reset pushes the portal password with `set-password`. Unlink removes only the
  NetPlus mapping and audits it; the local Windows account and any active RDP session are left
  untouched (manage the local account on the Windows accounts page). `GET
  /api/v1/admin/hosts/:id/windows-accounts` annotates each account with its linked portal user
  (`linkedUser`), so the dialog shows accounts linked to other users as disabled with the owner's
  name instead of presenting them as free. Creating a portal user whose
  local username already exists still fails with `WINDOWS_ACCOUNT_EXISTS` unless the admin ticks
  «اتصال به حساب ویندوزی موجود» (`linkExistingWindowsAccount: true`), which adopts that matching
  local account during creation and sets its password to the new portal password. Multi-host
  creation rollback deletes only accounts created in that request; an adopted account whose
  password was already pushed is not deleted and cannot have its old password restored.
- **Password change/admin reset:** `users.windows_password_version` increments and the new password
  is pushed to every online linked account (`set-password`); offline/failed hosts retain an older
  version and are retried on the next password-bearing login. Reset-password responses include a
  `windowsSync` summary (`synced`, failed host ids/codes) without secrets.
- **Suspend/reactivate/delete:** suspension and the soft-delete endpoint set `disabled_desired=true`
  and call `set-enabled false` on linked accounts; reactivation re-enables them. Accounts are
  disabled, not deleted, so Windows profiles are not destroyed silently. Host reconnect reconciles
  the desired enabled state.
- **Launch guard:** a host is eligible only when the agent is online, its RDP report is fresh and
  valid, the pinned certificate/address exist, and the user has an enabled linked account whose
  `synced_password_version` equals `users.windows_password_version` (and for RAIL, the RemoteApp
  path is synced). Pinned application hosts must satisfy all guards or fail closed.

## RAIL wallpaper and transparent compositor

- The pinned IronRDP WASM (`apps/web/src/vendor/ironrdp-master/pkg`) was rebuilt from commit
  `afe191d7de457ec9766de6ac4097ee431f61ee73` with:
  - RAIL desktop background pixels initialized/filled with alpha `0x00` instead of `0xFF`;
  - RAIL window/outline pixels forced opaque while desktop mode still forces opaque frames in
    `canvas.rs`;
  - RAIL canvas draws preserve alpha (`draw_preserving_alpha`), desktop draws stay opaque.
- In RAIL mode the page places the authorized wallpaper image (`GET /api/v1/rdp/launches/:id/wallpaper`,
  cookie-session + launch ownership + auth-session bound, RAIL-only) behind the transparent canvas
  (`object-fit: cover`). The endpoint asks the elevated host agent to read the linked user's
  `TranscodedWallpaper` (via `ProfileList`) or falls back to the host's default Windows wallpaper
  (`%SystemRoot%\Web\Wallpaper\Windows\img0.jpg`), caps the image at 8 MiB, accepts only
  JPEG/PNG/WebP, caches per host/SID for 5 minutes, and returns private cache headers + ETag/304.
  Lab run: 1,602,752-byte default fallback before the profile existed, then the linked user's
  178,175-byte `TranscodedWallpaper` after logon, with conditional `304` verified.
  If unavailable the image hides and the stage stays black; no fake desktop/icons/taskbar are drawn.
- Desktop RDP mode does not request or display the wallpaper layer.

- Per-host application availability (2026-12-21): the host agent now registers only RemoteApp
  allow-list entries whose executable is actually installed on that host and reports only
  those paths, so a published app installed only on one host never routes to another host
  lacking it (fails closed with `REMOTEAPP_NOT_READY` if no ready host has it). The launch
  response includes `hostName`; the RDP credential screen shows the server-resolved
  `DOMAIN\username` and host as read-only and collects only the Windows password (username and
  domain inputs removed).

## Verification summary (2026-12-21 lab run)

- Automated: `tests/unit/windows-provisioning.test.ts` (1), `tests/unit/host-management.test.ts` (4),
  `tests/unit/host-rdp.test.ts` (4), `tests/unit/rdp-foundation-contracts.test.ts` (3),
  `tests/integration/windows-provisioning.test.ts` (6), `tests/integration/rdp-launch.test.ts` (4),
  `tests/transport/rdp-cleanpath-auth.test.ts` (5), `tests/transport/rdp-route.test.ts` (4);
  mocked Playwright `rdp-ironrdp-page.spec.ts` + `portal-multi-session.spec.ts` (8 passed; full
  default mocked run 9 passed + 36 skipped with retired/gated specs explicitly skipped).
- Full suite: two runs on a disposable PostgreSQL hit host loopback timeouts; see
  `docs/evidence/rdp-ironrdp-remoteapp/2026-12-21-acceptance.md` for exact counts (run 1: 984
  passed + 3 skipped, 2 fixed harness failures; run 2: 981 passed + 3 skipped, 5 unrelated
  loopback-timeout failures that passed in run 1). No all-green single full-suite run is claimed.
- Real Windows 11 host (elevated agent): automatic RDP report (`127.0.0.1:3389`, pinned leaf
  SHA-256 `26bb81b45a45ae0efb89b293888a18e05091a09b697fa7d6d4d453e6274b1d4`, `managementElevated:
  true`), automatic `NetPlus_<appId>` RemoteApp registry entries for Character Map and Notepad,
  automatic `labuser` local account in `Remote Desktop Users`, real `LogonUser` verification for
  initial/change/reset passwords, suspended→logon disabled→reactivated→logon enabled, browser RAIL
  Notepad with host wallpaper visible outside the window, and desktop mode launch.
  Evidence and screenshots: `docs/evidence/rdp-ironrdp-remoteapp/` (2026-12-21 files).

## Known limits (not claimed complete)

- Single interactive Windows 11 host with RDP Wrapper AppServer; no RDS Session Host, CALs,
  multi-user isolation, per-user OS boundary, or real multi-user concurrency.
- RAIL wallpaper/transparent canvas does not add drag/resize, clipboard/file/audio/printing/drive
  channels, or multi-display RAIL; protected/DRM surfaces may fail.
- Accounts are disabled not deleted; no profile cleanup UI. Password sync on offline hosts happens
  only at the next password-bearing login; launch fails closed until then.
- RemoteApp sync requires an elevated agent. Non-elevated or missing agents show not-ready state.
- Legacy multi-user broker, session handoff/shadowing and agent/WGC session modules remain dormant
  in the repository; they are not reachable from portal navigation. Legacy E2E specs for those
  retired routes are skipped with explicit retired-flow reasons; active mocked E2E covers the RDP
  application route and portal (`8 passed`; default mocked run `9 passed, 36 skipped`).
- `RDP_GATEWAY_CAPABILITY_TRUTH.productAvailable` remains `false`.

## Personal hosts, auto discovery and UX simplification (2026-12-21)

Superseding follow-up in `docs/PERSONAL_HOSTS_AND_UX_REDESIGN.md` (evidence
`docs/evidence/ux-redesign-2026-12-21.md`, research `docs/UX_RESEARCH_2026-12-21.md`):

- Any active portal account can now approve a one-click pairing as its own personal host
  (`/pair/:id`); admins can still approve organization hosts (inline on `/admin/hosts` or on the
  same page). `/admin/host-pairings` redirects to host management and `POST .../pair/start`
  returns `/pair/<id>` instead of `/admin/host-pairings/<id>`.
- Host inventory is scanned automatically when the authenticated agent connects (`host_connected`
  audit); manual scan remains recovery-only. Auto-discovery still requires an online agent;
  online + elevated + RDP-reported state is still required before accounts/RemoteApp are ready.
- Personal-host ownership scopes provisioning and launch: only the owner's Windows account is
  created on a personal host (login sync + personal-only reauth sync); launches prefer the owner's
  ready personal host and never run other users on it. Personal hosts are not shared between users.
- Web onboarding no longer emits tokens or PowerShell scripts; installer sources switch Start
  Menu/uninstall to a compiled native launcher, but **the checked-in installer binaries are not
  rebuilt** yet (`clean-VM`, signing, packaged elevated service still blocked).
- Verified: web build, `pnpm -r typecheck`, 28 targeted unit/integration tests (incl. 3 personal
  host integration tests), 5 new mocked Playwright tests, 8 existing mocked E2E tests, real-server
  axe sweep over 17 admin/portal routes (0 serious/critical WCAG 2.2 A/AA violations). No full
  all-green single test-suite run is claimed.

## Recording, media/chat/call, shared files and autostart (2026-12-23)

This follow-up extends the RAIL foundation; canonical detail and verification are in
`docs/evidence/rdp-features-2026-12-23.md`. It partially supersedes the earlier "Known limits"
line saying RAIL adds no file/audio/printing/drive channels: those slices now exist in code and are
covered at unit/integration/mock level, but live in-session behavior was not exercised on the
single-session lab host.

- **Recording:** browser `MediaRecorder` captures the IronRDP canvas into numbered WebM chunks
  uploaded under the launch/session with CSRF and `sessionRecording` policy; chunks stream back
  with HTTP Range and play in the admin `<video>` dialog. Legacy JPEG-frame recordings are converted
  to WebM in the browser for playback.
- **Media/printing/mic/chat/call:** policy-gated RDP audio output (Web Audio PCM), printer
  redirection with `printJobStreamCallbacks` producing a downloadable received-document blob,
  microphone PCM over `/ws/session/:id` rendered as a host-speaker fallback, bidirectional
  `chat.message` records in `session_events` with portal/admin APIs, and cookie-authenticated
  `/ws/call` SDP/ICE relay for direct WebRTC support calls (no TURN configured, media peer-to-peer).
- **Shared files:** dedicated portal `/files` and admin `/admin/shared-files` pages; host folder
  picker (`host.folders.request/result`, `GET /api/v1/admin/hosts/:id/folders`, agent
  `listHostDirectories`) feeds per-user host-folder grants without typing paths; the RDP launch
  announces a read-only virtual drive "NetPlus Shared" exposing the signed-in user's shared folders
  and host grants through existing portal APIs (no arbitrary host paths).
- **RAIL transparency:** vendored IronRDP WASM rebuilt with a transparent RAIL background and
  alpha-preserving canvas draw (`rail/desktop.rs`, `canvas.rs`, `session.rs`). Initialization is
  smoke-tested; moved-window visual acceptance on a real RAIL session is still pending.
- **Autostart:** the launcher registers `NetPlusHostAgent` as an `ONLOGON` Scheduled Task with
  `Highest` run level for the interactive user and removes legacy HKCU Run/Startup shortcut. Live
  on the lab host, the agent was restarted through the task and reconnected.
- **Branding:** settings logo/footer logo and application icon use file-upload controls (PNG/JPEG/
  WebP up to 1 MB, inert raster data URLs); not yet verified via a live settings save.
