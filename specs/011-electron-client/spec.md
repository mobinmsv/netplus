# Feature Specification: Electron Client and Admin Shell

**Feature Branch:** `011-electron-client`  
**Status:** IMPLEMENTED (partial) / PACKAGING IN PROGRESS  
**Created:** 2026-12-02

## Summary

Cross-platform secure Electron client and Windows administrator application reusing the React design system.

## Functional requirements

- contextIsolation on, sandbox where compatible, nodeIntegration off
- Minimal preload API with strict IPC validation
- Restricted navigation/window creation and CSP
- Secure OS credential storage
- Application catalog, multi-window, tray, shortcuts, deep links
- Local printer integration and file transfer where policy permits
- Signed updates with verification

## Security and constraints

- Source scaffold only: `apps/electron-client/` (sandboxed main/preload, setup window, gated E2E in `tests/e2e/electron.spec.ts`) exists as untracked workspace content at audit time. It is not built, packaged, signed or accepted; Electron is a workspace dependency but no release artifact exists (B-07).
- Do not claim a native client until build/package/test evidence is recorded.

## Acceptance evidence

- none — blocked

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
