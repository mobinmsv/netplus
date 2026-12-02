# UI accessibility report

Date: 2026-12-02  
Status: **INCOMPLETE** — Playwright + axe-core/mobile WCAG 2.2 A/AA suite passed **5 tests, 1 skipped** at 19:40 with **0 serious/critical violations** on login, admin overview and portal (dark/light, desktop + mobile), dialog focus trap and canvas keyboard capture. One mobile color-contrast "incomplete" on `.font-display` was manually checked. Screen-reader/physical-device testing and the supplemental admin-route sweep remain.

## Implemented

- Document `lang` and `dir` switch for fa/en; RTL is default.
- Semantic landmarks: header/nav/main/footer, headings, tables with headers, forms with labels.
- VibeFarsi components provide visible focus rings (`ring` token), keyboard-operable dialogs (Escape, focus restore), checkbox/switch roles, and tooltip `aria-describedby`.
- Buttons with icons have Persian `aria-label`s in the main flows.
- Form fields use labels, `aria-invalid` on errors, and inline error copy rather than toast-only failures.
- Destructive confirmations use alert-dialog semantics; session termination is explicit.
- `prefers-reduced-motion: reduce` disables animations/transitions.
- Remote canvas has an aria-label; keyboard events are captured only in the session workspace.
- Persian digits and Jalali dates are used in the interface.
- Logical CSS properties are used; remote surface is not mirrored.

## Not verified / gaps

- Axe suite passed 5/1 with 0 serious/critical violations; the supplemental admin-route sweep is skipped. No Lighthouse or screen-reader audit.
- No screen-reader (NVDA/JAWS/VoiceOver) pass.
- Axe reported one mobile color-contrast "incomplete" on `.font-display`, manually checked. Muted-text contrast across both themes is not formally measured; `text-muted-foreground` may be low-contrast in some themes.
- Mobile touch target size (44px) and 360–390px layouts not device-tested.
- Session canvas mouse/keyboard-only interactions are not fully accessible to keyboard-only users; there is no screen-reader equivalent of remote content (inherent to remote desktop; document it).
- Dialog focus trapping is covered by the axe E2E; the custom mobile Sheet and nested dialogs are not formally tested.
- Error summary/focus management on long forms (application editor) not automated.
- No automated accessibility tests in CI.
- RTL/LTR mixed-string isolation needs review in dynamic data tables.

## Priority actions

1. Extend the axe suite to every admin route and the live session shell; resolve the skipped supplemental sweep.
2. Manual keyboard-only pass of every admin flow; ensure focus order and Escape behavior.
3. Measure contrast for both themes and fix muted text where needed.
4. Device-test 360/390/768/1024/1440 widths; verify touch targets and virtual keyboard.
5. Add a `@media (prefers-contrast: more)` pass and visible focus in high-contrast mode.
6. Document the accessibility boundary of remote pixels and provide session alternatives where possible.
7. Complete English translations for all admin copy.

Until then, do not claim WCAG compliance.
