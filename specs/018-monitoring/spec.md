# Feature Specification: Monitoring and Reports

**Feature Branch:** `018-monitoring`  
**Status:** IMPLEMENTED/PARTIAL  
**Created:** 2026-12-02

## Summary

Live oversight using persisted sessions and audit plus Prometheus metrics.

## Functional requirements

- Overview counts from DB
- Active/disconnected sessions
- Audit/security events
- Usage reports and CSV
- Prometheus text metrics
- Host online state from the hub

## Security and constraints

- OpenTelemetry, SMTP/webhook alerts, long-term retention and PDF reports are not implemented.

## Acceptance evidence

- /metrics manual verification
- docs/TEST_REPORT.md

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
