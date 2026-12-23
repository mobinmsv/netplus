
> **Current authoritative numbers (2026-12-11):** 933 passed + 3 skipped / 115 files (before the 2026-12-23 Electron retirement removed 5 unit tests); 129 matrix rows: 20 VERIFIED / 48 TESTED / 25 IMPLEMENTED / 23 IN_PROGRESS / 10 BLOCKED / 1 DISCOVERED / 2 N/A (52.7% evidence coverage, not parity). The body below is the 2026-12-03 snapshot and is not a current release claim.
# Parity report

Date: 2026-12-03  
Reference: TSplus Remote Access v19.50 (docs v19; installer 19.50.0.0) and TSplus Advanced Security 7.5.0.0.  
Analysis basis: official documentation, changelog, signed installer metadata. **No TSplus runtime trial was executed** (no isolated VM).

## Result

- Tracked implementation features: **128**
- VERIFIED: **20**
- TESTED: **30**
- IMPLEMENTED: **33**
- IN_PROGRESS: **12**
- DISCOVERED: **3**
- BLOCKED: **29**
- NOT_APPLICABLE: **1**
- **Verified or tested = 50 / 128 = 39.1% of tracked scope.**

This is **not** a claim of 37.0% runtime parity with TSplus. It is a conservative count of features for which this project has implementation plus real/automated evidence. The reference runtime baseline is blocked, so we cannot state which documented TSplus behavior is fully reproduced.

## What is equivalent in behavior (core)

- Local users/groups, passwords, lockout, TOTP MFA, session revocation.
- Per-user/group application publishing, deny-by-default access, explicit deny.
- Application launching and app-only browser presentation (our transport is not RDP/RemoteApp).
- Host enrollment, load-aware host routing, session revocation, audit.
- Admin console and user portal, Persian-first RTL.
- Real-time browser input/display, text clipboard policy.
- Hardened session path: effective assignment policy enforced at launch, auth-session-bound WS tokens, host-bound clipboard messages, serialized per-user instance limits, RBAC escalation guards, application-PATCH safety, schedule re-evaluation, WS control validation and MFA lockout.
- Production dependencies upgraded and `pnpm audit --prod` reported 0 advisories across 183 production dependencies at this point-in-time (not a maintained CVE programme).
- Playwright E2E: portal pass, Electron source shell pass after upgrade, and accessibility/mobile axe suite 5 passed/1 skipped with 0 serious/critical violations.

## What is materially missing vs the reference scope

- HTML5 RDP compatibility/RemoteApp client and RDS integration.
- Universal/virtual printing, file transfer, folder sharing, webcam bridge, audio/microphone.
- Farm synchronization/gateway failover/logon-ticket parity and live migration.
- AD/Entra/SAML/OIDC/AD SSO and Windows integrated authentication.
- Advanced Security IP/geo/trusted-device/ransomware/firewall capabilities.
- Full Electron/native client parity, signed installers/updates, PWA store/mobile apps parity. A sandboxed Electron shell and unsigned NSIS/portable EXEs exist (rebuilt after the upgrade); the final final Phase 4 bundle includes the current 20:10 EXEs. Signing, auto-update, native multi-window/printing and the host-agent MSI/service are incomplete.
- Real multi-user Windows session support with licensing.
- OS-level application isolation and filesystem/shell enforcement.
- A maintained dependency CVE programme and independent penetration test; current `pnpm audit --prod` is a clean point-in-time result only.
- Screen-reader/physical-device accessibility and the skipped supplemental admin-route axe sweep.
- Performance parity/improvement evidence.

## Discovery uncertainty

- Documentation describes many features but not exact defaults/edge behavior.
- The 2FA installer download failed; its scope is product-page/documentation-only.
- Advanced Security 7.5 runtime behavior was not observed.
- No TSplus screenshots or measurements were fabricated.

## Denominator policy

No verified reference feature was removed to improve the percentage. The matrix includes blocked and uncertain capabilities. The reference inventory is `research/feature-inventory/features.json`; implementation traceability is `docs/FEATURE_MATRIX.*`.

## Exit criteria for a parity claim

1. Authorized isolated Windows VM with the 5-user trial installed.
2. Runtime execution of `research/reports/TSPLUS_WORKFLOWS.md`.
3. Every mandatory feature mapped to a spec and an acceptance test.
4. Real Windows isolation/security tests pass (not mocks).
5. RDP/WebRTC/printing/file/audio work or are explicitly excluded in writing.
6. Equivalent performance benchmarks completed.
7. Blocked features remain visible until closed.

Until then the correct project status is **INCOMPLETE — BLOCKED on external reference/isolation lab**.
