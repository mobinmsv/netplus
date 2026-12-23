# Design: Personal hosts, one-click pairing, automatic discovery and UX simplification (2026-12-21)

Research input: `docs/UX_RESEARCH_2026-12-21.md`.

## 1. Goals

1. Any active portal account can enroll a Windows computer as **its own host** and run assigned apps on it. Admins keep the existing organization-wide enrollment route.
2. Host enrollment and connection automatically discover installed applications; no manual scan step is required for a newly enrolled host.
3. Remove PowerShell/token copy-paste from the product UX. The web flow is: install/open Host Agent → agent opens `/pair/:id` → sign in + approve. Honest privilege/elevation and session-capacity limits stay visible.
4. Shorten journeys and make every scalable list searchable/paginated; replace long native selects with searchable pickers; show recognizable app icons; consistent visual polish across admin and portal.
5. Preserve all security invariants: server-side authorization, fresh step-up (`requireRecentAuth`) for credential minting, CSRF, owner-scoped host access, audit on pairing/removal/scan, no fake data, no credential logging.

## 2. Non-goals / limits

- No change to RDP transport, IronRDP WASM, RAIL rendering or the Windows session isolation model. Multi-user isolation still requires RDS/VM (documented blocker). Auto-created Windows accounts remain password-synced in memory only.
- No silent OS privilege escalation. If the agent is not elevated, RDP management remains blocked and the UI says so.
- Packaged installers remain unsigned/build-only; GUI launcher work for installers is tracked separately if not completed here.
- No multi-owner hosts or host sharing between users in this iteration (admins can still manage organization hosts).
- No auto-publishing of discovered apps: discovery is inventory only; publishing stays an explicit admin action (deny-by-default catalog).

## 3. Data model (migration 029)

```sql
ALTER TABLE hosts ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS hosts_org_owner_idx ON hosts (org_id, owner_user_id);
```

Semantics:
- `owner_user_id IS NULL` → **organization host** (existing admin token/pairing enrollment). Available to every authorized user as a launch target; provisioning creates accounts for all portal users (unchanged).
- `owner_user_id = U` → **personal host owned by U**. Only U can see it in the portal and launch on it. Admin `hosts.read` can still list/manage it operationally. Windows account provisioning for personal hosts applies only to U.

## 4. Server behavior

### 4.1 Pairing and approval

- `POST /api/v1/hosts/pair/start` (agent, unauthenticated, rate-limited): `approveUrl` becomes `${PUBLIC_ORIGIN}/pair/:id` (was `/admin/host-pairings/:id`). Existing pairing table unchanged.
- `GET /api/v1/host-pairings/:id` (any active user): returns pairing summary (`name`, `hostname`, `os`, `version`, `status`, `expiresAt`, `createdAt`, `pending`) plus `canEnrollOrganization` (caller has `hosts.enroll`) and `hostId` only when approved. 404 for unknown id. Expires stale pending rows like the admin list does.
- `POST /api/v1/host-pairings/:id/approve` (any active user, CSRF, `requireRecentAuth`):
  - Body `{ scope?: "personal" | "organization" }`, default `personal`.
  - `scope: "organization"` requires `hosts.enroll` permission (403 otherwise); creates/updates an organization host (`owner_user_id = NULL`).
  - `scope: "personal"` creates/updates a host owned by the caller.
  - Existing host with same `(org_id, hostname)`:
    - organization host → only organization-scope approval by an admin may re-pair; personal scope returns 409 (`HOSTNAME_EXISTS`/existing org host message).
    - personal host owned by caller → same `hostId` updated, owner preserved.
    - personal host owned by another user → conflict; neither personal re-pair nor admin re-pair hijacks ownership (admin deletes/reassigns separately).
  - Creates host `offline`, stores public key/capabilities, marks pairing `approved`, writes audit `host.pairing_approved` with `{ pairingId, scope, ownerUserId }`.
  - Auto-scan is triggered by the agent's next connection `hello` (below); if the agent is somehow already online, approval response also kicks best-effort `scanHostInventory`? Agent cannot be online before approval (host id unknown to agent until poll returns approved), so connect-time scan is the single reliable trigger; approval page polls/transitions to "waiting for computer to connect".
- `POST /api/v1/host-pairings/:id/deny` (any active user who has the link, CSRF): marks pending pairing `denied`, active-user scoped, audit `host.pairing_denied` with actor id. Existing admin deny endpoint remains.
- Existing admin endpoints stay for compatibility:
  - `GET /api/v1/admin/host-pairings` — pending + approved list (plus approved by org), used by Hosts page inline approvals.
  - `GET/POST /api/v1/admin/host-pairings/:id(/approve)` — organization scope, `hosts.enroll` + `requireRecentAuth`.
  - Admin approval keeps existing ownership if the matched host was personal by the approver? Simpler: admin org approval only re-pairs organization-owned hosts; owned hosts rejected to protect ownership.
- Audit + rate limits: approval/deny behind auth; standard CSRF; reuse existing endpoints. `GET /pair/:id` page is SPA route behind `RequireAuth`; LoginPage already redirects back to `state.from`.

### 4.2 Automatic inventory scan

New service `apps/api/src/services/host-inventory.ts`:
- `scanHostInventory(db, hub, hostId, orgId, opts)`:
  - verifies host belongs to org; requires online; calls `hub.requestInventory(hostId, 20_000)`;
  - validates with `HostInventorySchema` (or equivalent shape), stores `hosts.inventory = { apps, scannedAt }`;
  - audits `host.inventory_scanned` with actor (`agent` for auto, `user` for manual), `detail: { appCount, trigger }`;
  - returns `{ apps, scannedAt }`.
- Wire into `apps/api/src/ws/gateway.ts` `hello` handler: after `reconcileHostOnConnect` + `reconcileWindowsAccountsForHost`, call `scanHostInventory(..., { trigger: "host_connected" })` best-effort. Agent connects → RDP state refreshed → RemoteApp allow-list synced → accounts reconciled → inventory scanned and saved within seconds.
- `POST /api/v1/admin/hosts/:id/inventory/scan` reuses the same service with `trigger: "manual"` (secondary "refresh inventory" action remains for recovery, never required).
- `GET /api/v1/admin/hosts` response adds `inventoryScannedAt` and owner fields; existing `inventoryCount` stays.
- Agent needs no protocol change: it already answers `inventory.request` (`apps`, `scannedAt`).

### 4.3 Windows-account provisioning with ownership

`windows-provisioning.ts`:
- `orgHosts` selects `owner_user_id`; `eligibleProvisioningHosts(db, hub, orgId, forUserId?)` includes hosts where `owner_user_id IS NULL OR owner_user_id = forUserId`.
- New-user creation (`provisionNewPortalUser`): `forUserId` omitted → only organization hosts. If only personal hosts exist, existing `WINDOWS_HOST_UNAVAILABLE` error still applies but message updated to mention org host requirement.
- Login sync (`syncWindowsAccountsOnLogin`) and reauth-triggered sync pass `forUserId: userId` → personal hosts of that user get the owner's Windows account created/updated; other users never get accounts on a personal host.
- `syncWindowsPasswordAfterChange` / `applyWindowsAccountDisabledState` iterate existing `user_windows_accounts` rows → naturally owner-scoped.
- `reconcileWindowsAccountsForHost` unchanged (updates existing rows only).
- `/api/v1/auth/reauth` on success calls best-effort `syncWindowsAccountsOnLogin(db, hub, { userId, password })` so a freshly approved personal host gets its Windows account as soon as the owner completes step-up (or next login). Failures never block sign-in/reauth (audited as `user.windows_sync_failed` as today).

### 4.4 Launch selection

`rdp-launch.ts` / `broker`:
- Host query includes `owner_user_id`.
- Eligible hosts for a user: `owner_user_id IS NULL OR owner_user_id = userId`. Personal hosts of others are excluded (and treated as unavailable if an app is pinned to one).
- When the user has at least one eligible, online, RDP-ready personal host with a synced Windows account (and RemoteApp allow-list ready in remoteapp mode), restrict candidates to those personal hosts (prefer "run on my computer"); otherwise use eligible shared org hosts. Pinned `application.host_id` is honored only if it is eligible for the user (own personal host or organization host).
- Errors remain honest (`RDP_HOST_NOT_READY`, `WINDOWS_ACCOUNT_NOT_SYNCED`, `REMOTEAPP_NOT_READY`).

### 4.5 Portal host APIs (`routes/portal-hosts.ts`)

All routes require an active authenticated user + CSRF on mutations; all queries restrict `owner_user_id = auth.user.id`:
- `GET /api/v1/portal/computers` → `{ computers: [{ id, name, hostname, os, version, online, maintenance, connectedAt, lastSeenAt, createdAt, inventoryCount, inventoryScannedAt, rdpReadiness: { rdpReady, remoteAppReady, managementElevated, remoteAppSyncError, rdpError, address, port } | null, windowsAccountReady, activeSessions }] }`.
  - `windowsAccountReady` = exists `user_windows_accounts` row for (user, host) with `disabled_desired=false` and `synced_password_version = users.windows_password_version`.
- `GET /api/v1/portal/computers/:id` → computer detail + `inventory` apps list (from `hosts.inventory`, max 512 entries as stored).
- `DELETE /api/v1/portal/computers/:id` → owner removes own host; refuses with 409 `HOST_HAS_SESSIONS` if active sessions; audit `host.self_removed`; deletes host row (cascades pairing/accounts/rdp state). Agent stays installed but its key is rejected until re-paired.
- `POST /api/v1/portal/computers/:id/inventory/refresh` (owner, applies `hosts.read`? no permission needed beyond ownership; rate limit 6/min) → scans own online host and returns `{ apps, scannedAt }` (recovery action; auto-scan is default).

### 4.6 Admin hosts APIs

- `GET /api/v1/admin/hosts` gains optional `q` (name/hostname/os/owner name/email, ILIKE), returns `ownerUserId`, `ownerName`, `ownerEmail`, `inventoryScannedAt`; total respects `q`. Pagination metadata already exists.
- Keep all existing admin endpoints/tests intact.

## 5. Web UX

### 5.1 New primitives

- `Combobox` in `packages/ui` (`packages/ui/src/components/ui/combobox.tsx`), exported from `@netplus/ui`:
  - Props: `options: { value, label, description?, icon?, disabled? }[]`, `value`, `onChange`, `placeholder`, `searchPlaceholder`, `emptyLabel`, `id`, `aria-label`/`aria-labelledby`, `disabled`, `className`, optional `multiple`.
  - Implements WAI-ARIA combobox + listbox keyboard behavior (type to filter, Up/Down, Enter, Escape, Tab closes, focus remains on input); renders a popover list with option checkmark; disabled options skipped; counts/empty state.
  - Used in ApplicationEditor (assignment user picker, group picker, host targeting) and anywhere else with dynamic sets.
- `ListToolbar` / `PaginationBar` helpers in `apps/web/src/components/common.tsx` (search field with icon for RTL/LTR + count badge + filters slot; footer with "نمایش X–Y از Z" + `Pagination`), reused by all list pages.
- `AppIcon` upgrades: deterministic glyph hall of fame by name/category (browser → Globe, terminal/command/powershell → TerminalSquare, notepad/word → FileText, excel/calc/calculator → Calculator, explorer/folder → FolderOpen, paint → Palette, paint/photos → Image, chat/telegram/whatsapp → MessageCircle, media → Play, code → Code2, access/settings → Settings, default initial tile) while preserving server icon image precedence and desktop laptop icon. Add `size="xs"` for dense tables if useful.
- i18n keys added for new portal computers/pairing/hosts copy (Persian + English); minimal.

### 5.2 Portal

- Nav (`PortalLayout`): add `/computers` — «رایانه‌های من» (My computers) with MonitorSmartphone icon, visible to all users. Admin button stays as «مرکز مدیریت».
- `PortalPage` polish:
  - Calm hero: greeting, one-line purpose; badges for active sessions; shared files; PWA install. Remove lab-style English eyebrow.
  - Search + category chips, favorites section, desktop tile, app tiles with `AppIcon`, launch/reconnect behaviors and all `data-testid`s unchanged (`launch-application`, `launch-desktop`, `portal-desktop-note`).
  - Keep heading «برنامه‌های شما» (`portal.apps`) for existing E2E.
  - Empty state offers «افزودن این رایانه بهعنوان میزبان» linking to `/computers`.
- `ComputersPage` (`/computers`):
  - Header «رایانه‌های من» + «افزودن رایانه» primary button opening `AddComputerDialog`.
  - Card per owned host: name/hostname/OS, online badge, owner status (personal), discovered apps count + last auto-scan time, RDP readiness badges (reuse pattern), Windows account status (`آماده` / `نیاز به همگامسازی — یکبار دوباره وارد شوید یا تأیید هویت کنید` with CTA), actions: «برنامههای کشفشده» (inventory dialog with icons + search + refresh), «حذف رایانه» (confirm), optional "مشاهده در پرتال".
  - Empty state explains: install/open NetPlus Host Agent on the Windows PC → it opens the approval page → approve → apps discovered automatically.
- `AddComputerDialog` (shared by portal & admin):
  - 3 visual steps, no commands:
    1. On the Windows computer, install and open **NetPlus Host Agent** from the Start Menu (Beta setup or Host Agent MSI). Elevation note: to create Windows accounts and publish RemoteApps the agent needs administrator context (`managementElevated`), otherwise RDP readiness stays blocked honestly.
    2. The agent opens the browser approval page automatically. If it does not, copy the pairing link printed by the agent or scan the page URL.
    3. Sign in with your NetPlus account and click **تأیید و افزودن این رایانه**. Apps are discovered automatically and the computer appears here within seconds.
  - Security note: only approve computers you control; approval requires fresh step-up.
  - If opened from admin Hosts page, note that admins can approve pending requests inline and choose organization scope on the approval page.
- `PairingApprovalPage` (`/pair/:id`, also `/admin/host-pairings/:id`):
  - Requires auth; on 401/redirect to login returns here via `state.from`.
  - Fetches `GET /host-pairings/:id`. Shows computer name, hostname, OS/version, requested time, expiry countdown; clear security warning ("فقط رایانهای را تأیید کنید که خودتان کنترل میکنید").
  - Primary button: «تأیید و افزودن بهعنوان رایانهی من» (personal). For admins with `hosts.enroll`: secondary/primary choice «افزودن بهعنوان میزبان سازمانی» (organization). Deny button too.
  - Uses `withStepUp` (fresh-auth dialog) on approve/deny as needed (server requires recent auth for approve; deny requires only CSRF).
  - After success: success state with host name, explanation of next automatic steps (connection → inventory scan → Windows account ready after sign-in/step-up), links to `/computers` or `/admin/hosts`.
  - Handles expired/denied/already-approved/invalid states with friendly next steps.

### 5.3 Admin Hosts (`/admin/hosts`)

- Remove token dialog, PowerShell block, download-activation-script button and any `start-host-agent.ps1` text from web UI. Remove `enrollment-tokens` creation call from web.
- Header actions: refresh (icon) + «افزودن میزبان» (opens `AddComputerDialog` with admin variant).
- Toolbar: search (`q` debounced), count badge, pagination footer; page state resets on search change. Data from `/admin/hosts?page=&pageSize=12&q=`.
- Pending pairings panel (if any pending from `/admin/host-pairings`): compact card/list with computer name, hostname/OS, expiry, «تأیید سازمانی» (with `withStepUp`, calls admin approve) and «رد» buttons — shortens admin flow; auto-refresh every 10s while dialog/page visible? Keep simple: fetch once + refresh button; reload after actions.
- Host cards redesign:
  - Header: server icon, name, hostname · OS · version, badges: online/offline, maintenance, owner chip («سازمانی» or «شخصی: display name»), active sessions / inventory count / weight stat row.
  - RDP readiness badges (existing logic, polished labels: «RDP آماده» / «عامل Elevated» / «RemoteApp همگام» + cert fingerprint short + guidance).
  - Inventory line: «کشف خودکار: N برنامه · آخرین اسکن: ...» with inventory dialog (search + icons + AppIcon + version/publisher; refresh button).
  - Actions: «فهرست برنامهها» (outline), «بهروزرسانی وضعیت» (refresh RDP readiness, secondary), maintenance toggle, delete (confirm). Manual scan button removed from primary card; refresh inventory lives inside inventory dialog as secondary.
- Nav: remove «درخواستهای جفتسازی» from sidebar (page route now handled by pairing page or redirect); keep «حسابهای ویندوز» reachable from Hosts page link? Decide: remove both from nav; add a compact link/button on Hosts header or cards: «مدیریت حسابهای ویندوز» navigating to `/admin/windows-accounts` (page still exists for tests). Also session rows etc. unaffected.

### 5.4 Admin Applications

- Server pagination UI: `pageSize=20`, toolbar search + category filter (client sends q; category via API `category` query added? keep simple: server `q` search already matches name/category; add category chip filter with distinct categories endpoint? Avoid new API: use search + pagination; category filter optional). I'll add `category` query param support to API if cheap: `AND ($4::text IS NULL OR a.category=$4)` and return `categories`? Keep minimal: UI uses search + pagination; category column visible. Actually category filtering is a nice quick win; API can return categories list in response `categories: string[]`. Let's decide when editing. Keep q + pagination; filter by category adds small backend code. I'll likely include it.
- Table polish: icon, name + executable path, kind badge, category, host ("خودکار" or host name), assignments count, active sessions, enabled status, updated, actions (مدیریت، فعال/غیرفعال، حذف). Sticky-ish header styling consistent. Footer pagination with total.
- Keep «دسکتاپ جدید» quick action and existing creation payload.

### 5.5 Application Editor

- Replace host `<Select>` with `Combobox` listing hosts (organization + personal labels) with option «انتخاب خودکار (هر میزبان آماده)».
- Replace assignment add principal selectors with `Combobox` for users and groups (fetches existing `/admin/users?pageSize=...`? Check how editor currently loads users/groups; inspect file before editing). Ensure large lists searchable and loading states handled.
- General polish: consistent section cards, reduce duplicate hints; keep all existing API payloads/validation.

### 5.6 Other admin pages

- `AdminSessionsPage`: add `page` state, `pageSize=15` (or 20), pass `page` to path, reset page on status/search change; add `ListToolbar` + footer pagination + result count; status filter options «همه وضعیتها/در حال اجرا/...». Keep auto-refresh interval; when page changes reload.
- `UsersPage`: reuse toolbar/footer, polish dialog spacing, Windows accounts cell wraps cleanly (already testids `user-windows-*`). Add owner hint? Not needed.
- `AuditPage`: keep existing server pagination/search/filters; align styling with new toolbar/footer (already has). Maybe polish header.
- `GroupsPage`, `RolesPage`: add search input (client-side filter) when list length > 8 and consistent header/card; inspect first.
- `AdminWindowsAccountsPage`: host picker `Combobox` (searchable), account list search input, remove nav item, add back-link from Hosts.
- `OverviewPage`: less terminal-like eyebrow; ensure stats cards use consistent icon/tone; quick links to top tasks (Add host, New app, New user, Add computer?) reflect permissions. Keep heading «نمای کلی» (a11y test).
- `SecurityPage`, `SettingsPage`, `ReportsPage`, `MonitoringPage`, `IdentityProvidersPage`, `ProfilePage`: targeted polish where obvious (headers, searchable selects if any, spacing, consistent empty/loading). Don't rewrite functioning forms.
- `Global CSS` (find app CSS/tailwind tokens): refine card/table/toolbar classes, focus outline, page enter motion with reduced-motion; avoid breaking contrast (axe).

## 6. API/type changes summary

- `packages/shared`: add `HostPairingApproveSchema`? Keep schema in route (local zod) as existing route does. Add portal host types if needed (web local interfaces). Maybe export `HostInventorySchema` already in shared (used in gateway). No protocol changes needed except maybe none.
- `apps/api/src/routes/host-pairings.ts`: new user-scoped endpoints + shared approve logic.
- `apps/api/src/routes/portal-hosts.ts` + registration in `app.ts`.
- `apps/api/src/routes/hosts.ts`: search/owner fields + reuse inventory service.
- `apps/api/src/routes/auth.ts`: reauth triggers best-effort login sync.
- `apps/api/src/routes/admin-applications.ts`: optional `category` filter (if included).
- `apps/api/src/ws/gateway.ts`: auto inventory scan.
- `apps/api/src/services/host-inventory.ts`: new.
- `apps/api/src/services/windows-provisioning.ts`: ownership scoping.
- `apps/api/src/services/rdp-launch.ts`: ownership + own-host preference.
- Migration `029_personal_hosts.sql`.

## 7. Security review checklist

- Personal host approval: authenticated active user + CSRF + `requireRecentAuth`; audit includes actor + scope + hostId; pairing secret remains only in agent; public key validation unchanged; no cross-user hostname hijack; existing personal hosts cannot be re-paired by admins.
- Portal computer APIs filter `owner_user_id = auth.user.id AND org_id = auth.user.orgId`; no admin-level data in portal responses; inventory apps are just names/paths/versions (not secrets).
- Admin host list still requires `hosts.read`; management actions keep `hosts.enroll`; scans audited; deletion blocked with active sessions.
- Auto-scan runs on authenticated agent `hello` only; inventory validated and capped by shared schema; fails silently (not breaking connection) with audit best-effort.
- Launch authorization unchanged for app access; host ownership filter prevents using another user's computer; app pinned to foreign personal host denied.
- No credentials/passwords stored/logged; reauth sync uses in-memory password only; no PowerShell tokens in web UI.
- XSS: all UI strings rendered via React; pairing name/hostname from agent are untrusted text.

## 8. Verification plan

- Unit: `AppIcon` glyph mapping? (web component not unit-tested; covered by mock E2E), `Combobox` behaviors via Playwright a11y/mock test, `rdp-launch` ownership selection (integration), `windows-provisioning` ownership scope (integration).
- Integration tests (real Postgres):
  - personal pairing approval by regular user → host created with `owner_user_id`, appears in `/portal/computers`, hidden from another user, admin sees owner; approval requires step-up; organization scope forbidden for regular user; hostname conflict for another user's host; deny flow.
  - auto-scan on agent hello: FakeAgent connects → `/admin/hosts/:id/inventory` populated without manual scan; audit row present.
  - login/reauth provisions owner Windows account on personal host; not on other users' hosts; launch prefers own host and refuses another user's host.
  - `/admin/hosts` search (`q`) + pagination + owner fields.
- Existing test updates: `tests/integration/host-pairing.test.ts` approveUrl expectation (`/pair/:id`).
- Web mock Playwright: update/add spec for portal computers, pairing approval, admin hosts without PowerShell, combobox keyboard selection; keep `rdp-ironrdp-page` and `portal-multi-session` passing.
- `pnpm -r typecheck`, `pnpm --filter @netplus/web build`, targeted integration/unit tests, `pnpm e2e` mocked run (default; legacy skipped).
- Docs/state: update `docs/RDP_FOUNDATION_AUTOMATIC_ACCOUNTS.md`, `docs/RDP_IRONRDP.md`, `AGENTS.md` status paragraph, `.project-state` memory/next action; record honest residual (installers still ship PowerShell Start Menu shortcuts unless rebuilt with launcher; agent installer rebuild/clean-VM remains blocked).

## 9. Open items intentionally deferred

- Native GUI launcher replacing installer PowerShell shortcuts (requires installer toolchain rebuild + signing; tracked as follow-up unless completed).
- Sharing a personal host with other users.
- Auto-publishing discovered apps into the catalog.
