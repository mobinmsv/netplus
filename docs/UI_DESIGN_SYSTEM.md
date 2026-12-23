# UI design system

NetPlus uses **VibeFarsi** as its primary UI system. Components were fetched from the official MCP (`https://vibefarsi.ir/mcp`) with `get_design_rules`, `get_theme`, `search_registry`, `get_component` and scaffold guidance, then vendored under `packages/ui/src`. Provenance: `docs/UI_COMPONENT_INVENTORY.md`.

## Design direction (2026-12-23)

**Calm, legible workspace.** Enterprise controls with a quiet visual voice:

- Persian-first, RTL by default; English is an LTR alternative. `<html lang/dir>` is updated at runtime; layout uses logical properties (`ms/me`, `ps/pe`, `start/end`).
- Lapis is the default design language: deep indigo surfaces, lapis-blue primary action, amber brand accent, one-pixel borders, restrained radii, short motion.
- A light token set preserves the same hierarchy for daylight/office use.
- One readable type scale: 13px `xs`, 15px `sm`, 17px `base` with Persian-friendly line heights (1.65–1.8); no arbitrary 9–12px display text in product surfaces. Body copy stays around 65 characters; headings use `text-wrap: balance`.
- Spacing sits on a 4px grid (`--spacing: 0.25rem`). Inputs are 44px tall; controls keep visible focus rings and press feedback.
- Headings are plain language. Technical identifiers (paths, IPs, commands, versions) remain LTR/Latin; no terminal-style English eyebrows in customer journeys.
- Status is text + icon/dot, never colour alone. Primary action per area is obvious; empty/error/loading states suggest the next step.
- Remote pixels are rendered in a dedicated LTR canvas; they are never mirrored for RTL.
- Visible digits are Persian in Persian mode; Jalali dates via the registry helper.
- Motion is 120–250 ms and respects `prefers-reduced-motion`.
- No arbitrary palette/fonts/radii in components; everything maps to CSS tokens.

## Tokens (`packages/ui/src/styles/theme.css`)

- Colors: `background, foreground, card, popover, primary, secondary, muted, accent, destructive, success, warning, border, input, ring, brand, field`.
- Shape: `--radius`, `--shape-control/field/surface/overlay`.
- Lines: `--line`, `--line-field` (solid in both themes).
- Depth: `--depth-control/field/surface/overlay`, press transform.
- Motion: `--motion`, `--motion-ease`.
- Type: Vazirmatn variable font (local `apps/web/public/fonts`) with Persian fallbacks; `--type-body`, `--type-display`, `--type-display-weight`.
- Layout: `--sidebar-width`, layered token-only background (subtle pattern + restrained primary/brand radial washes, fixed), `dashboard-grid`, `app-tile`.
- Tailwind v4 `@theme inline` maps tokens to `bg-*`, `text-*`, `rounded-*`, `shadow-*`, `ease-motion`; `apps/web/src/styles.css` sets the shared `--text-*` scale.

## Components used

Button, Input/Label/Field, Textarea, Select, Combobox, Checkbox, Switch, Badge, Avatar, Card, Dialog, AlertDialog, Tabs, Tooltip, DropdownMenu, Sheet, Toast, Sidebar, Stat, Table, DataTable, Pagination, Skeleton, EmptyState, Progress, Separator, useForm/rules. The registry also supplied utils, Jalali and Persian validation helpers.

Custom components (not in VibeFarsi): `BrandGlyph`/`BrandMark`/`BrandingLogo`, `PageHeader`, `LoadingPanel` (layout-shaped skeletons), `ErrorPanel` (recovery hint), `EmptyPanel`, `StatCard`, remote canvas renderer, session toolbar/metrics, application glyph fallback and page-specific compositions. These use the same tokens.

## Layouts

- **Sign-in:** calm split layout — brand/value on one side with three short benefit lines, form on the other; password visibility toggle; plain legal/help copy; branding overrides honoured.
- **Portal:** greeting hero with date, collapsible plain-language quick-start guide, searchable app toolbar, desktop/session/favourite/app cards with one clear action each, mobile Sheet navigation.
- **Admin:** start-edge sidebar grouped by مدیریت / انتشار و اجرا / نظارت و امنیت / سامانه; permission-filtered; active item uses a brand start-border; mobile Sheet; header shows organization context and user menu.
- **Personal computers:** numbered getting-started panel when empty; computer cards with status, accounting/readiness metrics and one clear next step, plus inventory dialog.
- **Monitoring:** icon stat cards, Persian capability labels (raw key in title), focusable raw-metrics region with retry, honest “enabled/disabled” states.
- **Session:** immersive dark workspace, toolbar with connection/FPS/latency/bandwidth, canvas, quality footer, clipboard/keyboard dialogs.
- Dialogs use VibeFarsi focus management; destructive actions are alert dialogs; errors are announced with `role="alert"`.

## Persian-specific rules

- Validate Persian mobile/national ID/IBAN only where relevant (not used in login).
- Jalali dates via the registry helper; no naive `toLocaleDateString` as the only date strategy.
- Thousands separator `٬`, decimal `٫`, percent `٪`; digits converted for display.
- Latin values (paths, IP, email, OTP) are LTR isolated.
- Error copy is specific, plain Persian; no "Oops" or raw stack terms in customer surfaces.
- Destructive/advanced security actions (MFA disable, pairing, uninstall/removal) explain impact before confirming.

## Provenance and ownership

The registry is copy-paste source, not an npm UI-kit. We own/adapt the files. Every fetched file is recorded with the date and official MCP source. Do not replace it with shadcn/Radix as the primary system. Do not invent component names; search the registry first.

See `docs/DESIGN_REVIEW_2026-12-23.md` for the audit, changes and verification evidence.
