# Desktop File Explorer Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans or subagent-driven-development. Steps use checkbox syntax.

**Goal:** Add an MIT-licensed File Explorer window to the existing Windows-like session desktop, wire it to shared folders, and harden window clamping/fullscreen. Host-folder grants are phase 2.

**Architecture:** Keep `RemoteAppDesktop` as the shell. Add `DesktopFileExplorer` as an absolutely positioned in-desktop window using `@cubone/react-file-manager`. It reads existing shared-folder APIs and maps items to `FileItem` paths. A phase-2 API/agent grant model is explicitly not faked.

**Tech Stack:** React 19, Vite, `@cubone/react-file-manager` 1.37.0 (MIT), existing Fastify shared-folder APIs.

**Spec:** `docs/superpowers/specs/2026-12-07-desktop-file-explorer-design.md`

## Global Constraints

- MIT dependency only; no code/assets from the unlicensed Win10-WebSimulator.
- No browser-supplied host paths in phase 1.
- Shared-folder ACLs and CSRF stay server-enforced.
- One editor; tests/typecheck/build before commit.
- Do not claim host-folder assignment or speed parity until implemented/measured.

## Review Focus

- A window resized smaller than its saved rect must keep its titlebar/controls reachable.
- Root explorer must show only folders the user can access; no empty/fake rows.
- Read-only shared folders must hide mutation actions.
- Upload is disabled until chunked-upload integration exists; no fake upload endpoint.
- Fullscreen/maximize round-trips must not leave a window clipped.

## Task 1: Dependency and data adapter

**Files:** `apps/web/package.json`, `pnpm-lock.yaml`, `apps/web/src/components/DesktopFileExplorer.tsx`

- [ ] Add `@cubone/react-file-manager@1.37.0`.
- [ ] Map `SharedFolderSummary` to root `FileItem` paths `/<folderId>`.
- [ ] Map `SharedFile` to `/<folderId>/<fileId>`.
- [ ] Typecheck.

## Task 2: Explorer window

**Files:** `apps/web/src/components/DesktopFileExplorer.tsx`, `apps/web/src/styles.css`

- [ ] Render `FileManager` with `fa-IR`, dark overrides, grid/list, permissions.
- [ ] Wire rename/delete/download/refresh/folder change.
- [ ] Disable upload and nested folder creation until backend support.
- [ ] Manual smoke with a real shared folder.

## Task 3: Shell integration

**Files:** `apps/web/src/components/RemoteAppDesktop.tsx`

- [ ] Desktop Files icon, Start-menu entry, taskbar Files button.
- [ ] Keep the existing transfer dialog behind an explicit "Transfers" action.
- [ ] Re-clamp geometry on resize/fullscreen.
- [ ] Playwright smoke: open session → Files → folder visible.

## Task 4: Verification

- [ ] `pnpm --filter @netplus/web typecheck`
- [ ] `pnpm --filter @netplus/web build`
- [ ] Manual/Playwright explorer smoke, resize and maximize/restore.
- [ ] Commit only tracked source/docs/lockfile.

## Phase 2 (not this plan)

Host folder grants require: migration, admin API, agent directory-list/read protocol, canonical path/ACL checks, audit, and cross-user adversarial tests. Do not ship a fake browser file list before that.
