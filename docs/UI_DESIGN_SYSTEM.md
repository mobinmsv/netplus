# UI design system

NetPlus uses **VibeFarsi** as its primary UI system. Components were fetched from the official MCP (`https://vibefarsi.ir/mcp`) with `get_design_rules`, `get_theme`, `search_registry`, `get_component` and scaffold guidance, then vendored under `packages/ui/src`. Provenance: `docs/UI_COMPONENT_INVENTORY.md`.

## Principles

- Persian-first, RTL by default; English is an LTR alternative. `<html lang/dir>` is updated at runtime; layout uses logical properties (`ms/me`, `ps/pe`, `start/end`).
- Lapis is the default design language: deep indigo, lapis-blue primary, phosphor-green brand/focus, dashed 1–2px borders, almost-square controls, dense spacing, short stepped motion.
- A light token set preserves the same hierarchy for daylight/office use.
- Remote pixels are rendered in a dedicated LTR canvas; they are never mirrored for RTL.
- Visible digits are Persian in Persian mode; technical identifiers (paths, IPs, commands, versions) remain LTR/Latin.
- Motion is 120–250 ms and respects `prefers-reduced-motion`.
- No arbitrary palette/fonts/radii in components; everything maps to CSS tokens.

## Tokens (`packages/ui/src/styles/theme.css`)

- Colors: `background, foreground, card, popover, primary, secondary, muted, accent, destructive, success, warning, border, input, ring, brand, field`.
- Shape: `--radius`, `--shape-control/field/surface/overlay`.
- Lines: `--line`, `--line-field`, dashed style in lapis.
- Depth: `--depth-control/field/surface/overlay`, press transform.
- Motion: `--motion`, `--motion-ease` (steps in lapis).
- Type: Vazirmatn variable font (local `apps/web/public/fonts`) with system Persian fallbacks.
- Tailwind v4 `@theme inline` maps tokens to `bg-*`, `text-*`, `rounded-*`, `shadow-*`, `ease-motion`.

## Components used

Button, Input/Label/Field, Textarea, Select, Checkbox, Switch, Badge, Avatar, Card, Dialog, AlertDialog, Tabs, Tooltip, DropdownMenu, Sheet, Toast, Sidebar, Stat, Table, DataTable, Pagination, Skeleton, EmptyState, Progress, Separator, useForm/rules. The registry also supplied utils, Jalali and Persian validation helpers.

Custom components (not in VibeFarsi): remote canvas renderer, session toolbar/metrics, brand mark, application glyph fallback, page-specific compositions. These use the same tokens.

## Layouts

- Login: split brand/security narrative + form; responsive single column.
- Portal: top navigation, greeting panel, search/categories, favorites, application tiles, active-session cards.
- Admin: start-edge sidebar grouped by مدیریت / انتشار و اجرا / نظارت و امنیت / سامانه; permission-filtered; mobile Sheet.
- Session: immersive dark workspace, toolbar with connection/FPS/latency/bandwidth, canvas, quality footer, clipboard/keyboard dialogs.
- Dialogs use VibeFarsi focus management; destructive actions are alert dialogs.

## Persian-specific rules

- Validate Persian mobile/national ID/IBAN only where relevant (not used in login).
- Jalali dates via the registry helper; no naive `toLocaleDateString` as the only date strategy.
- Thousands separator `٬`, decimal `٫`, percent `٪`; digits converted for display.
- Latin values (paths, IP, email, OTP) are LTR isolated.
- Error copy is specific Persian; no "Oops".

## Provenance and ownership

The registry is copy-paste source, not an npm UI-kit. We own/adapt the files. Every fetched file is recorded with the date and official MCP source. Do not replace it with shadcn/Radix as the primary system. Do not invent component names; search the registry first.
