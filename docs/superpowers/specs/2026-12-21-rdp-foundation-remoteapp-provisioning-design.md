# RDP-first product foundation, automatic Windows users, and RAIL desktop wallpaper

Date: 2026-12-21
Status: proposed for approval

## Intent

Make the IronRDP/RDCleanPath implementation the single session foundation of NetPlus.
Published applications launch as isolated RemoteApp/RAIL windows, published desktops launch as full
RDP desktops, and the old agent/WGC "normal session" path is no longer part of the product flow.

Administrators should only manage users, hosts, applications, assignments and policies. They should
not type RDP targets, host/port/fingerprints, per-user Windows usernames or RemoteApp registry
entries. Every newly created portal user gets a matching Windows local account, and RAIL gets a
real desktop wallpaper behind the application window instead of a black background.

## Goals

1. Portal launch goes directly from an application to RDP:
   - `kind: "desktop"` launches a full RDP desktop.
   - `kind: "application"` launches that application through RemoteApp/RAIL using its existing
     `executable_path`, `arguments` and `working_directory`.
   - No portal/admin path launches the old agent/WGC session as a normal flow or fallback.
2. No manual RDP target administration:
   - Remove the manual RDP target CRUD page/API from the product navigation and active routes.
   - Do not require `RDP_ALLOWED_TARGETS` IDs or manual `TSAppAllowList` edits for published apps.
   - An authenticated host agent reports its RDP listener port and certificate fingerprint; the API
     derives the reachable RDP address from the authenticated agent connection. The host remains the
     only source of the RDP endpoint, and the server still authorizes every launch.
3. Automatic Windows account lifecycle (chosen password rule: option A):
   - Creating a portal user creates a Windows local account with the same username and the same
     initial password (admin-supplied or generated temporary password). The password goes only
     once to the elevated host agent in memory; it is never stored, logged, audited or returned by
     the agent.
   - Portal password change and admin password reset synchronize the Windows account password.
   - Suspending/deactivating a portal user disables the linked Windows accounts; reactivating enables
     them. Accounts are disabled, not deleted, to avoid destroying Windows profiles silently.
4. RAIL wallpaper:
   - In RAIL mode only, the stage behind the canvas shows the wallpaper of the linked Windows user's
     desktop on that host (falling back to the host's default Windows wallpaper before a profile is
     materialized).
   - The app windows still come only from RAIL; no fake desktop, taskbar, icons or explorer shell.
   - Desktop RDP mode remains a full desktop and does not use this wallpaper layer.
5. Complete product behavior: assignment/schedule/maintenance checks, instance limits, one-time
   signed tickets, audit, active-session termination and revocation apply to RDP sessions as well.

## Non-goals / anti-goals

- Multi-user RDS Session Host, RDS CALs, AD/Entra SSO, or multi-host Windows isolation are not
  added here. The lab Windows 11 + RDP Wrapper host remains a single-user lab host; RDS-ready hosts
  can use the same interface later.
- No fake RDP targets, fake Windows accounts, browser-supplied executable paths/program arguments,
  arbitrary host paths, arbitrary registry writes, or browser-supplied RDP addresses.
- No Windows profile deletion, no silent takeover of an unrelated pre-existing local Windows
  account, and no storage of plaintext Windows passwords (including in logs, queue rows or audit).
- Drag/resize of RAIL windows on the canvas, clipboard/file/audio/printing/drive channels and
  performance guarantees are not expanded by this change; existing verified RAIL window commands
  stay as they are.
- The legacy agent/WGC backend modules remain dormant in the repository for now (not reachable
  from portal/admin product flows, no fallback). Removing all dead legacy code is a later cleanup,
  not this feature.

## Constraints found in the current tree

- The portal currently launches every application through `/api/v1/portal/applications/:id/launch`
  into the old `/session/:id` browser page; `/rdp/:targetId` and the admin RDP target CRUD are a
  separate manual slice.
- Windows accounts are created/linked manually through `/admin/windows-accounts` and
  `/admin/users/:id/windows-identity`; `windows_identities` has no host dimension and is also used
  by the old Windows sign-in flow.
- The host agent already has elevated-gated Windows NetAPI account actions
  (`host.accounts.request`), but no password-reset action, no RemoteApp allow-list sync, no RDP
  certificate/port report and no wallpaper read.
- IronRDP master RAIL composition fills non-window pixels with opaque black
  (`BACKGROUND = [0,0,0,0xFF]` in `rail/desktop.rs`), so CSS alone cannot show a wallpaper behind
  the canvas without altering window colors.
- The current API process and host agent are not elevated; lab acceptance needs an elevated
  host-agent/management process for account and registry operations.

## Approaches considered

### Target/launch model

- **A (selected): applications are the RDP source of truth.** A portal launch is keyed by
  `applicationId`; the server selects an eligible host, loads the host's agent-reported RDP
  endpoint/certificate and the user's linked Windows account, creates a server-side launch/session
  record, and mints a one-time ticket bound to that record. No persisted manual target CRUD.
  - Trade-off: larger change to the launch/relay/session services and several tests, but no stale
    duplicate configuration.
- **B (rejected): auto-synchronized `rdp_targets` rows.** Faster reuse of the current relay, but
  duplicates application/host/account state and can drift when apps, hosts or accounts change.

### RAIL wallpaper

- **A (selected): transparent RAIL canvas + real wallpaper image from the host.** Patch the pinned
  IronRDP RAIL compositor so pixels with no window have alpha 0, rebuild the vendored WASM, and
  place the authorized host wallpaper behind the transparent canvas.
  - Trade-off: requires a Rust/WASM rebuild (~15–20 min) and a new host-agent wallpaper read, but
    app pixels stay correct and the wallpaper is genuinely from that desktop.
- **B (rejected): blend the existing black canvas over a wallpaper with CSS mix-blend-mode.**
  No rebuild, but app colors are washed out/tinted; it is not a correct compositor.

### Windows password rule

- **A (selected by user):** same username/password as the portal user, synchronized on creation,
  login when pending, password change and admin reset; never stored after use.
- B (rejected): a separate generated Windows password; independent lifecycle, worse UX.
- C (rejected): administrator manually links pre-existing Windows accounts.

## Design

### 1. Product flow and routes

- Portal application cards and desktop tile navigate to `/app/:applicationId` (protected route);
  `/session/:id`, `/handoff`, `/sessions` and `/rdp/:targetId` are removed from SPA navigation and
  redirect to the portal. The old agent launch/session endpoints are no longer called by product
  UI; legacy routes are retired or fail closed with a clear "این مسیر بازنشسته شده است" response.
- `RdpSessionPage` becomes application-driven:
  1. On load it calls `POST /api/v1/portal/applications/:id/launch` (CSRF + existing
     recent-password/rate-limit checks). The response contains the IronRDP launch payload:
     `protocol: "ironrdp"`, `wsPath`, `launchId`, `ticket`, `expiresAt`, `destination`, `mode`
     (`desktop` or `remoteapp`), `remoteApp` (for applications), `credentialHint` (linked Windows
     username/domain), `wallpaperUrl` (RAIL only), `application` summary and capabilities.
  2. The credentials form prefills the linked Windows username/domain; the user enters the Windows
     password (same password as portal by policy, typed only into browser memory for IronRDP).
  3. On connect IronRDP uses the authenticated RDCleanPath WS; the page shows the RAIL toolbar for
     remoteapp mode and a wallpaper-backed stage.
- Portal homepage active sessions use the RDP session rows: reconnect navigates to `/app/:appId`
  for the linked application/session; end calls the RDP session termination path. Session
  handoff/observer/multi-user legacy controls are removed from portal navigation.
- Admin navigation removes the manual "اهداف RDP" page and its CRUD. Admins manage Hosts,
  Applications (with assignments/schedules/policies), Users and other existing admin surfaces.
  Host detail shows automatic RDP readiness (address/port/fingerprint sync, RemoteApp allow-list
  sync, agent elevation) read-only.

### 2. RDP host reports and eligibility

- Extend the authenticated host-agent protocol with RDP readiness reporting. On connect and on
  request, the agent:
  - reads the RDP listener port from the Terminal Server `RDP-Tcp` configuration (default 3389);
  - probes the local RDP listener (`X.224` connection request/confirm then TLS), captures the leaf
    certificate and reports its SHA-256;
  - reports whether its process can perform elevated management (account creation/password
    changes, RemoteApp registry sync) and the result of RemoteApp allow-list sync.
- Store the report on the host (dedicated `host_rdp_state` table or equivalent): port, certificate
  SHA-256, RemoteApp sync status/error, management-elevated flag, reported timestamp. The RDP host
  address is derived from the authenticated agent WebSocket peer address (normalized IPv4/IPv6;
  lab is `127.0.0.1`); the browser never supplies or overrides it.
- A host is **RDP-ready** when its agent is online, the report is fresh, the listener/certificate
  probe succeeded, and pinned TLS verification uses the reported SHA-256. No TOFU mode is needed
  for auto-managed hosts; if the agent reports a changed certificate, the API updates the pin,
  audits `host.rdp_certificate_changed`, and subsequent launches use the new pin.
- Online host without RDP-ready report/agent elevation is shown with a clear admin status and is
  not selected for new RDP launches/provisioning.

### 3. Automatic RemoteApp publication (host allow-list sync)

- When an application is created, updated, deleted, or a host connects, the API computes the list
  of published programs for that host's organization (applications with `kind: "application"` and
  `host_id` null or equal to the host, not deleted/disabled) and asks the host agent to sync it.
- The elevated agent maintains only NetPlus-owned entries under
  `HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Terminal Server\TSAppAllowList\Applications`
  using deterministic keys (for example `NetPlus_<applicationId>`), writing `Name`, `Path`
  (validated absolute Windows executable path), `CommandLineSetting=0`, `IconPath`/`IconIndex` and
  `ShowInTSWA=1`. It removes stale NetPlus-owned entries only; administrator-created entries are
  untouched. No arbitrary registry path or value name is accepted from the request.
- Result is stored on the host state. A RAIL launch requires successful sync including the app's
  exact executable path; otherwise launch fails closed with a clear "مجوز RemoteApp میزبان آماده
  نیست" error and admin guidance (agent must run elevated).
- On the lab host, this replaces the manual entries added for acceptance. For hosts that use an
  RDS RemoteApp collection, the same host state can report externally managed readiness; a later
  RDS deployment can plug into the same interface.

### 4. Automatic Windows accounts

**Data model**

- New `user_windows_accounts` table (per user, per host):
  `id`, `org_id`, `user_id`, `host_id`, `windows_username`, `sid`, `domain` (nullable),
  `disabled_desired` (boolean), `synced_password_version` (integer), `created_at`, `updated_at`,
  `last_synced_at`, `last_error` (non-secret code/message).
  Unique `(user_id, host_id)` and `(org_id, host_id, sid)`; index by host/user.
- `users.windows_password_version` integer NOT NULL DEFAULT 1, incremented on password change and
  admin reset. Existing `windows_identities` / old Windows-login flow remain dormant for the legacy
  path; the new table is authoritative for RDP account provisioning.
- No password column or hash is stored anywhere in this model.

**Username/password policy**

- New portal users must use a Windows-valid local username (reuse `isValidWindowsUsername`, length
  3–20 for new users) as their portal `username`; this is the Windows local username. Existing
  users whose username is not Windows-valid cannot be auto-provisioned until renamed; the Users UI
  shows the reason. Email remains the portal login identifier.
- Initial password: the password supplied for the portal user, or the generated temporary password
  if omitted. The same secret is sent once to the host agent's account-create action with
  `rdp: true`, adding the account to Remote Desktop Users; it is not written to logs/audit/DB.
- Existing linked Windows identities: if a user already has a legacy `windows_identities` row with
  the same username/SID, the first login may adopt that SID by resetting it to the portal password
  when sync runs. An unlinked pre-existing local account with the same username is never silently
  taken over; the agent returns `ACCOUNT_EXISTS` and provisioning fails with an admin-actionable
  error.

**Provisioning and synchronization**

- **User creation (`POST /api/v1/admin/users`)**: before committing the portal user, or as a
  compensated transaction, determine eligible online RDP hosts for the org. Provision the Windows
  account on every eligible host using the initial password. Require at least one eligible host;
  if any eligible online host fails, delete accounts created during this request and fail the user
  creation with a clear error (host offline, agent not elevated, account collision, password
  rejected, etc.). Offline hosts are skipped and are handled lazily on login; record
  `windows_password_version=1` and account rows with `synced_password_version=1` on success.
- **Login (`POST /api/v1/auth/login`, including trusted-device path)**: after verifying the
  password, while it is still in memory, best-effort reconcile missing/outdated accounts on online
  eligible hosts (create missing accounts, reset passwords where
  `synced_password_version < users.windows_password_version`). Failures do not block portal login;
  they are recorded as `last_error`/audit and retried on the next password-bearing event. This is
  how offline hosts and accounts skipped during creation get provisioned without storing secrets.
- **Password change (`POST /api/v1/auth/change-password`) and admin reset
  (`POST /api/v1/admin/users/:id/reset-password`)**: increment `windows_password_version`, update
  portal hash as today, and push the new password to all online linked accounts
  (`host.accounts set-password`). Successful accounts update `synced_password_version`; failed/
  offline hosts retain an older version and are synced on next login. Do not block portal login
  solely because a host is offline; launch readiness prevents RDP on an unsynchronized account.
- **Suspend/reactivate/delete**: setting a user `suspended` (including the existing DELETE user
  endpoint, which softly suspends) sets `disabled_desired=true` and asks online host agents to
  disable the linked accounts. Reactivation sets `disabled_desired=false` and re-enables them.
  On host reconnect the agent reconciles desired enabled/disabled state from stored metadata. No
  automatic profile/account deletion; admins can clean local accounts separately.
- **Launch guard / host selection**: when launching an app, filter hosts to those that are online,
  RDP-ready, have a linked account for the user with `synced_password_version` equal to
  `users.windows_password_version` and `disabled_desired=false`, and (for applications) have
  RemoteApp sync ready for the program. Use the existing host load-balancing/affinity rules over
  that set; if the application pins a host, that host must satisfy all conditions or the launch
  fails closed with a precise error.

### 5. RDP launch records, relay and sessions

- Retire the manual target model:
  - Remove `/api/v1/admin/rdp/targets` CRUD, the admin page/nav entry, and the manual target
    launch route `/api/v1/rdp/targets/:id/launch`.
  - Remove `RDP_ALLOWED_TARGETS` as an operational requirement; gateway authorization is bound to
    server-created launch records and application access, not a pre-typed target allow-list.
    `RDP_GATEWAY_ENABLED` remains only as an emergency installation kill-switch (product default
    enabled).
  - Existing `rdp_targets` table and legacy guacd `/ws/rdp` route are no longer used by product
    flows; a later cleanup can drop the table. The new flow uses a `rdp_launches` table plus the
    existing `sessions` table.
- **Launch creation** (`POST /api/v1/portal/applications/:id/launch`):
  1. Keep `requirePasswordCurrent`, CSRF, maintenance mode, assignment/explicit-deny/group
     evaluation, working-hours/schedule enforcement and app enabled/host checks (reuse existing
     authorization helpers).
  2. Resolve the mode from `applications.kind`: `desktop` → full RDP desktop; otherwise →
     `remoteapp` with `remoteAppProgram = executable_path`, arguments and working directory from
     the application row. Reject missing/unpublished paths.
  3. Select a ready host and linked Windows account as in §4; enforce the app's instance limit
     (active `sessions` rows as today) and per-user global connection cap.
  4. Create a `sessions` row with `transport='rdp'` (new column; existing rows default `'agent'`)
     and status `launching`, plus a `rdp_launches` row: `id`, `org_id`, `user_id`,
     `auth_session_id`, `application_id`, `host_id`, `session_id`, `jti`, `mode`,
     `rdp_host`, `rdp_port`, `certificate_sha256`, `remote_app_program/arguments/working_directory`,
     `windows_username/domain`, `wallpaper_key` (for remoteapp), `expires_at`, `consumed_at`.
  5. Mint the existing Ed25519 short-lived one-time ticket bound to launch id/JTI, auth session,
     user, application, host and gateway; return the launch payload described in §1. The password
     is never part of this flow.
- **Relay** (`/ws/rdp/cleanpath?launch=<id>&ticket=...`):
  - Same Origin/cookie auth-session checks and revocation handling as today; verify the signed
    ticket and atomically consume the launch JTI (single use, expiry).
  - Load the launch row; validate destination equals stored `rdp_host:rdp_port`; dial only that
    target; verify the pinned `certificate_sha256`; run X.224/TLS relay exactly as today and close
    cleanly with audit. Browser-supplied destination/program/ticket tampering fails closed.
  - On established: update session `running`, `connected_at`, session event, audit
    `rdp.session_opened`; register the relay socket for session/auth revocation. On close:
    update session `ended`/`end_reason`, audit `rdp.session_closed`/`rdp.tunnel_error`, release
    caps.
  - Admin/portal session termination and session sweeper close active RDP relay sockets as well as
    agent sessions; logout closes them via auth-session socket registry. The existing admin live
    sessions page shows `transport=rdp` rows and can terminate them; the existing session event
    audit table records RDP lifecycle events.
- **Wallpaper** (RAIL only):
  - Launch response includes `wallpaperUrl` pointing to an authorized API endpoint carrying the
    launch id (no host path exposure). The endpoint requires the authenticated user's cookie
    session and verifies the launch belongs to that user/session and is a RAIL launch; it asks the
    host agent (`host.wallpaper.get`) for the linked Windows account's wallpaper:
    1. resolve the SID profile path (`ProfileList`), read
       `<profile>\AppData\Roaming\Microsoft\Windows\Themes\TranscodedWallpaper` if present;
    2. otherwise read the host's default Windows wallpaper file (e.g.
       `%SystemRoot%\Web\Wallpaper\Windows\img0.jpg` as reported/present on the host);
    3. never accept a path from the browser; cap bytes (e.g. 8 MiB), allow only known image types,
       return image bytes + ETag/hash.
  - API proxies/caches the image per host/SID/hash with private cache headers; if unavailable,
    browser falls back to a neutral dark gradient (never a fake desktop/icons).
  - Host agent patch: rebuild the pinned IronRDP WASM with `BACKGROUND` alpha 0 in RAIL desktop
    composition (and ensure the canvas preserves alpha / `putImageData` output), so non-window
    pixels are transparent. Desktop mode composition remains opaque. The browser places the
    wallpaper image behind the transparent RAIL canvas (`background-size: cover; background-position:
    center`), leaving real app windows, cursor and toolbar unchanged.

### 6. Host-agent capabilities and security

- Add explicit protocol actions/results (new request/result types or a discriminated
  `host.manage.request` family) with request ids, timeouts and size limits:
  - RDP endpoint/certificate report on hello/request (agent local probe).
  - `remoteapp.sync` (list of deterministic program entries; returns sync status/error).
  - Windows account create/reset-password/set-enabled/delete (reuse existing NetAPI module; add
    password-reset and no-secret logging guarantees; elevation precheck before every mutation).
  - Wallpaper read for a specific linked account SID/username.
- Every mutation checks elevation (`BLOCKED_PRIVILEGE` without touching system state), validates
  inputs (Windows username/password rules, SID format, absolute executable paths, image caps) and
  never returns or logs passwords. Only the agent talks to SAM/NetAPI and HKLM registry.
- Host-agent deployment: the management capability requires an elevated agent (Windows service or
  elevated process). Because the legacy capture/session pipeline is retired from product flow, a
  Session 0/System management agent is acceptable for RDP management. The UI/API reports host
  not-ready status honestly when the agent is non-elevated or missing; no silent fallback to old
  session capture.
- API launch/session endpoints and wallpaper remain deny-by-default and audit user, application,
  host, mode and result; never audit secrets. Capability truth (`rdpRendering`, `remoteApp`,
  automatic provisioning/health flags) and docs are updated honestly; full `productAvailable`
  stays false while RDS/CAL multi-user and the wider security gates remain open.

### 7. Admin/UI changes

- **Users page (`/admin/users`)**: create dialog explains and enforces Windows username rules and
  "same password as portal" behavior; after creation/listing show per-user Windows account status
  per host (provisioned/synced/disabled/pending error) and password-sync state; password reset
  action reports account-sync results/failures without secrets. Existing user detail shows linked
  Windows identity/account status. Remove/keep dormant the old manual "windows-identity" link form
  in active flow; manual host Windows Accounts page may remain as host diagnostics but is not
  required for user provisioning.
- **Portal**: tiles navigate to `/app/:id`; remove old session/reconnect/handoff/multi-user UI that
  points to `/session`; keep icons/favorites/categories/shared-files link as appropriate. Active
  RDP session rows can offer reconnect by reopening the application and terminate via RDP session
  action.
- **Hosts**: show auto-detected RDP readiness, agent elevation state and RemoteApp sync state
  (read-only), with clear remediation text (run agent elevated/RDP listener reachable).
- **Applications**: existing app editor remains the publishing surface; for `application` kind it
  must have a valid absolute executable path; for `desktop` kind no executable path is needed for
  RAIL. Admin RDP Targets page and multi-user legacy pages removed from nav.
- **RDP session page**: driven by `applicationId`, uses new launch payload; shows remoteapp
  wallpaper behind canvas; keeps localized errors/retry/disconnect and RAIL toolbar; no
  target-ID URLs or manual target links.

## What is left for the implementation plan

- Introduce migration(s) for `user_windows_accounts`, `users.windows_password_version`,
  `sessions.transport`, `rdp_launches`, host RDP state table/columns and any indexes.
- Implement host-agent protocol + Windows management (RDP report, RemoteApp sync, password-reset,
  wallpaper) with elevation checks and tests; run an elevated lab agent.
- Add shared schemas/types and API services for provisioning/sync, host eligibility, app-based RDP
  launch, launch-bound relay ticket validation, RDP session lifecycle/termination, wallpaper
  endpoint/cache; retire manual target CRUD/normal portal launch endpoints.
- Refactor portal/RDP/admin pages and routes; remove old normal-session navigation.
- Patch and rebuild the vendored IronRDP WASM for transparent RAIL background; update vendored
  assets/tests/build notes.
- Update unit/integration/Playwright tests and real Windows lab acceptance:
  create a portal user → Windows account auto-created (same password) → app/desktop launch uses
  auto host RDP endpoint/cert and auto RemoteApp allow-list → RAIL window with desktop wallpaper and
  working input/controls → password change/reset sync → suspend disables account → launch denial
  on unready hosts; capture evidence and update docs/truth tables.
- Clean up manual lab state carefully (the existing manual `rdp_targets`, registry entries and
  `RDP_ALLOWED_TARGETS` env must no longer be needed once automatic sync is verified).
