# Feature Specification: Electron Client and Admin Shell

**Feature Branch:** `011-electron-client`  
**Status:** NOT IMPLEMENTED / BLOCKED  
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

- No Electron app or packaging exists yet (B-07).
- Do not claim a native client until built and tested.

## Acceptance evidence

- none — blocked

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
