# Feature Specification: Users, Groups and RBAC

**Feature Branch:** `003-users-groups-rbac`  
**Status:** IMPLEMENTED/TESTED  
**Created:** 2026-12-02

## Summary

Organization-scoped users, groups, roles and permission checks.

## Functional requirements

- User create/update/suspend/reset/unlock
- Group membership management with active-session impact
- System roles plus custom roles with validated permission names
- Role/permission aggregation per request
- Audit of identity mutations

## Security and constraints

- Multi-tenant onboarding UI is not implemented; every query is org-scoped.

## Acceptance evidence

- tests/integration/acceptance.test.ts
- tests/integration/auth-security.test.ts

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
