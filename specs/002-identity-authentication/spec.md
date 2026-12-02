# Feature Specification: Identity and Authentication

**Feature Branch:** `002-identity-authentication`  
**Status:** IMPLEMENTED/TESTED (local identities); FEDERATION BLOCKED  
**Created:** 2026-12-02

## Summary

Local password login, TOTP MFA, recovery codes, cookie sessions, CSRF, lockout and revocation.

## Functional requirements

- Password login with scrypt hashing; no plaintext storage
- TOTP setup/enable/disable with encrypted secret and replay protection
- Ten single-use recovery codes
- HttpOnly SameSite=Lax cookie sessions with CSRF double-submit
- Account lockout after five failures and configurable login rate limit
- Immediate revocation on suspend/password reset
- Audit of login, MFA, lockout and revocation events

## Security and constraints

- LDAP/AD, Entra ID, SAML, OIDC and WebAuthn are not implemented (B-08).

## Acceptance evidence

- tests/integration/auth-security.test.ts
- tests/unit/crypto.test.ts

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
