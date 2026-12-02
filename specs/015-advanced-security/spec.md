# Feature Specification: Advanced Security

**Feature Branch:** `015-advanced-security`  
**Status:** PARTIAL  
**Created:** 2026-12-02

## Summary

Implemented security controls plus explicitly blocked TSplus Advanced Security parity items.

## Functional requirements

- TLS via deployment, authenticated WS, TOTP, lockout, CSRF, session revocation, audit
- Security center with real events and capability gaps
- Future: IP/geo policies, trusted devices, WebAuthn, EDR/firewall integrations, signed updates

## Security and constraints

- IP/geo/trusted devices/WebAuthn/EDR/firewall/signed updates are not implemented (B-09).
- No custom cryptography.

## Acceptance evidence

- tests/integration/auth-security.test.ts
- docs/SECURITY_TEST_REPORT.md

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
