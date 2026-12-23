# Evidence — personal hosts + UX redesign (2026-12-21)

Environment: Windows 11 lab workspace, disposable PostgreSQL cluster on `127.0.0.1:55439`
(database `netplus_test` and `netplus_e2e`), disposable API on `127.0.0.1:18080` for the real-server
accessibility run. Existing demo API on `:8080` (old process/credentials) served only the built web
bundle for mocked Playwright.

## Typecheck / build

- `pnpm -r typecheck` → `apps/api`, `apps/host-agent`, `apps/web`: Done (no errors).
- `pnpm --filter @netplus/web build` → built in ~54s (1912 modules transformed; WASM 7.49 MB).

## Unit + integration tests (disposable Postgres 55439)

Command:

```
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55439/netplus_test npx vitest run \
  tests/unit/host-rdp.test.ts tests/unit/rdp-foundation-contracts.test.ts \
  tests/unit/windows-provisioning.test.ts tests/integration/personal-hosts.test.ts \
  tests/integration/host-pairing.test.ts tests/integration/host-discovery.test.ts \
  tests/integration/rdp-launch.test.ts tests/integration/windows-provisioning.test.ts --reporter=dot
```

Result: **8 test files passed, 28 tests passed** (86.65s). Includes:

- `tests/integration/personal-hosts.test.ts` (3):
  - portal user approves pairing as personal host (step-up required, organization scope denied,
    hostname ownership set), `/pair/<id>` link, owner receives auto-discovered inventory on agent
    connect (audit actor `agent`, trigger `host_connected`), other user gets 404/empty lists, admin
    list/search shows owner + scan time, step-up provisions owner Windows account on the personal
    host only, manual refresh + owner removal work;
  - hijacking/denied-pairing rules (`HOST_OWNED_BY_OTHER_USER`, `HOST_OWNED_BY_USER`,
    `PAIRING_NOT_PENDING`, denied poll 403);
  - launch preference for owner's ready personal host, other user's launch stays on the shared
    org host with no account on the personal host, app pinned to another user's personal host is
    refused (`503 NO_HOST_AVAILABLE`).
- `tests/integration/host-pairing.test.ts` (3): admin organization pairing still approves with
  fresh step-up, rejects wrong secret, replaces an existing organization host record; approve URL
  is now `/pair/<id>`.
- Existing RDP/windows-provisioning suites pass unchanged.

Earlier full failure (system PostgreSQL 5432 stalled, tests timed out) was not re-run there;
all runs above use the disposable `55439` cluster.

## Playwright (mocked control plane)

- `npx playwright test tests/e2e/ux-redesign.spec.ts --reporter=line` → **5 passed** (22.5s):
  1. portal `/computers` lists an owned computer, opens auto-discovered inventory with local search,
     triggers Windows-account preparation through the step-up dialog (reauth called once), and the
     add-computer dialog contains no PowerShell/agent-script text;
  2. `/pair/:id` approves a personal host after the `STEP_UP_REQUIRED` → reauth → retry flow
     (approve called twice, reauth once), organization option hidden for non-admin;
  3. admin `/admin/hosts` shows inline pending pairings with organization approval, ownership chips,
     auto-discovery timestamp, inventory dialog with discovered apps, and a PowerShell-free add
     dialog;
  4. `/admin/applications` server paginates (1–20 of 25 → 21–25 of 25), search resets to page 1
     with `q=RDP`, category filter sends `category=RDP`, clear filters resets to page 1;
  5. `/admin/applications/new` host selector is a keyboard-searchable combobox (typing filters,
     ArrowDown+Enter selects `LAB-PC`, Escape closes without changing selection).
- Existing mocked specs `rdp-ironrdp-page.spec.ts` + `portal-multi-session.spec.ts` → **8 passed**.
- Full default `npx playwright test` against `:8080`: 14 passed, 31 skipped; 5 gated
  accessibility/security specs failed only because the pre-existing demo server rejects logins
  (401, demo credentials changed) — they were re-run against the disposable API below.

## Real-server accessibility (WCAG 2.2 A/AA, axe)

Disposable API on `http://127.0.0.1:18080` backed by `netplus_e2e` (all 29 migrations applied,
seeded admin). Command:

```
E2E_BASE_URL=http://127.0.0.1:18080 E2E_ADMIN_EMAIL=admin@netplus.local \
E2E_ADMIN_PASSWORD=<disposable> E2E_A11Y_FULL=1 \
npx playwright test tests/e2e/accessibility.spec.ts tests/e2e/security-network-a11y.spec.ts --reporter=line
```

Result: **6 passed + 1 skipped** (55.8s; session keyboard capture test skipped by gate):

- login, admin overview dark/light, portal dark/light, mobile login/overview/portal, modal focus
  trap, supplemental route sweep: all **0 violations, 0 serious/critical**.
- Supplemental routes scanned (17): `/admin/users`, `/admin/groups`, `/admin/roles`,
  `/admin/applications`, `/admin/applications/new`, `/admin/hosts`, `/admin/windows-accounts`,
  `/admin/sessions`, `/admin/audit`, `/admin/security`, `/admin/reports`, `/admin/settings`,
  `/admin/monitoring`, `/computers`, `/sessions`, `/profile`,
  `/admin/sessions/00000000-0000-4000-8000-000000000000/observe`.
  Only the observe route reported 1 incomplete `color-contrast` (`.max-w-md > button`), not a
  violation.
- `security-network-a11y.spec.ts`: passed (0 serious/critical).

## Native launcher (installer sources)

- Compiled `installer/windows/launcher/NetPlusHostAgentLauncher.cs` with
  `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /target:winexe /out:.data\launcher-test\NetPlusHostAgent.exe /reference:System.Windows.Forms.dll /reference:System.Drawing.dll ...`
  → succeeded, output 18,944 bytes.
- `NetPlusHostAgent.exe --stop` → exit 0 (no running agent process tree to stop).
- Not verified: GUI enrollment dialog, actual `--autostart` launch with an installed payload,
  rebuilt installers/MSI on a clean VM. The existing installer binaries in `installer/windows/`
  were not rebuilt; those remain on the older PowerShell shortcuts until the release pipeline
  runs with the updated `build-installers.ps1`.
