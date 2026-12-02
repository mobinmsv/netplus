# Feature Specification: Application Isolation

**Feature Branch:** `005-application-isolation`  
**Status:** BLOCKED  
**Created:** 2026-12-02

## Summary

Operating-system enforcement that a restricted user can run only assigned applications and cannot escape to desktop, shell, files or other sessions.

## Functional requirements

- Dedicated Windows service + per-user session worker
- Restricted access token and private desktop/window station
- Job Objects for lifecycle/resource control, not as the sole security boundary
- AppLocker/WDAC policy for executable and child-process restriction
- NTFS ACLs for permitted data directories
- No desktop/Explorer/shell/control-panel reachability for application-only users
- Open/Save dialog authorization without bypass
- Real-host adversarial tests for shell escapes, macros, file associations and child processes

## Security and constraints

- No isolated Windows lab; implementing without verification would be unsafe and dishonest (B-05).
- Current app-only capture must not be presented as isolation.

## Acceptance evidence

- none — blocked

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
