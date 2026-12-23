# Product design, UX and visual review (2026-12-23)

Scope: sign-in, user portal, personal computers, admin overview, monitoring and shared
patterns (navigation, forms, tables, empty/loading/error states) in dark (Lapis) and
light themes, desktop and mobile widths.

## Review findings

1. **Micro-typography was hard to read.** 164 arbitrary sizes of 9–13 px were used
   across 29 TSX files, including Persian labels and table cells. The Tailwind type
   scale was also below a comfortable Persian reading size.
2. **The product spoke in implementation language.** The sign-in hero used a terminal
   icon and `REMOTEACCESS ENTERPRISE / v0.1.0`; the 404 page exposed `HTTP 404 / NOT
   FOUND`; the portal used policy jargon; monitoring displayed raw capability keys
   (`websocketFrameTransport`) and `RDP: آماده`/`Elevated` labels.
3. **The sign-in screen had no way to verify a typed password**, and its footer linked
   to `/docs/security` and `/docs/support` routes that do not exist in the product.
4. **The portal lacked guidance for a first-time or low-literacy user.** The hero was
   a technical paragraph; there was no short “what to do next” path and the empty state
   was a single sentence.
5. **Admin and portal states were generic.** Loading was a lone spinner, errors were a
   small generic box, and stat cards had no iconography or visual hierarchy.
6. **The footer claimed “control service active” unconditionally**, which is not backed
   by a health check.
7. **Monitoring could always fail in a browser on the LAN** (`/metrics` is loopback-only
   unless `METRICS_TOKEN` is set) and the page called a non-existent `/api/v1/health`
   endpoint. Fixed separately in `apps/api/src/routes/system.ts` and
   `apps/web/src/pages/admin/MonitoringPage.tsx` with a role/permission-checked metrics
   endpoint and an API-prefixed health route.
8. **The MFA-disable flow used `window.prompt()`**, breaking keyboard/focus styling and
   screen-reader context; it is now an in-dialog 6-digit field with inline error.
9. **Dark/light and RTL basics were sound**, so the existing VibeFarsi token system,
   logical CSS, themes, Jalali dates and Persian digits were preserved rather than
   replaced.

## Design direction implemented: “calm, legible workspace”

- **Readable scale:** a single 4px spacing grid (`--spacing: 0.25rem`); Tailwind type
  scale raised to 13/15/17px for xs/sm/base with Persian-friendly line heights; all
  `text-[9px]`–`text-[13px]` uses replaced with the shared scale; inputs are 44px tall;
  buttons remain at least 36px high with visible focus rings and press states.
- **Calm surfaces:** token-only background composed of the existing subtle pattern plus
  two restrained primary/brand radial washes (fixed, both themes); headings use
  `text-wrap: balance`, paragraphs `pretty`; no raw hex colours added to UI code.
- **Sign-in:** custom NetPlus brand glyph (no terminal icon), plain Persian/English
  value proposition, three short benefit lines, password visibility toggle with
  `aria-pressed`, inline alert with icon, keyboard order updated in E2E, and dead
  footer links removed. Branding overrides from the admin settings still win.
- **Portal:** welcoming hero with Jalali date and one-sentence purpose; a collapsible
  quick-start guide with three plain steps; searchable app toolbar with a clear-search
  button; simpler app/desktop/session cards with readable descriptions, user-facing
  policy chips, larger launch controls and preserved test IDs; active-session rows use
  clear metadata and icon buttons; honest empty state and link to “My computers”.
- **Personal computers:** better empty-state layout with numbered getting-started
  steps; larger computer cards with metric tiles, plain-language readiness labels
  («دسکتاپ: آماده»، «دسترسی مدیر: فعال»، «برنامه‌ها: همگام») and a clear next-action callout for
  Windows-account sync.
- **Admin overview & monitoring:** icon-bearing stat cards, larger headings, friendlier
  descriptions, capability names mapped to Persian human labels (technical key remains
  in `title`), metrics panel explains who the raw output is for, focusable scroll
  region (`role="region"`), retry action for metrics errors, and a 20-second refresh
  hint.
- **Shared components:** `BrandGlyph`/`BrandMark`, `BrandingLogo` using the localized
  tagline, skeleton-shaped `LoadingPanel`, friendly `ErrorPanel` with recovery hint,
  icon-medallion `EmptyPanel`, and upgraded `StatCard`.
- **Navigation:** localized language label (not “EN/FA” cryptic text), accessible name
  matching visible text, larger 44px sheet targets, active sidebar item with a brand
  start-border and `aria-current="page"` (already provided by `SidebarItem`).
- **Profile:** MFA disable now uses an accessible dialog field instead of `window.prompt`;
  password-change error has `role="alert"`.
- **Accessibility/literacy:** keep one primary action per area, Persian digits, LTR
  isolation for identifiers, skip links, labelled icon buttons, reduced-motion support,
  and plain-language recovery/help copy.

## Verification

- `pnpm -r typecheck` — pass.
- `pnpm --filter @netplus/web build` — pass.
- `tests/unit/install-server-script.test.ts` + update unit tests (43 tests) — pass.
- New `tests/e2e/ux-design.spec.ts` (2 mocked tests) + existing mocked suites
  `monitoring.spec.ts`, `ux-redesign.spec.ts`, `rdp-ironrdp-page.spec.ts`,
  `portal-multi-session.spec.ts` — **16 passed** against the built frontend preview.
- Real-server axe/WCAG 2.2 AA E2E on a disposable PostgreSQL + API:
  `accessibility.spec.ts` + `security-network-a11y.spec.ts` — **6 passed + 1 gated
  skip**; 17 admin/portal routes scanned with **0 serious/critical violations**
  (remaining axe “incomplete” items are gradient/alpha contrast checks; no
  blocking violations). Login keyboard flow with password toggle passes; mobile menu
  focus trap passes. Log `.data/e2e-a11y-design5.log`.
- Monitoring fix integration test `tests/integration/monitoring.test.ts` — **2 passed**
  (health alias + authenticated, permission-checked metrics text endpoint; anonymous
  401 / unprivileged 403).
- Full `pnpm test` on a disposable PostgreSQL cluster: **980 passed + 12 skipped**
  across 132 files; 3 integration suites at the end failed on environment timeouts
  (`host-binding`, `personal-hosts`, `rdp-launch`: 180 s hook timeout / `ETIMEDOUT`
  after the temporary cluster became unreachable near minute 17). Re-running those
  three files alone on a fresh disposable PostgreSQL cluster passed **9/9**
  (`.data/integration-3-retry.log`). A single all-green full run is still pending.
- Visual review performed on built preview screenshots at 1440×950 and 390×844 in
  dark/light themes (mocked data; not production evidence).
- Deployed live on the existing global beta.2 host via the rebuilt **unsigned** Beta
  Setup (`INSTALL_EXIT=0`): API/web hashes match workspace/release,
  `SESSION_SECRET` hash preserved, migrations 0 applied/29 skipped, `NetPlusAPI` and
  `NetPlusPostgres` Running, `/health` 200, `/api/v1/health` 200,
  `/api/v1/admin/monitoring/metrics` 401 without session, `/metrics` 200 on loopback.
  The installer portal-health warning still appears on this multi-address host
  (PowerShell `Invoke-WebRequest`); firewall ordering fix is verified in the log and
  LAN access works with `curl`.

## Honest limits

- English copy remains partial across some admin pages (pre-existing limitation);
  new shared strings were added in both dictionaries.
- Focus/contrast incomplete items from axe should continue to be reviewed manually on
  physical devices; no screen-reader or physical-device audit was performed here.
- The redesign does not change backend capabilities or unlock RDP/WebRTC/printing;
  the existing capability honesty and limitations remain.
