# Feature Specification: Application Publishing

**Feature Branch:** `004-application-publishing`  
**Status:** IMPLEMENTED/TESTED (core)  
**Created:** 2026-12-02

## Summary

Admin catalog of Windows applications with allowlisted launch definitions, assignments, schedules and policy.

## Functional requirements

- Absolute executable path, fixed arguments, working directory and environment
- User/group allow and explicit deny assignments
- Deny-by-default effective access and preview
- Per-assignment policy tightening
- Schedule evaluation in a configured timezone
- Instance limits and session/idle timeouts
- Revoke active sessions on assignment/app/policy changes
- Inventory-assisted manual publishing

## Security and constraints

- OS-level isolation of launched apps is blocked (B-05).
- Child-process and directory allowlists are stored but not OS-enforced.

## Acceptance evidence

- tests/unit/access.test.ts
- tests/integration/acceptance.test.ts

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
