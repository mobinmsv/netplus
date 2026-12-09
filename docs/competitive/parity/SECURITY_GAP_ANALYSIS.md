# Security gap analysis

## NetPlus current

- Deny-by-default server authorization, Ed25519 launch tickets, CSRF, HttpOnly sessions, scrypt, TOTP/passkeys/trusted devices, explicit shadowing consent.
- F-020 mitigated: every login starts with `reauth_at=NULL`; sensitive operations require a fresh password/TOTP step-up.
- F-019 mitigated: session epoch invalidates sessions minted before reset/suspend.
- AppContainer probe 5/5 (file/registry/shell/pipe/clipboard/SCM/junction denials).
- F-001 open: no private desktop/session worker; `OpenInputDesktop` residual.
- Unsigned delivery binaries; no independent pentest.

## Gaps

| Gap | Severity | State |
|---|---|---|
| OS-level session isolation / private desktop | Critical | F-001 open |
| Signed installers/updates | High | BLOCKED external |
| Real AD/Entra/SAML and deprovisioning | High | mock/fake only |
| Independent penetration test | High | BLOCKED external |
| Clean-VM lifecycle | High | BLOCKED |
| Device redirection security (printer/drive/USB) | High | not implemented |
| Multi-tenant boundary | Medium | AUTH-012 incomplete |

## Non-negotiable

No feature parity claim may hide F-001, signing, real identity or pentest blockers. Security is not traded for benchmark results.
