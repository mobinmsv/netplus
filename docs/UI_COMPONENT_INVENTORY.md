# VibeFarsi component provenance

Fetched from the official VibeFarsi MCP server (https://vibefarsi.ir/mcp) on 2026-12-02T08:26:07.912Z.
The registry is copy-paste source, so components are vendored in `packages/ui/src` and owned by this project.
Imports were rewritten from `@/` to `@ui/`; no component-suite dependency is added.

| Registry item | Local files |
| --- | --- |
| utils | `packages\ui\src\lib\utils.ts` |
| jalali | `packages\ui\src\lib\jalali.ts` |
| persian | `packages\ui\src\lib\persian.ts` |
| button | `packages\ui\src\components\ui\button.tsx` |
| input | `packages\ui\src\components\ui\input.tsx` |
| field | `packages\ui\src\components\ui\form.tsx`<br>`packages\ui\src\lib\persian.ts` |
| dialog | `packages\ui\src\components\ui\dialog.tsx` |
| alert-dialog | `packages\ui\src\components\ui\alert-dialog.tsx`<br>`packages\ui\src\components\ui\dialog.tsx`<br>`packages\ui\src\components\ui\button.tsx` |
| badge | `packages\ui\src\components\ui\badge.tsx` |
| avatar | `packages\ui\src\components\ui\avatar.tsx` |
| progress | `packages\ui\src\components\ui\progress.tsx` |
| table | `packages\ui\src\components\ui\table.tsx` |
| data-table | `packages\ui\src\components\ui\data-table.tsx`<br>`packages\ui\src\components\ui\table.tsx`<br>`packages\ui\src\components\ui\pagination.tsx`<br>`packages\ui\src\components\ui\skeleton.tsx`<br>`packages\ui\src\components\ui\empty-state.tsx`<br>`packages\ui\src\components\ui\input.tsx` |
| sidebar | `packages\ui\src\components\ui\sidebar.tsx` |
| stat | `packages\ui\src\components\ui\stat.tsx` |
| select | `packages\ui\src\components\ui\select.tsx` |
| switch | `packages\ui\src\components\ui\switch.tsx` |
| tabs | `packages\ui\src\components\ui\tabs.tsx` |
| tooltip | `packages\ui\src\components\ui\tooltip.tsx` |
| skeleton | `packages\ui\src\components\ui\skeleton.tsx` |
| dropdown-menu | `packages\ui\src\components\ui\dropdown-menu.tsx` |
| toast | `packages\ui\src\components\ui\toast.tsx` |
| checkbox | `packages\ui\src\components\ui\checkbox.tsx` |
| label | `packages\ui\src\components\ui\hotspot-figure.tsx` |
| card | `packages\ui\src\components\ui\card.tsx` |
| separator | `packages\ui\src\components\ui\separator.tsx` |
| sheet | `packages\ui\src\components\ui\sheet.tsx` |
| textarea | `packages\ui\src\components\ui\textarea.tsx` |

Raw provenance, including byte counts: `research/evidence/vibefarsi-components.json`.

## MCP configuration

The official remote VibeFarsi MCP is now present in the OpenCode configuration as `vibefarsi` (`https://vibefarsi.ir/mcp`). Components were fetched with `get_design_rules`, `get_theme`, `search_registry`, `get_component` and `scaffold_page`. The registry remains copy-paste source, not a runtime UI-kit dependency.
