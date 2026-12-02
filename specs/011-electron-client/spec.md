# Feature Specification: Electron Client and Admin Shell

**Feature Branch:** `011-electron-client`  
**Status:** IMPLEMENTED (partial) / UNSIGNED PACKAGING; SIGNING, AUTO-UPDATE AND FULL PARITY BLOCKED  
**Created:** 2026-12-02  
**Updated:** 2026-12-03  
**Input:** Phase 4 status reconciliation: the sandboxed Electron shell and unsigned Windows installers exist, but no signed or clean-install acceptance does.

## Summary

Cross-platform secure Electron client and Windows administrator application reusing the React design system. The current deliverable is a sandboxed shell plus unsigned NSIS/portable Windows installers; it is **not** full client/admin/native parity and not a signed release.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sandboxed shell opens the portal (Priority: P1)

A user launches the Electron client, configures the server URL, and sees the portal in a renderer with `contextIsolation`/sandbox enabled and no Node integration.

**Why this priority:** It is the implemented and tested slice.

**Independent Test:** `tests/e2e/electron.spec.ts` (source shell E2E) verifies no `require`/`process` in the renderer, profile save and portal open. A packaged `win-unpacked` smoke launches to the server-setup window.

**Acceptance Scenarios:**

1. **Given** the client starts, **When** the renderer loads, **Then** `require`/`process` are unavailable and navigation/window creation are restricted.
2. **Given** a server URL, **When** the profile is saved, **Then** the client opens the portal and persists the configured server.

---

### User Story 2 - Unsigned Windows installers (Priority: P2)

A release engineer builds NSIS/portable Windows installers from the Electron workspace and records their unsigned status.

**Why this priority:** Packaging exists but is not signed or clean-install accepted.

**Independent Test:** `installer/windows/README.md` and `installer/windows/installer-manifest.json` record the existing Electron artifacts, hashes and `NotSigned` status.

**Acceptance Scenarios:**

1. **Given** the Electron build, **When** NSIS/portable packaging runs, **Then** setup/portable EXEs are produced.
2. **Given** the artifacts, **When** Authenticode is checked, **Then** the result is `NotSigned` and is recorded.
3. **Given** the packaged `win-unpacked` app, **When** it launches, **Then** it reaches the server-setup window.

---

### User Story 3 - Full native client parity (Priority: P3) — BLOCKED

The client provides admin/native multi-window, tray, shortcuts, deep links, local printing/file transfer and signed auto-update.

**Why this priority:** These are product requirements but are not implemented/accepted.

**Independent Test:** None for the missing features.

**Acceptance Scenarios:** Not achievable in this phase. Do not present the shell as parity.

### Edge Cases

- The renderer must not gain Node access through preload/IPC mistakes.
- A server profile pointing at HTTP/non-loopback must be refused or clearly warned.
- Unsigned installers trigger Windows SmartScreen; this is expected and must not be hidden.
- Auto-update has no signing/manifest/rollback path; do not ship an update channel as if it were verified.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Electron MUST use `contextIsolation`, sandbox where compatible and `nodeIntegration: false`.
- **FR-002**: Preload MUST expose only a minimal IPC surface with validation.
- **FR-003**: Navigation/window creation MUST be restricted and CSP applied.
- **FR-004**: Server profile/credentials MUST use secure storage where implemented; no secrets in renderer logs.
- **FR-005**: Client MUST open the configured portal and preserve the server profile.
- **FR-006**: Packaging MUST produce NSIS/portable artifacts and record hashes/signature status.
- **FR-007**: Client MUST NOT claim full admin/native multi-window/printing/tray/deep-link parity until implemented and tested.
- **FR-008**: Auto-update MUST NOT be claimed until signed manifest verification, rollback and update-server acceptance exist.
- **FR-009**: The unsigned status MUST remain visible in the matrix, README and release notes.

### Key Entities

- **client profile**: server URL, display name, secure credential reference.
- **Electron shell**: main/preload/renderer, IPC allow-list, navigation policy.
- **installer artifacts**: NSIS setup, portable EXE, hashes, signature status.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Source-shell E2E passes: no `require`/`process` in renderer; profile saves; portal opens.
- **SC-002**: Unsigned NSIS/portable EXEs exist with recorded SHA-256 and `NotSigned` status.
- **SC-003**: Packaged `win-unpacked` smoke reaches the server-setup window.
- **SC-004**: No code-signing, auto-update/rollback or clean install/uninstall claim is made.
- **SC-005**: Full admin/native multi-window/printing parity remains listed as a gap.

## Assumptions

- Windows 10/11 x64 is the current packaging target.
- The Electron client is an optional native shell; the browser portal remains the core (constitution IV).
- A signing certificate and update server are not available.
- The existing Electron artifacts are kept unchanged by the Phase 4 installer work.

## Security and constraints

- **Sandboxing is the main implemented control:** do not weaken it for convenience.
- **No Node in renderer:** preload IPC is the only bridge.
- **Honest packaging:** unsigned and not clean-install tested.
- **No parity claim:** shell ≠ full native/admin client.
- **No fake updates:** signed auto-update is absent.

## Acceptance evidence

- `tests/e2e/electron.spec.ts`
- `apps/electron-client/` source and build configuration
- `installer/windows/README.md`
- `installer/windows/installer-manifest.json`
- Existing unsigned artifacts listed with hashes:
  - `NetPlus-Client-Setup-x64.exe` — 115,308,037 B, SHA-256 `d5dc3356148e2e5ac2ef949adb4309b9868330cf735fada24f37f921778b1f25`, `NotSigned`.
  - `NetPlus-Client-Portable-x64.exe` — 115,094,793 B, SHA-256 `5abdadc614f946ce3d9f32c7d730155a90dc6c6e9abb714bd962801c08094e7e`, `NotSigned`.

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible. The shell and unsigned installers are a partial deliverable, not client parity or a signed release.
