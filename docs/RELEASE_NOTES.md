# Release notes — 0.1.0-pre

**Release type:** development pre-release, source-only (no signed installers).  
**Date:** 2026-12-02.

## Highlights

- Real browser → Windows application session with signed authorization.
- Real Windows host agent: app launch, app-only capture, mouse/keyboard, inventory, reconnect.
- Deny-by-default application publishing with users/groups, explicit deny, schedules and policy tightening.
- Persian-first VibeFarsi portal/admin, live session canvas, audit, reports, metrics.

## Compatibility

- Verified: Windows 11 Pro build 22000, Chrome, classic Win32 app (Character Map).
- Not verified: Windows Server/RDS, Edge/Firefox/Safari, mobile/touch, .NET/WPF/Office/Electron apps, single-instance apps.

## Installation

Source setup: see `docs/INSTALLATION_GUIDE_EN.md` / `INSTALLATION_GUIDE_FA.md`. No MSI/service package yet.

## Security notice

This is **not** production-hardened. Do not expose it publicly. Missing: OS isolation, built-in TLS/cert manager, WAF/HA, signed updates, independent pen-test. Read `SECURITY_FINDINGS.md` and `KNOWN_LIMITATIONS.md`.

## Breaking changes

None (initial pre-release). API is versioned `/api/v1`; DB migrations are checksummed.

## Verification

- 44 automated tests passing + 1 Chrome Playwright portal E2E.
- Real host acceptance evidence in `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`.
- Backup restore test verified (users/apps/audit/migrations).
- Web build passes; API/web/agent typecheck passes.

## Next

Installers/Electron, isolation, backups automation, accessibility/E2E, and only then RDP/WebRTC/printing/file transfer under isolated-lab acceptance.
