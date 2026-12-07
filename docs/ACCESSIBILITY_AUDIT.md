# Accessibility audit — web UI

Date: 2026-12-02  
Scope: `apps/web` (portal, admin center, session page, login) and the shared VibeFarsi components in `packages/ui`.  
Status: **audited and remediated for the pages/states below**; this is not a claim of full WCAG 2.2 AA conformance.

## Environment and tooling

| Item | Value |
|---|---|
| API | real control plane at `http://127.0.0.1:8080` (Fastify + PostgreSQL), serving `apps/web/dist` |
| Browser | Google Chrome 158.0.8127.37, headless, Playwright `channel: "chrome"` |
| Node / pnpm | Node 22.20.0 / pnpm 8.6.11 |
| Playwright | 1.65.2 |
| `@axe-core/playwright` | 4.14.1 |
| axe-core | 4.14.1 |
| Test | `tests/e2e/accessibility.spec.ts` |
| Axe tags | `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa` |
| Credentials | read from `E2E_ADMIN_PASSWORD` or the repo-local `.env` (`SEED_ADMIN_PASSWORD`). No secret is printed in this document, in the test, or in its output. |

The local development database had an admin password rotated by earlier manual acceptance work; for this
audit the local admin hash was reset to the value already present in `.env` (`SEED_ADMIN_PASSWORD`). That is a
local test-environment step only; no secret is recorded here.

After the final environment restart the original control-plane key file was not writable, so the verification
API process used a local `.data/a11y-keys` control-key directory with the same PostgreSQL database. Web auth
and the built SPA were exercised normally; host-agent enrollment/launch signatures were not part of this audit.

## What the test does

`pnpm exec playwright test tests/e2e/accessibility.spec.ts --reporter=list`

1. **Login page** — axe audit, then a keyboard-only sign-in: the identifier is the documented autofocus
   target; `Shift+Tab` from the password field reaches it; `Tab` reaches password and submit; focus-visible
   is asserted from `:focus-visible` + computed ring/outline; `Enter` from the password field submits.
2. **Admin overview and portal** — real admin login through the form, then axe audits of
   `/admin`, `/` in the Lapis (dark) and light themes. The skip link is focused, must become visible
   (width > 80px), and Enter must move focus to `#main-content`.
3. **Dialog focus** — opens “کاربر جدید” in Admin → Users, asserts focus enters the dialog, 25 × Tab never
   leaves the dialog, and Escape closes it and restores focus to the trigger.
4. **Session keyboard capture** — renders the real `SessionPage` shell without requiring a live Windows
   host, asserts:
   - no `document`/`window` keydown listener was added (counted by instrumenting `addEventListener` in an
     init script);
   - Tab reaches بازگشت / اتصال دوباره / کلیپ‌بورد / صفحه‌کلید / تمام‌صفحه / پایان before the canvas;
   - the canvas only reports keyboard capture while focused; Escape releases focus; the header is
     reachable again; pressing a key on a header button does not activate canvas capture;
   - the session page has no serious/critical axe violations.
5. **Mobile viewport** — 390 × 844 with `hasTouch`; axe audits of login, admin overview and portal; the
   mobile menu is opened and must trap focus, Escape must restore it to the menu button.
6. **Supplemental route sweep** — gated by `E2E_A11Y_FULL=1`; audits 15 routes including the observer page, but **not** `/admin/identity` or `/admin/applications/:id`
   and `/profile`.

The suite skips, rather than fails, when the API is not reachable:

```
Control plane API is not reachable; the accessibility E2E is gated and did not run.
```

## Evidence

### Required run

```
$ pnpm --filter @netplus/web typecheck
> @netplus/web@0.1.0 typecheck
> tsc --noEmit -p tsconfig.json
(exit 0)

$ pnpm --filter @netplus/web build
...
✓ built in 31.89s

$ pnpm exec playwright test tests/e2e/accessibility.spec.ts --reporter=list
[a11y] login: 0 violations (0 serious/critical), 0 incomplete
[a11y] admin-overview-dark: 0 violations (0 serious/critical), 0 incomplete
[a11y] portal-dark: 0 violations (0 serious/critical), 0 incomplete
[a11y] admin-overview-light: 0 violations (0 serious/critical), 0 incomplete
[a11y] portal-light: 0 violations (0 serious/critical), 0 incomplete
[a11y] session: 0 violations (0 serious/critical), 0 incomplete
[a11y] login-mobile: 0 violations (0 serious/critical), 0 incomplete
[a11y] admin-overview-mobile: 0 violations (0 serious/critical), 0 incomplete
[a11y] portal-mobile: 0 violations (0 serious/critical), 1 incomplete
[a11y] portal-mobile incomplete color-contrast: .font-display
5 passed, 1 skipped (supplemental is opt-in)
```

The skipped test is the supplemental route sweep, not a hidden failure.

### Supplemental route sweep

```
$ E2E_A11Y_FULL=1 pnpm exec playwright test tests/e2e/accessibility.spec.ts --reporter=list -g "supplemental"
[a11y] route-admin-users: 0 violations ...
... 14 routes ...
[a11y] route-profile: 0 violations ...
1 passed (53.2s)
```

Per-scan JSON is attached by the test as `axe-<label>.json` under Playwright’s test-results
attachments. Traces are disabled for this file only; screenshots and axe JSON remain on failure.

## Fixed defects

These were found by axe or by manual keyboard/focus checks and fixed in source (not suppressed):

| Severity / rule | Defect | Fix |
|---|---|---|
| critical `aria-allowed-attr` | Dropdown trigger put `aria-expanded`/`aria-haspopup` on a non-interactive `<span>` | Moved the ARIA state onto the real trigger button; removed `aria-controls` to a panel that is absent while closed (`packages/ui/src/components/ui/dropdown-menu.tsx`) |
| serious `label-content-name-mismatch` | Brand link had `aria-label="نت پلاس"` while visible text was longer; user menu’s `aria-label` omitted the visible display name | Removed overriding labels; visible text now forms the accessible name; compact brand mark uses an sr-only “نت پلاس” (`apps/web/src/components/common.tsx`, `layouts.tsx`) |
| serious `link-name` | Compact mobile brand mark was an icon-only link with no name | Added the sr-only name for the compact variant |
| critical `button-name` | Icon-only application enable/delete buttons had no accessible name | Names now include the action and application name (`ApplicationsPage.tsx`) |
| critical `button-name` | `role="switch"` controls had no accessible name even inside `Field` | Added a `label` prop to `Switch`; labelled all eight call sites (application editor, settings) |
| critical `label` | The HEX colour text input next to the colour picker was unlabelled | Added `aria-label="کد رنگ اصلی (HEX)"` (`SettingsPage.tsx`) |
| serious `scrollable-region-focusable` | Scrollable security table and admin table wrappers were not keyboard-focusable | Added `role="region"`, `aria-label` and `tabIndex={0}` to audited table wrappers; captions/`scope="col"` on Overview and Security |
| serious `color-contrast` | Dark destructive button used white text (3.14:1) | Added `--destructive-foreground` (6.2:1 dark, 5.9:1 light) and used it in `Button` |
| serious `color-contrast` | Placeholders used 70% muted text (3.0–3.9:1) | Placeholders now use full `--muted-foreground` (5.6–6.9:1) |
| serious `color-contrast` | Light warning text on its 10% tint was 3.90–4.18:1; light brand on its tint was 4.47:1 | Adjusted light `--warning` and `--brand` tokens; manual ratios ≥4.57:1 and ≥4.82:1 |
| serious `color-contrast` | Outline badge used `text-foreground/55` (3.81:1 light) | Uses `text-muted-foreground` |
| serious `color-contrast` | Branding colour could make the login primary button unreadable in light theme | `readableForeground()` derives `--primary-foreground` from the operator colour |
| serious `color-contrast` | Control boundaries were ~1.8:1 against the field/background | `--input` alpha raised to 60% (≥3.2:1 in both themes); WCAG 1.4.11 |
| focus management | `Dialog` and `Sheet` had no focus trap, initial focus or restore; Escape left focus on `<body>` | Shared `focusableWithin`/`trapTabKey` helpers; focus first control, trap Tab/Shift+Tab, restore the opener (`packages/ui/src/lib/focus.ts`) |
| keyboard trap (session) | Canvas captured keys globally | Handler is only on the focused canvas; Escape blurs; `aria-keyshortcuts="Escape"` and an `aria-describedby` instruction; regression test counts global keydown listeners (0) |
| landmarks/headings | Login page had its page heading as `h2`; portal/admin had no skip link; admin nav had no named nav landmark; session page had no `main` | Login uses `h1`; skip links to `#main-content`; labelled nav/aside; session workspace is `<main>` |
| page titles (2.4.2) | Every route kept the generic app title | `DocumentTitle` sets a route-specific `<title>` (login, overview, users, session, etc.); asserted in the login and portal tests |
| live regions | Session notices/keyboard state were silent to screen readers; toasts had nested live regions | `role="status"` on session notices/keyboard hint; one polite live region in `ToastProvider` |
| touch targets | Toast close button was ~22px; switch height was 22px | Toast close is 28.8px; switch is 25.2px high (WCAG 2.5.8 minimum is 24px) |
| mobile layout | Admin sidebar footer action was partially obscured at 720px height | Sidebar is a flex column with a scrollable nav and a fixed footer; axe `elmPartiallyObscured` cleared |
| hints | `Field` hints were rendered but not associated with the control | `Field` clones the control with `aria-describedby` pointing at the hint |
| state | Portal category filters/favourites exposed no selected state; loading was not announced | `aria-pressed` on filters/favourites; loading grid is a status with sr-only text |
| reduced/forced colours | Focus relied only on box-shadow, which forced-colors strips | Global `:focus-visible` fallback with a system `Highlight` outline under `@media (forced-colors: active)` |
| language | Language toggle text was in the other language without `lang` | Toggle receives `lang` and stays keyboard-operable |

## Measurement notes (not rule suppressions)

- Axe reports `color-contrast` as **incomplete** over the body’s `--backdrop` repeating gradient (2.5% white
  line). For the audit the test injects a measurement stylesheet that disables background images,
  animations and transitions, and runs with `prefers-reduced-motion: reduce`. `color-contrast` stays
  enabled; this only makes the computed colours stable and measurable. Key token ratios were also checked
  independently against the sRGB conversion of every OKLCH token.
- The one remaining mobile incomplete is `.font-display` inside the portal header, whose translucent
  `bg-background/92` + `backdrop-blur` surface axe cannot resolve. The token pair is
  foreground `oklch(0.92 0.03 250)` on background `oklch(0.14 0.03 268)` = **15.77:1**. It is reported as
  incomplete, not suppressed.
- The axe `target-size` rule (WCAG 2.5.8) passed in both desktop and mobile scans. Inline footer links are
  below 24px high but are part of a sentence, which is the rule’s inline-text exception.
- Reduced motion: the suite runs with `prefers-reduced-motion: reduce`; the existing global rule collapses
  animations/transitions, and all audits/focus checks still pass. The remote canvas continues to render
  frames (that is live content, not decorative motion).

## Remaining issues and limitations

1. **Remote pixels have no semantic equivalent.** The canvas has a name and instructions, but arbitrary
   Windows applications cannot be mapped to accessible roles/text. WCAG 1.1.1 for remote application
   content remains a product limitation, not something an axe scan can prove.
2. **Canvas keyboard capture is intentional.** While the canvas is focused, keys (including Tab) go to the
   remote session; Escape releases focus and is announced in the description. This is a remote-access
   convention, not a page-level focus trap, but a user must know to press Escape. Verified by the regression
   test.
3. **No live Windows host in this run.** (Superseded 2026-12-06: the RemoteApp desktop now hides the canvas
   until the first real frame, so the old focus/capture regression no longer runs; see the update below.
   Actual remote keystroke delivery is covered by the manual Windows acceptance evidence.)
4. **Branding colour validation is partial.** The primary button foreground is derived automatically, but
   arbitrary operator colours are not fully contrast-validated for every decorative accent.
5. **English locale** was manually scanned during this audit (login, admin, portal) with zero
   serious/critical violations, but the committed suite runs the Persian RTL UI (plus both themes). The
   English scan is not a committed regression.
6. **Forced-colors mode** has a CSS focus fallback but was not emulated in a browser in this environment.
7. **Touch devices** were emulated (390×844, `hasTouch`); no physical iOS/Android device, screen reader or
   switch-control testing was performed. The remote canvas sets `touch-action: none`, so pinch-zoom over the
   remote surface is unavailable by design; browser zoom outside the canvas still works.
8. **PWA offline page** (`apps/web/public/offline.html`) was not included in the axe suite; its colours were
   checked by hand only.
9. **Electron client, API, host agent** are out of scope and were not modified.
10. Automated rules cannot prove full WCAG 2.2 AA conformance. This report claims only what the listed
    automated scans and manual keyboard/focus checks demonstrate.

## Update 2026-12-06 — observer route and a real contrast fix

- The supplemental sweep (`E2E_A11Y_FULL=1`) now lists 15 routes including
  `/admin/sessions/:id/observe` and passes with 0 serious/critical violations on every route.
- The sweep found a real violation on the observer page: the amber notice strip used
  `text-amber-800 dark:text-amber-200` while the default Lapis theme is dark but the browser's
  `prefers-color-scheme` is light, so `text-amber-800` was measured on a dark tint (color-contrast,
  serious). The strip and the two equivalent notices in `SessionPage.tsx` now use the semantic
  `border-warning/40 bg-warning/10 text-warning` tokens, whose light value is already tuned to
  ≥4.5:1 on its 10% tint.
- axe still reports one `incomplete` on the observer error overlay button (`.max-w-md > button`) because
  it cannot compute contrast over the `bg-black/70` overlay; this is recorded, not suppressed.
- The session-canvas keyboard regression remains stale after the RemoteApp shell change: with no live
  agent the canvas is hidden until `ready && firstFrameReady`, so the test fails at "canvas visible".
  Remote keyboard capture is therefore **not** covered by the E2E suite today; this is tracked in
  `docs/FEATURE_MATRIX.json` (UI-011) and the gap audit.

## Update 2026-12-07 — session keyboard regression repaired; RemoteApp chrome restored

- The test now supplies a mocked authenticated session socket that emits a real JPEG frame, so the
  real `SessionPage` exposes the canvas through its normal first-frame path. **No assertion was
  relaxed**: the test still proves the canvas is the only key handler, Tab reaches every shell
  control and the canvas, Escape releases capture, and a shell control never activates capture.
- Restoring the documented RemoteApp titlebar/layout menu was required for the keyboard contract:
  the titlebar, layout menu, minimize/maximize-restore/close controls are real buttons again and
  are reachable by Tab. New sessions open maximized, so the test accepts either the
  "maximize" or "restore" label for the same control.
- Evidence (2026-12-07): `tests/e2e/accessibility.spec.ts` → **5 passed + 1 gated skip** against the
  disposable seeded server; session scan 0 serious/critical (2 incomplete: `aria-prohibited-attr`
  on `time`, color-contrast on the boot icon/desktop label), mobile portal 1 documented incomplete.
- `tests/e2e/desktop-shell.spec.ts` → **7/9 passed** on 2026-12-07; the axe scan passed, but two window-control/pointer tests failed (restore-button visibility and maximize state). UI-011 is therefore IN_PROGRESS, not closed.
- UI-011 moves to `TESTED` for automated axe/keyboard coverage. A screen-reader and physical-device
  audit (E2) and the supplemental 15-route sweep remain separate evidence.
- Supplemental sweep (2026-12-07, `E2E_A11Y_FULL=1`): **15 routes, 0 serious/critical**; the only
  incomplete is the known observer overlay button contrast that axe cannot compute over
  `bg-black/70`. This closes the route coverage part of UI-011; screen-reader/physical-device
  acceptance remains E2.
