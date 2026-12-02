# Feature Specification: Reference Parity Validation

**Feature Branch:** `025-reference-parity-validation`  
**Status:** BLOCKED/PARTIAL  
**Created:** 2026-12-02

## Summary

Trace every inventoried TSplus capability to implementation and evidence, and compute coverage without inflating it.

## Functional requirements

- Feature inventory from official docs/changelog and installer metadata
- Status per feature
- Runtime parity tests
- Visible blocked/uncertain items
- No denominator removal

## Security and constraints

- Runtime trial/VM analysis blocked (B-01); parity percentage is inventory coverage, not verified runtime parity.

## Acceptance evidence

- docs/PARITY_REPORT.md
- docs/FEATURE_MATRIX.md

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
