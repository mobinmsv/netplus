# Parity report

Date: 2026-12-02  
Reference: TSplus Remote Access v19.50 (docs v19; installer 19.50.0.0) and TSplus Advanced Security 7.5.0.0.  
Analysis basis: official documentation, changelog, signed installer metadata. **No TSplus runtime trial was executed** (no isolated VM).

## Result

- Tracked implementation features: **127**
- VERIFIED: **20**
- TESTED: **26**
- IMPLEMENTED: **33**
- IN_PROGRESS: **7**
- DISCOVERED: **4**
- BLOCKED: **36**
- NOT_APPLICABLE: **1**
- **Verified or tested = 47 / 127 = 37.0% of tracked scope.**

This is **not** a claim of 37.0% runtime parity with TSplus. It is a conservative count of features for which this project has implementation plus real/automated evidence. The reference runtime baseline is blocked, so we cannot state which documented TSplus behavior is fully reproduced.

## What is equivalent in behavior (core)

- Local users/groups, passwords, lockout, TOTP MFA, session revocation.
- Per-user/group application publishing, deny-by-default access, explicit deny.
- Application launching and app-only browser presentation (our transport is not RDP/RemoteApp).
- Host enrollment, load-aware host routing, session revocation, audit.
- Admin console and user portal, Persian-first RTL.
- Real-time browser input/display, text clipboard policy.

## What is materially missing vs the reference scope

- HTML5 RDP compatibility/RemoteApp client and RDS integration.
- Universal/virtual printing, file transfer, folder sharing, webcam bridge, audio/microphone.
- Farm synchronization/gateway failover/logon-ticket parity and live migration.
- AD/Entra/SAML/OIDC/AD SSO and Windows integrated authentication.
- Advanced Security IP/geo/trusted-device/ransomware/firewall capabilities.
- Electron/native clients, signed installers/updates, PWA store/mobile apps parity.
- Real multi-user Windows session support with licensing.
- OS-level application isolation and filesystem/shell enforcement.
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
