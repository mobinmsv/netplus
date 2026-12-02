# Tasks: Reference Parity Validation

Spec: `specs/025-reference-parity-validation/spec.md`

## Phase 4: matrix and traceability refresh

- [x] T025-01 [P] Regenerate the 128-row matrix and JSON/CSV/Markdown exports from one source.
- [x] T025-02 [P] Verify all 25 spec groups have spec/plan/tasks and every matrix spec/blocker reference resolves.
- [x] T025-03 [P] Record the status legend, dynamic `generatedAt` and honest counts.
- [x] T025-04 [P] Record Phase 4 backlog dispositions and residual gaps in `docs/SPECKIT_PHASE4_AUDIT.md`.
- [ ] T025-05 Obtain an isolated Windows VM and run the authorized TSplus trial (B-01).
- [ ] T025-06 Compare documented behavior with runtime observation and publish a dated parity result.
- [ ] T025-07 Add an automated matrix/spec/evidence CI gate.

## Evidence rule

Inventory coverage is not runtime parity. Do not raise the percentage by deleting blocked or uncertain reference capabilities.