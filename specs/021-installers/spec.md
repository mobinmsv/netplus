# Feature Specification: Installers and Deployment

**Feature Branch:** `021-installers`  
**Status:** NOT IMPLEMENTED/BLOCKED  
**Created:** 2026-12-02

## Summary

Windows host agent installer, Electron installers, control-plane deployment package and uninstallers.

## Functional requirements

- Prerequisite/port/service checks
- Safe config and certificate setup
- Windows service registration
- Repair/upgrade/uninstall
- Signed releases or explicit unsigned status

## Security and constraints

- No installer build/signing environment (B-07).

## Acceptance evidence

- none — blocked

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
