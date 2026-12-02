# Release notes — 0.1.0-pre

**Release type:** development pre-release, source plus unsigned Electron NSIS/portable EXEs rebuilt after the dependency upgrade (no signed installers; the final 17:10 bundle includes the current 20:10 EXEs).  
**Date:** 2026-12-02.

## Highlights

- Real browser → Windows application session with signed authorization.
- Real Windows host agent: app launch, app-only capture, mouse/keyboard, inventory, reconnect.
- Deny-by-default application publishing with users/groups, explicit deny, schedules and policy tightening.
- Persian-first VibeFarsi portal/admin, live session canvas, audit, reports, metrics.
- Sandboxed Electron shell + unsigned NSIS/portable EXEs rebuilt after the dependency upgrade; source E2E passed. The packaged smoke passed on the current unsigned EXEs; the final 17:10 bundle includes them. Signing/auto-update/full native parity remain incomplete.
- Hardened session path: effective assignment policy, auth-session-bound WS tokens, host-bound clipboard, serialized instance limits, RBAC escalation guards, PATCH safety, schedule re-evaluation, WS validation, MFA lockout and TOTP-race fix.
- Electron security hardening re-verified (contextIsolation, sandbox, no nodeIntegration, minimal preload); source E2E passed after the upgrade.
- Crypto/build hardening: scrypt N=32768/keylen 64, 80-bit recovery codes, API/agent production source maps disabled, `.env` ACL restricted, agent key DPAPI-protected.
- Graphify snapshot rebuilt: 1,594 nodes / 4,197 edges / 93 communities.
- Production dependency upgrade (Fastify 5.12.8, React Router 7.18.7, ws 8.23.1, zod 4.6.7 and related plugins); `pnpm audit --prod` = 0 advisories / 183 production deps at point-in-time.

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

- 69 automated tests passing (40 unit + 29 integration; 14 files) in the verified 20:28–20:33 run after the dependency upgrade and scrypt/recovery hardening.
- Playwright: portal passed at 19:36; accessibility/axe 5 passed + 1 skipped at 19:40 (0 serious/critical); Electron source shell passed at 20:06 after the upgrade.
- Electron NSIS/portable EXEs exist (Authenticode `NotSigned`) and were rebuilt after the upgrade; the final 17:10 release bundle includes the current EXEs and the packaged smoke passed.
- CycloneDX SBOM (119 production components, lockfile SHA-256 embedded) and license inventory exist; `pnpm audit --prod` reports 0 advisories / 183 production deps at point-in-time. No maintained CVE programme or independent pentest.
- Real host acceptance evidence in `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`.
- Backup restore test verified (users/apps/audit/migrations).
- Web build passes; API/web/agent typecheck passes.

## Next

Rebuild and re-test the release bundle against the upgraded lockfile/SBOM, then Electron signing/auto-update and full native parity, host-agent MSI/service, maintained dependency CVE scanning/pentest, isolation, backup automation, accessibility/E2E, and only then RDP/WebRTC/printing/file transfer under isolated-lab acceptance.
