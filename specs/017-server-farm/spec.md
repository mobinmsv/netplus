# Feature Specification: Server Farm and Load Balancing

**Feature Branch:** `017-server-farm`  
**Status:** PARTIAL  
**Created:** 2026-12-02

## Summary

Host registry, health, weights and least-load routing for multiple Windows hosts.

## Functional requirements

- Host groups/inventory
- Least-sessions/weight routing
- Maintenance/drain flag
- Session ownership
- Future central sync and failover; no live migration promise

## Security and constraints

- Only one real host tested; no farm synchronization or live migration.
- No transparent migration of running apps.

## Acceptance evidence

- tests/unit/broker.test.ts

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
