# Personal hosts and UX redesign (2026-12-21)

Implements the research and design in `docs/UX_RESEARCH_2026-12-21.md` and
`docs/superpowers/specs/2026-12-21-personal-hosts-ux-redesign-design.md`.

## What changed

### 1. Any portal account can enroll its own computer as a host

- New migration `apps/api/migrations/029_personal_hosts.sql` adds `hosts.owner_user_id`
  (`NULL` = organization host, user id = personal host) with an `(org_id, owner_user_id)` index.
- One-click pairing approval link is now `/pair/<pairingId>` instead of an admin-only route.
  - `GET /api/v1/host-pairings/:id` (any active user) returns the pairing summary, expiry
    state and whether the caller may also approve an organization host.
  - `POST /api/v1/host-pairings/:id/approve` (`{ scope?: "personal" | "organization" }`, default
    `personal`) requires CSRF + fresh step-up (`requireRecentAuth`). `organization` requires
    `hosts.enroll`; `personal` creates/updates a host owned by the caller.
  - `POST /api/v1/host-pairings/:id/deny` denies a pending request (any signed-in user with the
    link; audited).
  - Hostname hijacking is rejected: another user's personal hostname returns
    `HOST_OWNED_BY_OTHER_USER`; an organization hostname cannot be claimed personally
    (`HOSTNAME_EXISTS_ORG_HOST`); an admin cannot silently convert a personal host to an
    organization host (`HOST_OWNED_BY_USER`). Legacy admin endpoints remain for automation.
- New portal APIs (`apps/api/src/routes/portal-hosts.ts`), all scoped to
  `owner_user_id = auth.user.id AND org_id = auth.user.orgId`:
  - `GET /api/v1/portal/computers` — owned computers with online state, inventory count,
    auto-scan timestamp, RDP readiness summary, active sessions and `windowsAccountReady`.
  - `GET /api/v1/portal/computers/:id` — owned computer + discovered inventory.
  - `POST /api/v1/portal/computers/:id/inventory/refresh` — owner-triggered refresh (recovery).
  - `DELETE /api/v1/portal/computers/:id` — owner removal, refused with `HOST_HAS_SESSIONS`
    while sessions are active; audits `host.self_removed`.
- Windows account provisioning (`services/windows-provisioning.ts`):
  - Organization hosts (`owner_user_id IS NULL`) behave as before.
  - A user's login sync now covers organization hosts plus that user's own personal hosts;
    admin-created users are only provisioned on organization hosts.
  - A successful `/api/v1/auth/reauth` best-effort reconciles the caller's **personal** hosts
    with the in-memory password, so a newly approved computer gets its Windows account without
    storing credentials.
  - `user_windows_accounts` rows are never created for other users on a personal host.
- Launch selection (`services/rdp-launch.ts`):
  - Only organization hosts and the caller's own personal hosts are eligible.
  - If the caller has an eligible ready personal host, launches prefer it over shared hosts.
  - An app pinned to another user's personal host is refused (`NO_HOST_AVAILABLE`).
  - App access assignments/schedules/working-hours checks are unchanged.
  - Per-host app presence (2026-12-21): the host agent's RemoteApp sync only registers and
    reports executables that exist on that host (`filterInstalledRemoteAppEntries` +
    `statSync().isFile()`); absent apps are removed from that host's allow-list and omitted
    from `syncedPaths`. An unpinned app therefore only selects hosts where it is installed,
    and fails closed with `REMOTEAPP_NOT_READY` when no ready host has it. This covers a
    host with apps that are not installed on another host (e.g. admin host).
- Launch credential UX (2026-12-21): the launch response includes `hostName`; the RDP page
  shows the server-resolved Windows account (`DOMAIN\username`) and target host as a
  read-only summary and asks only for the Windows password. Username/domain inputs were
  removed, so the browser cannot submit a different account identity.

### 2. Automatic application inventory discovery

- New service `apps/api/src/services/host-inventory.ts` wraps `inventory.request`, validates the
  result with `HostInventorySchema`, stores `hosts.inventory` and writes
  `host.inventory_scanned` audit (actor `agent` for automatic, `user` for manual).
- The authenticated agent WebSocket `hello` handler runs reconciliation, Windows-account
  reconciliation and then an automatic inventory scan. No token or manual "scan" step is
  needed after enrollment; the inventory is persisted as soon as the agent connects.
- Manual `POST /api/v1/admin/hosts/:id/inventory/scan` remains as a recovery action and uses
  the same service. Admin host rows now return `inventoryScannedAt` plus owner fields.

### 3. PowerShell-free onboarding UX

- Web: the token + PowerShell dialog and `.ps1` download were removed from the admin UI.
  "Add host"/"Add computer" opens a guided 3-step dialog (run NetPlus Host Agent from the
  Start Menu → browser approval opens → approve; apps are discovered automatically) that
  states the Administrator/elevation requirement honestly.
- Admin Hosts page lists pending pairing requests inline with one-click **organization**
  approval (fresh step-up) or deny, and accepts admin pairing approval from `/pair/:id`.
- Portal has a new **رایانه‌های من** (`/computers`) page with owned computers, live status,
  auto-discovery timestamp, inventory dialog (search + recognizable icons), Windows-account
  preparation CTA (fresh step-up) and removal. `/pair/:id` is a unified approval page for any
  signed-in user; `/admin/host-pairings/:id` redirects there and `/admin/host-pairings` redirects
  to `/admin/hosts`.
- Installer sources now compile a native C# WinForms launcher
  (`installer/windows/launcher/NetPlusHostAgentLauncher.cs`) to
  `<root>/NetPlusHostAgent.exe`: guided enrollment/start/stop window, `--autostart` and `--stop`
  switches, HKCU Run autostart, config path `%LOCALAPPDATA%\NetPlus\agent\agent.json` (same as the
  prior per-user agent), and no typed token. `NetPlus-Beta.iss`, `NetPlus-Server.iss`,
  `NetPlus-HostAgent.wxs` and `build-installers.ps1` point Start Menu shortcuts/uninstall at the
  launcher instead of `start-host-agent.ps1` / `configure-host-agent.ps1`.
  - Installer packages were rebuilt as `0.1.0-beta.2` (`NetPlus-Beta-Setup-x64.exe` + Host Agent
    MSI) and installed globally on the lab host. Evidence:
    `docs/evidence/install-upgrade-2026-12-21.md`. The launcher GUI enrollment flow was still not
    exercised end to end on a clean VM.
  - Clean upgrade (verified on the lab host): the installer removes previous app payloads,
    stale shortcuts/services and a previous separate `NetPlus Server` installation while
    preserving `C:\ProgramData\NetPlus` (PostgreSQL cluster, keys, credentials, recordings) and
    the active `SESSION_SECRET` (backed up to `upgrade.env`/`legacy-upgrade.env` and removed on
    success), then applies migrations unconditionally (9 → 29 on the lab host; all existing row
    counts unchanged). Installer health timeout is 240 s for slow cold starts, silent installs
    skip the failure dialog, and `[InstallDelete]` cleans old payload/shortcut names before
    copying.
  - Global install verified: `C:\Program Files\NetPlus` (Users RX), All Users Start Menu
    shortcuts (`NetPlus Host Agent` → native launcher), LocalSystem services, API bound
    `0.0.0.0:8080` with LocalSubnet firewall rule; LAN HTTP verified on the host's current IP
    and `MOBIN:8080`. The old manual `:8080` demo process was stopped so the installed service
    owns the port; `/computers` and `/api/v1/portal/computers` are now present (401 without
    login).

### 4. Simplified navigation, scalable lists and inputs

- Admin sidebar now has 4 groups/13 destinations (down from 15); host pairings and Windows accounts were removed
  from the primary nav (Windows accounts remains reachable from the Hosts page header; tests still
  cover its route). Sidebar footer shows the version instead of a misleading "online" chip.
- Lists:
  - **Applications**: server pagination (`pageSize=20`), debounced search (`q` matches name,
    description, category, executable path), category filter chips (API `category` + `categories`),
    clearable filters, count and `ListFooter` pagination, app icons, kind/status/assignment/session
    columns.
  - **Admin sessions**: server pagination (`pageSize=15`), status filter, debounced search, filter
    reset on change, app icons in rows, count and pagination footer.
  - **Hosts**: server pagination (`pageSize=12`), debounced search across name/hostname/OS/owner
    (API `q`), count, pagination footer, page clamping after deletion.
  - **Users / Audit**: switched to the shared search toolbar + count + pagination footer.
  - **Windows accounts**: searchable host picker (combobox) and account search; back link to Hosts.
  - **Groups**: list search and member-dialog search. **Roles**: permission search inside the
    role editor.
- New `Combobox` primitive in `@netplus/ui` (WAI-ARIA combobox, type-to-filter, ArrowUp/Down,
  Enter, Escape, Tab, clear button, disabled options, empty state). Used for the application
  editor host target, assignment principal (user/group), effective-access preview user, and
  discovery host selector; native `Select` remains for small enums.
- `ListToolbar`, `SearchField`, `ListFooter` helpers in `apps/web/src/components/common.tsx`.
- `AppIcon` now maps common app names/categories to recognizable lucide glyphs (browser, terminal,
  notepad/text, spreadsheet, calculator, explorer, paint, chat, media, code, char map, CAD, remote,
  settings) and is reused in inventory/session/editor lists while keeping server icons first.
- Visual polish: calmer portal hero, consistent card/badge/toolbar styling, shared RDP readiness
  badges, no English "terminal" eyebrows in product headers, reduced-motion support for page
  enter/tile hover, sticky table header text no-wrap.

## Verification

See `docs/evidence/ux-redesign-2026-12-21.md` for commands and results. Summary:

- `pnpm -r typecheck` — pass (api, host-agent, web).
- `pnpm --filter @netplus/web build` — pass.
- Targeted unit/integration suite — 8 files, 28 passed, including new
  `tests/integration/personal-hosts.test.ts` (3 tests) and updated
  `tests/integration/host-pairing.test.ts` (3 tests).
- New mocked Playwright `tests/e2e/ux-redesign.spec.ts` — 5 passed; existing mocked
  `rdp-ironrdp-page.spec.ts` + `portal-multi-session.spec.ts` — 8 passed.
- Real-server (disposable API + Postgres 55439) accessibility E2E with `E2E_A11Y_FULL=1` —
  6 passed + 1 skipped; 17 admin/portal routes scanned with **0 serious/critical WCAG 2.2 A/AA
  violations** (including `/computers`, `/admin/hosts`, `/admin/windows-accounts`).
- Launcher source compiled with `csc.exe` 4.8.9037 (18,944 bytes); `--stop` exit 0.

## Known limits / not claimed

- Beta Setup (`0.1.0-beta.2`, unsigned) and Host Agent MSI were rebuilt with the native
  launcher and fresh production dependencies, and the Beta was clean-upgraded/installed on the
  lab host preserving and migrating the existing database (see
  `docs/evidence/install-upgrade-2026-12-21.md`). Clean-VM install/upgrade/uninstall, rollback
  and Authenticode signing remain open; `NetPlus-Server-Setup-x64.exe` was not rebuilt; the
  built Beta used `zip/1` compression (213.8 MB) for the install run.
- Personal hosts are single-owner; sharing a personal host with another user is not implemented.
- Discovered applications are inventory only and are never auto-published; publishing/assignment
  stays an explicit admin action (deny-by-default).
- Combobox option lists are loaded from existing bounded APIs (`pageSize<=200` for users,
  `pageSize=100` for hosts); very large organizations beyond that bound need server-driven
  search (not added here).
- The autostart Run entry starts the per-user agent at the next logon; immediate start requires
  opening the launcher (the web pairing approval itself does not spawn a process on the host).
- All prior platform limits remain: single Windows 11 host RDP Wrapper lab, no RDS/CALs or
  multi-user isolation, `RDP_GATEWAY_CAPABILITY_TRUTH.productAvailable=false`, no WAN/TURN,
  drive/virtual printer or independent pentest.
