# Release notes — 0.1.0-pre (Phase 4)

> **Current candidate (2026-12-09): 0.1.0 release candidate — UNSIGNED, NOT GA.**
> Candidate bundle `netplus-0.1.0-pre-243f54e73d54-20261209T090236Z-rc2-2026-12-09` from commit `243f54e` (66 files, `sha256sum -c` 65/65 OK, 0 advisories). Full suite 818 passed + 3 skipped / 103 files; generic browser E2E 20 passed + 4 skipped; dedicated device-key 1 passed; typecheck/build green; encrypted DB backup/restore drill passed. The candidate bundle is unsigned; production code signing, clean-VM install/upgrade/rollback, licensed multi-user load/soak, independent pentest, real AD/Entra and F-001 OS isolation remain blockers; F-020 step-up is mitigated (2026-12-09). Do not treat this as Stable/GA. See `docs/RELEASE_ARTIFACTS.md`, `docs/STABLE_RELEASE_CHECKLIST.md`, `docs/KNOWN_LIMITATIONS.md`.

**Release type:** ALPHA / internal evaluation, source plus unsigned Windows installers. **No signed release; no stable-release claim.**  
**Historical body:** the 2026-12-03 Phase 4 figures below (174 tests, 183/147 components) are historical and are superseded by the candidate banner above.
**Date:** 2026-12-03.

## Highlights

- Real browser → Windows application session with signed, server-authoritative authorization.
- Real Windows host agent: launch, app-only capture, mouse/keyboard, file transfer, inventory, reconnect.
- Deny-by-default application publishing with users/groups, explicit deny, schedules and policy tightening.
- **WebAuthn/passkeys** and **generic OIDC SSO** with real tests (virtual authenticator / local mock IdP).
- **Windows isolation primitives and fail-closed gate:** restricted token, Job Object, private desktop, protected session DACL, approved-executable/AppLocker/WDAC documents; 6/6 real-Windows primitive tests. AppContainer launch and per-desktop worker remain lab-gated.
- **Server-mediated session file transfer** with policy enforcement, one-time HMAC URLs, agent path confinement and audit; 6 integration + 12 unit + 1 real-Windows filesystem test.
- **Authorized session recording** (opt-in throttled frames, retention, admin playback/download, audit).
- **Real WebRTC POC:** Node `@roamhq/wrtc` ↔ Chromium, ICE/STUN/DTLS/UDP, VP8 track, data channel, reconnect; 640×360@15 measured 13.5 fps, 769 kbps, p50/p95 44/79 ms. Not product-integrated; `WebRtcTransport` refuses.
- **RDP dependency/adapter:** FreeRDP 3.34.2 process-isolated adapter (build-only; no browser gateway/RDS acceptance).
- **Unsigned Windows installers:** `NetPlus-Server-Setup-x64.exe` (65,555,862 B, SHA-256 `2d1a279b…`) and `NetPlus-Host-Agent-x64.msi` (53,249,806 B, SHA-256 `379d0096…`). BUILD_ONLY; clean-VM/service/signing tests not done. `installer/windows/SHA256SUMS` and `installer-manifest.json` match these current bytes.
- Windows Server 2022 Evaluation ISO verified and `NP-LAB-BASE` VM created Off; Windows install blocked by free RAM.
- Persian-first VibeFarsi portal/admin, live session canvas, audit, reports, metrics, PWA.
- Graphify snapshot: 2,341 nodes / 6,078 edges / 123 communities.
- Dependencies upgraded; `pnpm audit --prod` = 0 advisories / 183 production deps at point-in-time.

## Verification

- **174 passed + 1 skipped, 29 files** at 2026-12-03 01:42–01:51.
- Playwright: portal 1, accessibility/axe 5+1 skipped (supplemental 14-route sweep passed), Electron 1, WebAuthn virtual authenticator 1.
- Real host: isolation 6/6, file-transfer filesystem 1/1, Mode A/B smoke passed.
- API/web/host-agent typecheck and web production build pass.
- SBOM CycloneDX 1.5, 147 production components; no maintained CVE programme or independent pentest.

## Compatibility

- Verified: Windows 11 Pro build 22000, Chrome, classic Win32 app (Character Map), Node 22.
- Not verified: Windows Server/RDS, clean VM install, Edge/Firefox/Safari, mobile/touch, .NET/WPF/Office/Electron apps, single-instance apps, physical authenticators.

## Installation

Unsigned BUILD_ONLY installers are in `installer/windows/` with `SHA256SUMS` and `installer-manifest.json`. PostgreSQL 16+ is a prerequisite and is not bundled. Docker deployment package is BUILD_ONLY. See `INSTALLATION_GUIDE_EN.md` / `INSTALLATION_GUIDE_FA.md`.

## Security notice

This is **not** production-hardened. Do not expose it publicly. Missing: verified AppContainer/session-worker isolation, browser RDP/WebRTC integration, printing/audio/device redirection, real AD/Entra/SAML acceptance, code signing/auto-update, clean-machine acceptance, independent pentest. Read `SECURITY_FINDINGS.md`, `KNOWN_LIMITATIONS.md`, `docs/INDEPENDENT_SECURITY_AUDIT.md`.

## Breaking changes

None (initial pre-release). API is versioned `/api/v1`; DB migrations are checksummed and additive (`002_webauthn`, `003_file_transfers_host`, `004_oidc`).

## Next

Rebuild installers from the final clean bundle, then signing/auto-update, clean-VM service/install/upgrade tests, AppContainer/session-worker isolation, browser RDP and WebRTC media integration, printing/audio, real AD/Entra/SAML acceptance, maintained CVE scanning and external pentest.
