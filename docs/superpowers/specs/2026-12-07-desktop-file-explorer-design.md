# Desktop File Explorer + Window Fixes — Design

**Date:** 2026-12-07  
**Status:** approved direction (option B/3); implementation in progress.

## Goal

Patch the existing RemoteApp desktop instead of a full rewrite, and add a real
File Explorer window inside the desktop (not a modal) backed by the existing
server-side shared folders. Fix the window geometry/fullscreen defects reported
by the user. Host-folder grants are phase 2 and must not be faked in phase 1.

## Non-goals

- Copying `Win10-WebSimulator` code/assets (no license).
- A full Windows shell rewrite.
- Real host filesystem browsing before an admin grant model and agent path
  confinement exist.
- Claiming RDP/TSPlus speed parity without a benchmark.

## Component

`@cubone/react-file-manager` 1.37.0, MIT, React >=18, `fa-IR`, grid/list,
breadcrumb, multi-select, rename/delete/download, context menu and preview.
Its data is an array of `{ name, isDirectory, path, updatedAt?, size? }`.

## Phase 1 data mapping

- Root `""`: one directory per accessible shared folder, path `/<folderId>`.
- Inside a folder: files, path `/<folderId>/<fileId>`.
- `onFolderChange` loads `/portal/shared-folders/:id/files`.
- Rename/delete/download map to the existing shared-folder APIs.
- Read-only folders hide mutating actions via `permissions`.
- Upload is deliberately disabled until the component is wired to the existing
  chunked-upload API; the existing transfer dialog remains available for upload.
- Any failure is shown as a component error/toast; no fake file rows.

## Window fixes

- Clamp normal geometry on stage resize and after fullscreen changes; the
  titlebar must remain inside the stage.
- Keep maximized/snapped windows aligned to the stage.
- The explorer is a real in-desktop window with titlebar/close/minimize and a
  desktop + Start-menu entry; it is not a modal.
- Native fullscreen/maximized state from the agent remains authoritative; do not
  invent a virtual fullscreen state.

## Security

- Shared-folder ACLs and CSRF remain server-enforced.
- No host path is accepted from the browser in phase 1.
- Phase 2 requires `host_folder_grants`, canonical path validation, ACL checks,
  agent allowlisting and audit before any real host listing.

## Verification

- Typecheck + web build.
- Manual: root folders, enter folder, rename/delete/download, read-only role,
  stage resize, maximize/restore/fullscreen round-trip.
- Playwright smoke for the desktop shell/explorer if the existing harness can
  mock the portal APIs.
