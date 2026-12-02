# Feature Specification: Production Hardening

**Feature Branch:** `024-production-hardening`  
**Status:** PARTIAL  
**Created:** 2026-12-02

## Summary

Secure deployment, HTTPS, secrets, backups, monitoring and incident readiness.

## Functional requirements

- CSP/Helmet, cookie flags, CSRF, rate limits
- No default admin password
- Audit, health, metrics
- Reverse proxy/TLS guidance
- Remaining: SBOM, dependency scan, penetration test, HA, signed installers

## Security and constraints

- External security review/pentest and production HA are not complete.

## Acceptance evidence

- docs/SECURITY_HARDENING_GUIDE.md

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
