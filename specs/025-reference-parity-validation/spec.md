# Feature Specification: Reference Parity Validation

**Feature Branch:** `025-reference-parity-validation`  
**Status:** BLOCKED/PARTIAL  
**Created:** 2026-12-02  
**Updated:** 2026-12-03  
**Input:** Phase 4 traceability refresh: 128 matrix rows, 25 spec groups and evidence links. Runtime parity remains blocked.

## Summary

Trace every inventoried TSplus capability to implementation and evidence, and compute coverage without inflating it.

## Current snapshot (2026-12-03)

- `docs/FEATURE_MATRIX.json` has **128** tracked rows: **20 VERIFIED**, **30 TESTED**, **33 IMPLEMENTED**, **12 IN_PROGRESS**, **29 BLOCKED**, **3 DISCOVERED**, **1 NOT_APPLICABLE**.
- Verified/tested coverage is **50/128 = 39.1%** of tracked scope, not TSplus runtime parity.
- All 25 `specs/` groups have `spec.md`, `plan.md` and `tasks.md`; every matrix spec/blocker reference resolves.
- `001-core-platform` is a platform foundation and has no parity row; it is tracked by `PLATFORM-001`/`T-001`.
- The 2026-12-02 `docs/SPECKIT_AUDIT.md` 127-row figures are historical; the Phase 4 audit records the current snapshot and backlog dispositions.

## Functional requirements

- Feature inventory from official docs/changelog and installer metadata
- Status per feature
- Runtime parity tests
- Visible blocked/uncertain items
- No denominator removal

## Security and constraints

- Runtime trial/VM analysis blocked (B-01); parity percentage is inventory coverage, not verified runtime parity.

## Acceptance evidence

- `docs/PARITY_REPORT.md` (narrative; counts may lag the matrix)
- `docs/FEATURE_MATRIX.md`; `docs/FEATURE_MATRIX.json`; `docs/REQUIREMENTS_TRACEABILITY.csv`
- `research/feature-inventory/features.json` (128-row mirror)
- `docs/SPECKIT_PHASE4_AUDIT.md` (mechanics and backlog dispositions)

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
