# Browser RDP with IronRDP (RDCleanPath): application-driven desktop, RemoteApp/RAIL and host wallpaper

Status (2026-12-21): **desktop, RemoteApp/RAIL with real host wallpaper, automatic Windows account
provisioning and automatic RemoteApp allow-list sync verified on one Windows 11 lab host;
multi-user/RDS/CAL acceptance, OS isolation and full TR-003 remain open.**

The browser drives real RDP through the IronRDP WebAssembly client and an authenticated
RDCleanPath WebSocket relay in the API. Portal tiles open `/app/:applicationId`; the server maps
`kind: "desktop"` to a full RDP desktop and `kind: "application"` to a RemoteApp/RAIL launch using
the application's configured executable, arguments and working directory. There is no manual RDP
target administration in the product. Automatic Windows local accounts, password sync and RAIL
wallpaper are described in `docs/RDP_FOUNDATION_AUTOMATIC_ACCOUNTS.md`.

## Components and provenance

- Browser client: `@devolutions/iron-remote-desktop@0.12.1` plus a vendored IronRDP WASM backend
  built from `Devolutions/IronRDP` commit `afe191d7de457ec9766de6ac4097ee431f61ee73`.
  `apps/web/src/vendor/ironrdp-master/pkg/` holds the rebuilt artifact (wasm SHA-256
  `34014c6008da9c789e0cfc01bf53740fcd687be5baa5010c288a0e6ea84951f3`):
  - RAIL desktop background is initialized/filled with alpha `0x00` (`rail/desktop.rs`
    `BACKGROUND`); window pixels copied from surfaces or the session image are forced opaque, and
    outlines stay opaque.
  - `canvas.rs` gained `draw_preserving_alpha`; RAIL composition uses it while desktop frames keep
    forcing opaque alpha. Offscreen/blank RAIL canvas pixels therefore stay transparent so the page
    can show the host wallpaper behind real app windows without affecting window colors.
  - Build environment: Rust 1.94.1 (`x86_64-pc-windows-gnu` host toolchain,
    `wasm32-unknown-unknown`), `wasm-pack 0.13.1 build --target web --no-opt -- --locked`, with
    `RUSTFLAGS='-Ctarget-feature=+simd128,+bulk-memory --cfg getrandom_backend="wasm_js"
    -Copt-level=s -Ccodegen-units=1 -Cllvm-args=-enable-dfa-jump-thread'`; generated JS patched to
    import the WASM URL through Vite.
- `apps/api/src/transport/rdp/rdcleanpath.ts` and `rdcleanpath-relay.ts`: strict RDCleanPath v1 DER
  codec and X.224/TLS relay. The relay validates `proxy_auth` against the launch ticket and
  `destination` against the stored launch, dials only the server-stored `host:port`, upgrades TLS
  and checks the leaf certificate against the pinned host-report SHA-256 (no TOFU in the product
  flow).
- `apps/api/src/ws/rdp-cleanpath.ts`: `/ws/rdp/cleanpath?launch=<id>&ticket=<ticket>`. Requires
  allowed Origin, cookie session, live auth session, launch ownership/auth-session match, signed
  ticket binding and DB JTI match, then atomically consumes the launch (`consumed_at`, expiry).
  It enforces global/per-user caps, idle/max duration, 30 s auth recheck, binary frames up to
  8 MiB, and registers the session id with the RDP session-socket registry so session termination,
  assignment revocation, password reset and suspension close live tunnels. Audit actions:
  `rdp.launch_denied`, `rdp.ticket_minted`, `rdp.session_opened`, `rdp.session_closed`,
  `rdp.tunnel_error`.
- `apps/api/src/services/rdp-launch.ts`: server-side launch creation. It reuses application launch
  authorization (assignment, explicit deny, schedule, working hours), enforces app instance limits
  and per-user RDP connection cap, selects an online RDP-ready host with a synchronized enabled
  linked Windows account (and for RAIL, a synced RemoteApp path), creates `sessions`
  (`transport='rdp'`) + `rdp_launches` records and mints a one-time ticket bound to the launch/JTI.
- `apps/api/src/services/rdp-wallpaper.ts`: authorized RAIL wallpaper proxy. It binds the request
  to the owning user + auth session + RAIL launch, asks the elevated host agent for the linked
  account's `TranscodedWallpaper` or default Windows wallpaper, caps images at 8 MiB, accepts only
  JPEG/PNG/WebP, caches per host/SID for 5 minutes and returns `private, max-age=300` + ETag/304.
  Desktop mode never requests it.
- `apps/api/src/services/host-rdp.ts`: parses authenticated host-agent RDP reports (local listener
  port + leaf certificate SHA-256), derives the reachable address from the agent WebSocket peer,
  stores `host_rdp_state`, audits certificate changes, evaluates readiness and synchronizes the
  app's RemoteApp allow-list on connect and on application changes.
- `apps/api/src/services/windows-provisioning.ts`: automatic per-host Windows local accounts,
  password-version sync, legacy SID adoption guard, suspend/reactivate enabled state and launch
  readiness. See `docs/RDP_FOUNDATION_AUTOMATIC_ACCOUNTS.md`.
- `apps/host-agent/src/rdp-info.ts`, `remoteapp-sync.ts`, `wallpaper.ts`, `windows-accounts.ts`
  (including `set-password`): elevated-only management actions with input validation and no secret
  logging. `remoteapp-sync` manages deterministic `NetPlus_<applicationId>` registry keys only.
- `apps/api/migrations/028_rdp_foundation.sql`: `host_rdp_state`, `user_windows_accounts`,
  `users.windows_password_version`, `sessions.transport`, `rdp_launches`.
- `apps/web/src/pages/RdpSessionPage.tsx` (`/app/:applicationId`): requests the launch, prefills the
  linked Windows username/domain, keeps the password only in browser memory until connect, mounts
  `<iron-remote-desktop>`, uses the launch-bound RDCleanPath URL, renders the RAIL toolbar
  (activate/restore, minimize, maximize, close, relaunch) and places the authorized wallpaper image
  behind the transparent RAIL canvas. Desktop mode has no wallpaper layer. The form and all errors
  are localized Persian-first.
- Retired from the product surface: `/api/v1/admin/rdp/targets`, `/api/v1/rdp/targets*`, the legacy
  guacd `/ws/rdp` route, manual "اهداف RDP" admin page, `/rdp/:targetId`, `/session/:id`,
  `/sessions` and `/handoff` (SPA redirects to the portal). The legacy agent/WGC and multi-user
  modules remain dormant in the repository and are not called by the product UI.
- CSP (`apps/api/src/lib/csp.ts`): `script-src 'self' 'wasm-unsafe-eval'` allows the WASM client;
  `connect-src` keeps the allow-list to self, `data:` and the configured public origin plus its
  `ws`/`wss` counterpart.

## Security boundary

- Deny by default: launch requires an enabled application with explicit user/group allow access and
  a matching schedule/working-hours policy; hiding UI is never enforcement. The browser cannot
  choose host, port, username, certificate, RemoteApp program/path or wallpaper path.
- The host endpoint and pinned leaf certificate come only from the authenticated host agent.
  The relay dials only the stored launch destination and verifies the pinned leaf certificate.
- Launch tickets are short-lived, one-time and bound to launch, JTI, session, user, application and
  gateway; replay, expiry, tampering, wrong Origin, missing cookie/auth session and unready host or
  account all fail closed and are audited.
- Windows passwords enter the portal API only from login/change/reset/create user requests, are
  passed once to the elevated host agent in memory, and are never stored, logged, audited or
  returned. `resolveMutableAccount`/NetAPI mutations reject non-local/protected accounts.
- RemoteApp registry writes accept only validated absolute Windows executable paths and deterministic
  `NetPlus_*` keys; stale `NetPlus_*` entries are removed, administrator entries are untouched.
- `RDP_ALLOW_LEGACY_SECURITY=false` and `RDP_ALLOW_TOFU_CERTIFICATES=false` remain the defaults.
  `RDP_GATEWAY_ENABLED` defaults to `true` and is only an emergency installation kill-switch.
  `RDP_ALLOWED_TARGETS` is no longer required or checked by the product flow.

## Product configuration

```env
RDP_GATEWAY_ENABLED=true            # emergency kill-switch only
RDP_GATEWAY_ID=netplus
RDP_GATEWAY_MAX_SESSIONS=4
RDP_GATEWAY_IDLE_SECONDS=900
RDP_GATEWAY_MAX_SECONDS=3600
RDP_ALLOW_TOFU_CERTIFICATES=false
RDP_ALLOW_LEGACY_SECURITY=false
```

Run the host agent elevated (`Administrator`) so it can report readiness, create/manage Windows
accounts and synchronize `TSAppAllowList\Applications`. A non-elevated agent is shown as not ready
in Admin → Hosts and fails provisioning/RAIL launches closed (`BLOCKED_PRIVILEGE` /
`REMOTEAPP_NOT_READY` / `WINDOWS_HOST_UNAVAILABLE`). On Windows Server a real RDS Session Host /
RemoteApp collection is still required for multi-user production; the Windows 11 lab host uses RDP
Wrapper AppServer mode.

## Acceptance evidence — 2026-12-21

Environment: Windows 11 host `MOBIN`, RDP listener `127.0.0.1:3389`, pinned leaf SHA-256
`26bb81b45a45ae0efb89b293888a18e05091a09b697fa7d6d4d453e6274b1d4`; API built from this tree with
`RDP_GATEWAY_ENABLED=true`, no `RDP_ALLOWED_TARGETS`, no manual RDP targets; elevated host agent
`WIN-LAB-RDP`; Chrome driven by lab Playwright scripts (not committed). All secrets below are
omitted.

| Check | Result |
| --- | --- |
| Host report | `port: 3389`, leaf SHA-256 above, `managementElevated: true`, `rdpReady: true`, `remoteAppSyncOk: true`; address derived as `127.0.0.1` |
| Automatic RemoteApp sync | `NetPlus_646e545c-5847-4146-a1ea-22a9224df4e5` (Character Map) and `NetPlus_fccba64e-ba8d-4199-a947-41d6d23d1e8d` (Notepad) created under `TSAppAllowList\Applications` with `Path`, `IconPath`, `IconIndex=0`, `CommandLineSetting=0`, `ShowInTSWA=1`; host state listed `C:\Windows\System32\charmap.exe` and `C:\Windows\System32\notepad.exe` |
| New portal user | `POST /api/v1/admin/users` created portal user `labuser` and local Windows account `labuser` (`S-1-5-21-1594837261-1229612363-3615011590-1015`, domain `MOBIN`, local, enabled, groups `Users` + `Remote Desktop Users`) through the elevated agent; password absent from API/agent logs |
| Launch API | RAIL launch returned `mode: "remoteapp"`, destination `127.0.0.1:3389`, server-selected `remoteApp.program C:\Windows\System32\charmap.exe`, `credentialHint {labuser, MOBIN}`, `wallpaperUrl`; desktop launch returned `mode: "desktop"`, no RemoteApp and no wallpaperUrl; DB rows used `sessions.transport='rdp'` and bound launch/JTI |
| Wallpaper endpoint | before the profile existed: `200 image/jpeg`, 1,602,752 bytes (default `img0.jpg` fallback), `cache-control: private, max-age=300`; after first logon: `200 image/jpeg`, 178,175 bytes (linked user's `TranscodedWallpaper`), ETag `"7b8fa30b1d7d1097597d233e2ad759f996de33439e0616efe0f8c169e7ffe771"`; conditional request with that ETag → `304`; foreign user 404; desktop launch 404 `WALLPAPER_UNAVAILABLE` |
| RAIL + wallpaper | `/app/<notepad app>` connected as `labuser`; Notepad window rendered over the real Windows wallpaper; canvas corner samples `[0,0,0,0]` (transparent) while window center sample `[249,249,249,255]` (opaque); typed text reached Notepad; minimize/restore showed `(کمینه)` and back; maximize filled the canvas; `اجرای دوباره` added windows (RAIL toolbar listed them); `بستن` on a modified document produced the real Windows save-changes prompt |
| Desktop RDP mode | `/app/<desktop app>` connected full RDP with no wallpaper layer; opaque desktop rendered (first-logon Windows privacy screen for the fresh Windows profile); canvas samples opaque |
| Real password sync | `change-password` returned `windowsSync {synced:1, failed:[]}`; Windows `LogonUser` succeeded with the new portal password and failed with the old (`1326`); admin reset-password returned `{synced:1}` and the generated temporary password worked via `LogonUser` while the previous one failed |
| Suspend / reactivate | suspend returned `{synced:1}`, host account `enabled:false`, `LogonUser` failed `1331`; reactivate returned `{synced:1}`, account `enabled:true`, `LogonUser` succeeded |
| Admin UI | Users page showed `WIN-LAB-RDP: labuser` with `همگام` and Windows password version; Hosts page showed `RDP: آماده 127.0.0.1:3389`, `عامل: Elevated`, `RemoteApp: همگام (۲)` and certificate prefix |
| Mocked browser tests | `tests/e2e/rdp-ironrdp-page.spec.ts` + `tests/e2e/portal-multi-session.spec.ts` → 8 passed (app route, wallpaper stage, retries, retired-route redirects, admin nav, Users Windows sync status) |
| Focused automated tests | `windows-provisioning.test.ts` (unit 1 + integration 6), `rdp-launch.test.ts` (integration 4), `rdp-cleanpath-auth.test.ts` (transport 5), `rdp-route.test.ts` (transport 4), host-management/host-rdp/contracts unit tests |

Screenshots: `docs/evidence/rdp-ironrdp-remoteapp/01`…`08` (2026-12-20 baseline) and `09`…`18`
(2026-12-21): `09-rail-wallpaper-notepad.png`, `10-rail-wallpaper-typed.png`,
`11-rail-wallpaper-minimized.png`, `12-rail-wallpaper-restored.png`,
`13-rail-wallpaper-maximized.png`, `14-rail-wallpaper-relaunched.png`, `15-desktop-rdp-mode.png`,
`16-admin-users-windows-sync.png`, `17-admin-hosts-rdp-readiness.png`, `18-portal-rdp-tiles.png`.
Earlier 2026-12-20 evidence (`01`–`08`) covers the notepad/RAIL baseline and toolbar actions.

## Verified tests

- `pnpm vitest run tests/unit/rdp-foundation-contracts.test.ts tests/unit/host-management.test.ts
  tests/unit/host-rdp.test.ts tests/unit/windows-provisioning.test.ts
  tests/integration/windows-provisioning.test.ts tests/integration/rdp-launch.test.ts
  tests/transport/rdp-cleanpath-auth.test.ts tests/transport/rdp-route.test.ts` → all focused suites
  pass (see the evidence file / final verification log for the exact run summary).
- Mocked Playwright:
  `E2E_BASE_URL=http://127.0.0.1:4173 pnpm exec playwright test tests/e2e/rdp-ironrdp-page.spec.ts
  tests/e2e/portal-multi-session.spec.ts` → **8 passed**; full default mocked run
  (`pnpm exec playwright test` against the built SPA) → **9 passed, 36 skipped** (retired legacy
  agent/WGC/handoff/multi-user specs explicitly skipped; gated real-server/Electron/accessibility
  specs skip without their env).
- Web/API typecheck and `pnpm --filter @netplus/web build` passed.
- The full repository test suite was run twice against a disposable PostgreSQL instance because
  the machine's long-running system cluster and loopback stack suffered severe stalls during the
  session: run 1 had 984 passed + 3 skipped with 2 harness failures (fixed and re-verified in
  focused runs); run 2 had 981 passed + 3 skipped with 5 loopback-timeout failures in unrelated
  SMTP/supervisor-bridge suites that passed in run 1. No single all-green full-suite run is claimed;
  see `docs/evidence/rdp-ironrdp-remoteapp/2026-12-21-acceptance.md`.

## Known limitations / not accepted

- **RemoteApp and accounts are lab-verified only.** The construction creates only NetPlus-owned
  allow-list keys and requires an elevated agent; it does not provide an RDS Session Host, RDS CALs,
  RemoteApp `.rdp`/MSI publishing, multi-user concurrency, per-user OS isolation, profile cleanup or
  protected/DRM surface guarantees. The Windows 11 + RDP Wrapper host remains single-session.
- RAIL canvas transparency depends on the pinned rebuilt WASM (alpha preserved outside windows and
  window pixels forced opaque). If the wallpaper endpoint is unavailable the stage stays black; no
  fake desktop/taskbar/icons are drawn.
- RAIL window drag/resize on the canvas, multi-display RAIL, audio output/microphone, clipboard
  round-trip, drive/file redirection and printing are not expanded or newly verified here.
- RAIL close on a modified Notepad document correctly raises Windows' own save-changes prompt; the
  toolbar command itself does not bypass app prompts. Closing blank windows was verified in the
  2026-12-20 run.
- Fresh Windows profiles show Windows' first-logon privacy screen in desktop RDP mode until the user
  completes it; this is the real Windows desktop, not an app shell.
- Password sync for offline hosts and accounts skipped at creation happens on the next successful
  password-bearing login; there is no offline secret queue. A launch fails closed until synced.
- Desktop viewport resize uses the component's fit scaling; dynamic remote resolution negotiation
  was not exercised. The IronRDP wrapper still exposes no FPS/latency `stats()` API.
- Legacy Guacamole `/ws/rdp` and `realGuacdAcceptance: false` remain dormant.
  `RDP_GATEWAY_CAPABILITY_TRUTH.productAvailable` stays `false` until RDS/CAL, multi-user isolation,
  protected-surface handling and an independent security review are done.
