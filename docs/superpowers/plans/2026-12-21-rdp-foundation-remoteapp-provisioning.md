# RDP-first Foundation, Auto Windows Accounts, and RAIL Wallpaper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make IronRDP/RDCleanPath the single product session foundation: published apps launch as RAIL, desktops launch as full RDP, portal users get automatic Windows local accounts, manual RDP targets disappear, and RAIL shows the desktop wallpaper behind transparent windows.

**Architecture:** Applications and authenticated host-agent reports are the source of truth. A portal launch by `applicationId` creates a server-side launch+sessions record for a ready host, mints a launch-bound one-time ticket, and the RDCleanPath relay dials only that server-held endpoint with the agent-reported certificate pin. A new elevated host-agent management channel provisions Windows accounts, syncs RemoteApp allow-list entries, reports RDP info and reads wallpapers. The pinned IronRDP WASM RAIL compositor is rebuilt with transparent non-window pixels.

**Tech Stack:** TypeScript/Fastify/pg/Zod, React/Vite, Node host-agent (koffi/NetAPI/registry), IronRDP WASM (Rust 1.94.1/wasm-pack 0.13.1), Playwright/Vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-rdp-foundation-remoteapp-provisioning-design.md`

## Global Constraints

- Never store, log, audit, return or commit Windows/passwords; only pass through memory to the elevated host agent.
- Deny by default; server-side target/host/program selection; signed single-use ticket bound to launch/user/app/host/session; server-only destination/cert pin.
- New portal usernames must be valid Windows local usernames (3–20 chars) and are also the Windows username.
- Only elevated host-agent may touch SAM/NetAPI or HKLM `TSAppAllowList`; non-elevated returns `BLOCKED_PRIVILEGE`.
- Old normal-session UI/API is not part of product flow/fallback; legacy code stays dormant.
- Full `productAvailable` stays false (multi-user/RDS/CAL remains open); report honestly.

## Review Focus

- Did a create/reset password ever land in DB/log/audit or a failed provisioning leave a Windows account orphaned?
- Can a browser pick another application/host/program or make the relay dial anything except the launch record?
- Does an offline/unsynced/disabled Windows account or unready RemoteApp host fail closed at launch instead of falling through to the old session?
- Do RAIL window pixels remain opaque while only non-window pixels become transparent over the real wallpaper?
- Do existing API/UI flows (users, apps, assignments, schedules, auth) keep working without manual RDP targets?

---

### Task 1: Schema, shared contracts and protocol

**Files:**
- Create: `apps/api/migrations/028_rdp_foundation.sql`
- Modify: `packages/shared/src/rdp.ts`, `packages/shared/src/schemas.ts`, `packages/shared/src/windows-accounts.ts`, `packages/shared/src/protocol.ts` (or new `host-management.ts` exported by index)
- Test: `tests/unit/rdp-foundation-contracts.test.ts`

**Interfaces:**
- Migration tables/columns: `users.windows_password_version`, `sessions.transport ('agent'|'rdp')`, `host_rdp_state`, `user_windows_accounts`, `rdp_launches`.
- `RdpLaunchResponse` becomes app-based payload: `protocol:"ironrdp"`, `wsPath`, `launchId`, `ticket`, `expiresAt`, `ticketTtlSeconds`, `destination`, `mode`, `remoteApp?`, `credentialHint`, `wallpaperUrl?`, `application:{id,name,kind,icon?}`.
- Host-agent protocol adds RDP info report, RemoteApp sync, Windows account `set-password`(sid, password), and wallpaper read request/results; all payloads validated with Zod.

- [ ] Write failing contract tests for schema validation, ticket launch response shape, Windows username rules and new protocol actions.
- [ ] Add migration and shared types/schemas; export from `packages/shared/src/index.ts`.
- [ ] Run focused unit tests; typecheck shared.
- [ ] Commit.

### Task 2: Host-agent management capabilities

**Files:**
- Modify/create: `apps/host-agent/src/rdp-info.ts`, `remoteapp-sync.ts`, `wallpaper.ts`, `windows-accounts.ts`, `agent.ts`
- Modify: `packages/shared/src/protocol.ts`/new management types
- Test: `tests/unit/host-management.test.ts` (pure parsing/elevation/path validation; real Windows checks in Task 7)

**Interfaces:**
- `collectRdpInfo()` → `{ port, certificateSha256, error? }` via local X.224+TLS leaf probe and RDP-Tcp port registry.
- `syncRemoteAppAllowList(entries: { applicationId, name, executablePath }[])` → `{ ok, syncedPaths, error? }`; only NetPlus-owned keys under TSAppAllowList\Applications; rejects non-absolute/control-char paths; elevation precheck.
- Windows account action `set-password` via NetAPI for a resolved SID/local account; no password in result/log.
- `readWallpaper({ sid, username })` → bounded image bytes (max 8 MiB), user TransformedWallpaper or default Windows wallpaper, approved MIME/hash.
- Agent message handlers and AgentHub request/result waiters with timeouts and cleanup on disconnect.

- [ ] Write failing unit tests for input validation, elevation failure, allow-list key generation and wallpaper path selection (injected filesystem/exec seam).
- [ ] Implement handlers and protocol wiring; add host-agent typecheck/tests.
- [ ] Commit.

### Task 3: Host RDP state, RemoteApp sync service and host readiness

**Files:**
- Create: `apps/api/src/services/host-rdp.ts`
- Modify: `apps/api/src/services/agent-hub.ts` (peer address access, new request methods), `apps/api/src/routes/hosts.ts` or app agent hello handling, `apps/api/src/routes/admin-applications.ts`, `apps/api/src/routes/rdp.ts`/app wiring
- Test: `tests/unit/host-rdp.test.ts`, integration with fake agent (`tests/integration/host-rdp.test.ts` or existing helper seam)

**Interfaces:**
- `refreshHostRdpState(db, hub, hostId)` requests RDP info/sync and upserts `host_rdp_state`; derives address from authenticated agent peer (never browser).
- `syncRemoteAppsForOrg(db, hub, orgId)` computes published app entries per host and pushes sync; called on app create/update/delete, host registration/hello, manual retry.
- `getHostReadiness(db, hostId, application?)` → rdp-ready/elevated/remoteapp-synced/status/reason; host admin API exposes read-only readiness.

- [ ] Write failing tests with fake AgentHub for report/sync/report-change/readiness/filtering and app CRUD triggers.
- [ ] Implement service and hooks; ensure non-elevated/non-Windows host status is explicit and fails launch selection.
- [ ] Run focused API tests/typecheck; commit.

### Task 4: Automatic Windows account provisioning and lifecycle

**Files:**
- Create: `apps/api/src/services/windows-provisioning.ts`
- Modify: `apps/api/src/routes/admin-identity.ts`, `apps/api/src/routes/auth.ts`, `apps/api/src/app.ts` (pass hub to auth routes), `apps/api/src/config.ts` if needed
- Test: `tests/unit/windows-provisioning.test.ts`, `tests/integration/windows-provisioning.test.ts` (fake agent)

**Interfaces:**
- `eligibleProvisioningHosts(db, hub, orgId)` → online Windows hosts with management elevation.
- `provisionNewPortalUser({ db, hub, user, password, actor })`: creates accounts on all eligible online hosts (same username/password, `rdp:true`), adopts matching legacy `windows_identities` SID on login only; fails/compensates if any online eligible host fails or none exist.
- `syncWindowsAccountsOnLogin(db, hub, userId, password)` best-effort create/reset missing/out-of-version accounts; `syncWindowsPasswordsAfterChange(...)`; `reconcileWindowsAccountEnabled(...)`.
- `findLaunchReadyWindowsAccount(db, userId, hostId)` checks linked, enabled-desired, `synced_password_version == users.windows_password_version`.
- User create/reset/change/suspend/reactivate routes call these services; audit events contain no secrets.

- [ ] Write failing tests for username validation, creation success/failure/rollback, host skip/offline, login sync, password-version sync, suspend/reactivate, account collision and legacy SID adoption.
- [ ] Implement service and route hooks; keep password only in call scope; update Users API/list to expose Windows account status.
- [ ] Run focused tests/typecheck; commit.

### Task 5: Application-based RDP launch, sessions, relay and wallpaper API

**Files:**
- Create: `apps/api/src/services/rdp-launch.ts`, `apps/api/src/services/rdp-session-sockets.ts`, `apps/api/src/routes/rdp-launch.ts` (or rewrite `routes/rdp.ts`)
- Modify: `apps/api/src/ws/rdp-cleanpath.ts`, `apps/api/src/services/sessions.ts`, `apps/api/src/transport/rdp-gateway/runtime.ts`/ticket signer or launch-bound signer, `apps/api/src/routes/portal.ts`, `apps/api/src/app.ts`
- Test: `tests/transport/rdp-launch.test.ts`, update `tests/transport/rdp-cleanpath-auth.test.ts`, `tests/transport/rdp-route.test.ts` to new model

**Interfaces:**
- `POST /api/v1/portal/applications/:id/launch` (CSRF, recent password, maintenance, assignment/schedule, ready host/account, instance limit) → creates sessions row `transport='rdp'` + `rdp_launches` row + signed ticket; returns `RdpLaunchResponse`.
- Mode mapping: `kind=desktop` → desktop; otherwise remoteapp with program/args/workdir from application row.
- Relay `/ws/rdp/cleanpath?launch=<id>&ticket=...`: auth/origin/cookie, signed ticket verify + atomic consume, launch row match, pinned cert, existing X.224/TLS relay; updates session status/events; registers socket for termination.
- `terminateSession` closes active RDP relay sockets; admin session list/details/terminate show RDP sessions; sweeper works.
- `GET /api/v1/rdp/launches/:id/wallpaper` auth + launch ownership/app assignment, proxies/caches host-agent wallpaper; no arbitrary paths.
- Retire manual target CRUD/launch endpoints and `RDP_ALLOWED_TARGETS` requirement; remove/disable old portal launch/agent session endpoints from product routing.

- [ ] Write failing tests for launch modes, host/account/allowlist guards, ticket binding/replay, relay destination/cert checks, session lifecycle/termination, wallpaper authorization/cache, retired routes.
- [ ] Implement and make focused transport/route tests pass; update legacy tests honestly.
- [ ] Commit.

### Task 6: Web UI, portal/normal-session retirement, RAIL wallpaper

**Files:**
- Modify: `apps/web/src/App.tsx`, `PortalPage.tsx`, `RdpSessionPage.tsx`, `pages/admin/UsersPage.tsx`, `RdpTargetsPage.tsx`/nav layouts/i18n, `SessionPage` route handling, styles
- Vendor: patch `rail/desktop.rs` `BACKGROUND` alpha and rebuild `apps/web/src/vendor/ironrdp-master/pkg` WASM
- Test: `tests/e2e/rdp-ironrdp-page.spec.ts`, portal/admin mocked Playwright specs

**Interfaces:**
- `/app/:applicationId` renders RDP page; portal tiles navigate there; old `/session`, `/rdp/:targetId`, handoff/multi-user navigation removed/redirected.
- RDP page calls app launch endpoint, displays app name/icon, RAIL mode shows wallpaper stage behind transparent canvas, keeps toolbar/credentials/error/retry.
- Users admin shows Windows account status per host and create/reset sync feedback; RDP Targets manual page removed from nav/routes.
- Hosts admin shows read-only RDP/RemoteApp/elevation readiness.
- WASM RAIL compositor emits alpha 0 outside windows; full desktop unchanged.

- [ ] Write failing mocked Playwright tests for app route launch, wallpaper background, removed manual routes, user Windows status UI.
- [ ] Implement UI changes and retire old routes.
- [ ] Rebuild WASM from pinned commit with transparent RAIL background + Vite patch; vendor output; typecheck/build.
- [ ] Run mocked E2E; commit.

### Task 7: Elevated lab acceptance, docs and cleanup

**Files:**
- Docs: `docs/RDP_IRONRDP.md`, `docs/KNOWN_LIMITATIONS.md` if applicable, evidence under `docs/evidence/rdp-ironrdp-remoteapp/`
- Lab config: elevated host-agent process/service (UAC approved by user), restart API with gateway default enabled, remove manual target/allow-list reliance for acceptance.
- No product code except fixes found during acceptance.

- [ ] Run API/agent focused suites and typechecks.
- [ ] Start elevated host-agent; verify RDP report, automatic RemoteApp allow-list sync, and host readiness in API/UI.
- [ ] Create a new portal user via admin UI/API: verify Windows local account auto-created with same password, RDP group, DB account row; no secret logs.
- [ ] From portal account launch an assigned app (`charmap`/`notepad`) as RAIL: verify host/port/cert automatic, app allow-list automatic, wallpaper from Windows desktop behind real window, input, min/restore/max/close, relaunch, logout closes tunnel; launch desktop app as full RDP.
- [ ] Verify password change/admin reset sync, suspend/reactivate disables/enables Windows account, unready host denial, and cleanup.
- [ ] Capture evidence screenshots/logs; update docs/truth tables and ledger; final review and commit.

---

## Self-review

- Spec coverage: RDP foundation/session retention (§1,5), host reports/allowlist (§2,3), Windows accounts + sync + fail-closed (§4), RDP launch/relay/wallpaper (§5), host-agent security (§6), admin/portal UI (§7), acceptance (§Task 7).
- Review-focus tests assigned: password leakage/rollback (Task 4), browser target tampering (Task 5), unready account/host denial (Task 4/5), RAIL alpha/wallpaper (Task 6/7), existing flows without manual target (Tasks 5/6/7).
- Types/names consistent across tasks as above; further exact column names may be adjusted in migration and mirrored in services/tests in the same task.
