# NetPlus Product Design & UX Research (2026-12-21)

Status: input to the 2026-12-21 UX simplification and personal-host redesign.
Scope: admin control plane, end-user portal, host enrollment/onboarding, scalable lists and searchable pickers.
Method: targeted desk research on public product documentation and design-system guidance (URLs in Sources), then a screen-by-screen audit of the current React/Vite web app and host-agent onboarding.

## 1. What the external evidence says

### 1.1 Navigation and task structure

- Complex applications should reduce clutter **without reducing capability**: primary tasks stay in the main flow; rarely used settings move to secondary surfaces (NN/g, *8 Design Guidelines for Complex Applications*).
- Progressive disclosure works only when the next action is obvious and the context stays visible. Hiding something is only an improvement if the user can still find it and act on it in one step.
- Search and filtering are different jobs: *search* finds records by query, *filters* narrow the visible dataset by known attributes. Use a single keyword field only when one free-form lookup is enough; add discrete filter controls when attributes are known (Infor Design System, *Search and Filter*).
- Carbon's search pattern: visible result counts (including zero results), useful placeholder text, debounce/loading feedback for remote data, and "no results" states that suggest a next step. Filters should show an active-state indicator and a single "clear all".

**Implication for NetPlus:** keep a dense, task-first admin IA. Remove duplicate or one-purpose operational pages from primary navigation and surface their actions in context (for example: approve pending host pairings directly where hosts are managed). Show "next action" CTAs in empty states rather than writing documentation paragraphs.

### 1.2 Data tables and scaling lists

- NN/g defines four table tasks: find records that fit criteria, compare data, view/edit a single row, and act on a row. A page that dumps every row with no search or pagination fails the first three as data grows.
- Carbon places search and table-level actions in a **table toolbar**, with pagination at the bottom of the table and the current page clearly marked. Sortable headers need `aria-sort`; rows need keyboard-reachable controls.
- Stable pagination beats infinite scroll for admin operations: page numbers are predictable, deep-linkable and bound memory/time per view. Inline "page X of Y" plus result count gives users confidence they are seeing everything.
- Filters must be visible when active and clearable in one click. Applying filters must reset to page 1 (otherwise the user lands on an empty page that looks like "no data").

**Implication for NetPlus:** every scalable admin list gets a consistent toolbar (search, optional filter, total count) and footer (count, page size, pagination). The server is the source of pagination; the UI must not silently fetch the first 100 rows. Applications, hosts, sessions, users and audit events are the critical lists. Groups, roles, pending pairings and host inventories get search or bounded lists where cheap.

### 1.3 Searchable pickers

- The W3C ARIA Authoring Practices *Combobox Pattern* and Carbon's *ComboBox* specify: a text input filtering a listbox, `aria-expanded`, `aria-controls`, `aria-activedescendant`, Arrow Up/Down to move the active option, Enter to select, Escape to close, and focus returning to the input.
- Native `<select>` is fine for small, fixed option sets (roles, status, theme). It stops working for dynamic/large sets (users in an organization, hosts, applications) because it cannot filter and becomes a long unlabelled scroll list.

**Implication for NetPlus:** keep the existing styled native `Select` for small enums. Add one reusable `Combobox`/`SearchableSelect` primitive (single and multi-select) and use it where option sets scale: assignment user/group pickers, host targeting in the application editor, and application filter pickers.

### 1.4 Onboarding and host enrollment in remote-access products

- **Splashtop** (Quick Setup Guide / OOBE article): users click *Add Computer* in the web portal and send/install a Streamer; first-run offers per-user "Login Streamer" vs team-managed "Default Deployment Streamer" vs admin-only deployment. The enrollment link carries the organization context; the user only signs in.
- **RustDesk** docs: the easiest path for teams is a custom client generator that bundles server settings, with script/MDM deployment reserved for fleet automation. Manual config is documented as the fallback, not the default.
- **AnyDesk** onboarding: download client → log into the web console → license/team shared. No command-line flags for normal users.
- **Identizen enrollment docs**: a modern self-enrollment pattern that fits NetPlus: a link/token opens a sheet naming the organization, the member identity and what the device will be able to do; the user explicitly confirms; if approval is required the portal shows a clear **pending approval** queue readable by admins/owner; the approver role is policy-bound (owner/admin vs self-service member); approval/denial is audited; links expire; a claimed enrollment that is never decided stays pending until expiry.
- **Remote-access baseline expectation:** the product is installed from an installer/Start Menu app. End users never type PowerShell commands to configure or start the agent. Server address and enrollment are either pre-baked or resolved through a browser approval step.

**Implication for NetPlus:** replace the admin token + PowerShell one-liner with a **one-click browser pairing flow** open to every portal account:
1. The agent (started from the installed app/Start Menu) opens a short-lived approval link in the browser.
2. The signed-in user sees exactly which computer is asking to join and approves it with a fresh step-up.
3. Approval is role-scoped: an admin with `hosts.enroll` can add it as an **organization host**; any active portal user can add it as **their own computer**.
4. Server state updates immediately; the agent connects; the host is online and the **application inventory scan starts automatically**.

### 1.5 Personal vs organization-managed hosts

- Splashtop explicitly separates login (individually managed) streamers from team-managed deployment streamers, with different visibility rules.
- Identizen distinguishes member self-enrollment from helpdesk/admin-issued enrollments in the audit channel.

**Implication for NetPlus:** add an explicit host owner (`owner_user_id`):
- Organization-owned hosts (`owner_user_id IS NULL`) behave as today: available to all authorized users via assignments and selected by the broker; Windows accounts are provisioned for every portal user.
- Personal hosts (`owner_user_id = user`) are visible and launchable only by their owner. The owner's Windows account is provisioned on them automatically on portal sign-in/password sync; other users' accounts are never created on them. Launch selection prefers the user's ready personal host and otherwise falls back to shared org hosts.
- Admins can still see all hosts for operations (maintenance, readiness, deletion) but cannot use someone else's personal host as a launch target.

### 1.6 Visual system and accessibility

- Calm enterprise density: one page title, one short description, one primary action, secondary actions in outline/ghost; content cards share radius/border/spacing. Status is always expressed with text, not color alone.
- App identity matters: recognizable application icons (or deterministic letter/glyph tiles when no icon exists) make catalogs scannable and reduce mis-clicks. Server-side icon extraction is best-effort; glyph mapping by app name/category gives a recognizable fallback (browser, terminal, notepad, calculator, explorer, chat, office, paint, media).
- WCAG 2.2 AA: visible focus, 24×24 px minimum target size, labelled search inputs, modal focus trap and focus restore, keyboard-operable combobox/listbox, `aria-current="page"` on navigation, reduced-motion respected. Existing NetPlus axe suite must stay green.

## 2. Current NetPlus audit

| Surface | Current state | Problem | Target |
| --- | --- | --- | --- |
| Hosts → Add host | Token dialog with copyable token, PowerShell one-liner and downloadable `.ps1`; token API + step-up | PowerShell-centric, admin-only, creates token secret the user must move manually, next step unclear | Guided pair flow: install/open Host Agent → agent opens `/pair/:id` → approve in browser (any portal user) with step-up. No tokens or scripts in UI. |
| Host pairing approval | `/admin/host-pairings/:id`, permission `hosts.enroll`, buried as a nav item | Portal users cannot enroll, admin must context-switch to nav page, page shows no next step | Unified `/pair/:id` page for any signed-in user; admins choose org vs personal; pending requests listed inline on Hosts/Computers pages. |
| Inventory discovery | Manual "اسکن برنامه‌ها" button; inventory in a modal; no icons | Extra step, stale inventory, unreachable on new hosts until admin acts | Automatic scan on host connect (`hello`) and after pairing connects; inventory persisted with timestamp + audit; inventory modal/list uses app icons and search. |
| Hosts list | Cards, fixed `?pageSize=100`, no search, no pagination, owner concept absent | Breaks with many hosts; no way to find a machine; personal hosts impossible | Server search (`q`) + pagination + count; cards show owner, status, auto-discovery time, RDP readiness; "Add computer" primary action. |
| Portal | App tiles + active sessions; no host self-service; technical hero copy | User cannot add their own PC or see its readiness; empty state tells them to ask an admin | Add "رایانه‌های من" (`/computers`): list owned hosts, live status, auto-discovered app count, CTA to add this computer, link to approval page. Portal keeps app tiles with clearer hierarchy. |
| Applications | `pageSize=100` fixed; search exists; no pagination; row icon exists | Unbounded list, no page control | Toolbar + pagination (server `meta`), category filter, row icon, owner/pinned host label. |
| Sessions | `pageSize=50` fixed; status filter + search exist; no pagination UI | Older sessions unreachable | Pagination control + count + filter reset to page 1. |
| Windows accounts | Host `<select>`, table of accounts, no search/pagination, reachable as separate nav item | Duplicate of host detail, long account list unscannable | Keep route/function, remove from primary nav (link from Hosts); add search/filter for accounts; show effective status. |
| Application editor | 14 native selects; assignments add-user/group via plain selects; host picker plain select | Long user/group/host lists are hard to pick from | Searchable combobox for user/group assignment pickers and host target; keep native selects for small enums. |
| Admin navigation | 4 groups, 15 destinations incl. pairing page and windows accounts; dormant pages only via routes | Feels heavy; duplicate host concepts; pairing page is no longer a destination | 4 groups, 13 destinations: pairing and windows accounts removed from the primary nav (pairing is inline on Hosts and handled at `/pair/:id`; Windows accounts is linked from Hosts). |
| Lists without scaling | Groups/roles are small; host inventory dialog unbounded | Mostly acceptable; ensure search on inventory and pending pairings | Search input on inventory modal; pending pairings bounded. |
| Portal copy / visual | Technical eyebrows ("CONTROL PLANE", "SESSION GATEWAY"), mixed Persian/English badges, large empty hero | Reads like a lab console rather than a polished product | Plain Persian-first copy, calmer hero, consistent badges/cards, clear primary "اتصال" actions, status chips with dots. |
| App icons | `AppIcon` shows server icon or first letter; desktop gets laptop glyph | Letter tiles are not recognizable for common apps; inventory has no icon at all | Extend `AppIcon` glyph mapping (chafa/name/category heuristics) + use it in inventory, session rows, editor assignments, portal. |

## 3. Design principles for the redesign

1. **One obvious next step.** Every empty state, pending state and success state names the next action with a button.
2. **No terminal in the customer journey.** Web surfaces never ask users to copy tokens or run PowerShell. The installed Host Agent and the browser approval page are the whole enrollment story. Known privilege/elevation and isolation limits are stated plainly where they affect capability.
3. **Same flow for admins and users.** One approval page, role-scoped outcomes, same audit trail and step-up requirement.
4. **Automation over buttons.** Host connect auto-reconciles RDP state, Windows accounts and app inventory. Manual refresh remains available as secondary recovery.
5. **Lists scale by default.** Server-driven search + pagination + counts for every list that can grow; filters reset page; active filters are visible and clearable.
6. **Small pickers stay native; big pickers search.** One accessible combobox primitive for dynamic sets.
7. **Personal data stays personal.** A user-owned computer is only usable by its owner; admin visibility is operational only.
8. **Honest by construction.** Capability badges show real reported state (`managementElevated`, `remoteAppSyncOk`, inventory `scannedAt`); no fake success states.

## 4. Target measurements

| Journey | Before | After |
| --- | --- | --- |
| Admin adds a host | Create token (step-up) → copy token → run downloaded PowerShell script / one-liner on target → wait → manually click scan | Install/open Host Agent on target → agent opens `/pair/:id` → approve (step-up if needed) → host online → inventory scanned automatically |
| Portal user adds own computer | Not possible | Portal → «رایانه‌های من» → «افزودن این رایانه» → approve on `/pair/:id` → host owned by user; inventory auto-scanned; Windows account provisioned on next sign-in/step-up; launch prefers own ready host |
| Find an app among 500 | Unbounded list (first 100) | Search + category filter + pagination with count |
| Find an old session | Filter/search first 50 only | Search/filter + pagination across all sessions |
| Assign app to one of 300 users | Scroll native select | Type to filter in combobox |

## 5. Sources

- Nielsen Norman Group, *8 Design Guidelines for Complex Applications* — https://www.nngroup.com/articles/complex-application-design/
- Nielsen Norman Group, data tables guidance (as summarized in https://www.nngroup.com/articles/data-tables/ and secondary summaries)
- Infor Design System, *Search and Filter* — https://design.infor.com/patterns/interactions/search-and-filter/
- Carbon Design System, *Data table* guidelines — https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines
- Carbon Design System, *Data table* accessibility — https://www.carbondesignsystem.com/building-blocks/core/components/data-table/accessibility
- Carbon Design System, *Search* pattern — https://www.carbondesignsystem.com/building-blocks/core/patterns/search
- Carbon Design System, *Dropdown* accessibility / ComboBox — https://www.carbondesignsystem.com/building-blocks/core/components/dropdown/accessibility
- Carbon Design System, *Filtering* pattern — https://www.carbondesignsystem.com/building-blocks/core/patterns/filtering
- W3C WAI-ARIA Authoring Practices, *Combobox Pattern* — https://www.w3.org/WAI/ARIA/apg/patterns/combobox/
- Splashtop, *Remote Access Quick Setup Guide* — https://www.splashtop.com/resources/quick-setup-guide
- Splashtop Support, *OOBE Instruction* — https://support.splashtopbusiness.splashtop.com/hc/en-us/articles/4415563080091-OOBE-Instruction
- RustDesk Documentation, *Client Deployment* — https://rustdesk.com/docs/en/self-host/client-deployment/
- RustDesk Documentation, *Client Configuration* — https://rustdesk.com/docs/en/self-host/client-configuration/
- AnyDesk, *Your AnyDesk Onboarding* — https://anydesk.com/en/onboarding
- Identizen documentation, *Enrolling phones and managing the fleet* — https://docs.identizen.com/enterprise/enrollment/
