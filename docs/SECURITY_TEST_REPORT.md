# Security test report

Date: 2026-12-02  
Scope: implemented controls in the current build. This is **not** a penetration test or certification.

## Automated tests executed

`pnpm exec vitest run` → 44 passed.

| Control / attack | Test | Result |
|---|---|---|
| Password hashing and wrong password | `tests/unit/crypto.test.ts` | PASS |
| TOTP RFC vector and replay rejection | same | PASS |
| AES-GCM secret round trip/wrong key | same | PASS |
| Ed25519 token tamper/expiry | same | PASS |
| Deny-by-default app access | `tests/unit/access.test.ts` | PASS |
| Explicit deny beats user allow | same | PASS |
| Group assignment and cross-user isolation | same | PASS |
| Schedule/timezone/overnight denial | same | PASS |
| Policy overrides only tighten | same | PASS |
| Host selection maintenance/pinned/load | `tests/unit/broker.test.ts` | PASS |
| Binary frame codec bounds | same | PASS |
| HttpOnly/SameSite cookie + no secret leakage | `tests/integration/auth-security.test.ts` | PASS |
| Account lockout after five failures | same | PASS |
| SQL injection login rejected | same | PASS |
| MFA required/replay rejected | same | PASS |
| Suspension revokes cookie immediately | same | PASS |
| Normal user blocked from admin | same | PASS |
| CSRF missing header rejected | same | PASS |
| Logout revokes session | same | PASS |
| A/B/C visibility and direct API bypass | `tests/integration/acceptance.test.ts` | PASS |
| Signed ticket claims/owner binding | same | PASS |
| Cross-user session deletion → 404 | same | PASS |
| Assignment removal ends live session | same | PASS |
| Frame forwarding to browser WS | same | PASS |
| Inventory request/response | same | PASS |

## Manual / real-host checks

- Real enrolled host; signed handshake/reconnect.
- Real app-only frame display in Chrome.
- Real mouse toggled Advanced view; keyboard typed into the app.
- Second real user launched a separate app; frames received.
- Live assignment revocation ended the session and removed app access.
- Idle timeout ended a real session.

See `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`.

## Findings summary

Open high/critical items are detailed in `docs/SECURITY_FINDINGS.md`: OS isolation missing, TLS deployment dependency, WS token-in-query logging risk, single control plane, app-only capture not isolation, executable integrity not pinned, no SBOM/pentest.

## What was not tested

- XSS/CSRF on every route (CSRF middleware is centralized, but not every route has a dedicated test).
- SSRF (no user-supplied URL fetch in production paths; icon URLs are client-rendered, not server-fetched).
- File upload/path traversal (file transfer not implemented).
- Rate limiter behavior under distributed/multi-instance load.
- Windows restriction bypass, shell escape, macro/file-association exploitation.
- TLS/certificate validation, reverse-proxy misconfiguration.
- Dependency CVEs/SBOM.
- Password spray, credential stuffing, MFA fatigue, WebAuthn.
- Insider/admin separation-of-duties.

## Conclusion

Core authentication/authorization and the A/B/C enforcement path have meaningful automated coverage and real-host evidence. The build is **not** production-security-complete because the OS isolation, network/TLS verification, and independent assessment gates are not met.
