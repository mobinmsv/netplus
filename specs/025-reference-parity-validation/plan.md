# Implementation Plan: Reference Parity Validation

**Spec:** `specs/025-reference-parity-validation/spec.md`  
**Status:** BLOCKED/PARTIAL

## Technical context

- TypeScript/Node.js control plane, React/Vite frontend, PostgreSQL, Windows Node host agent where applicable.
- Security invariants from `.specify/memory/constitution.md` and `AGENTS.md`.
- External host/TLS/identity dependencies are documented; no mocked production path.

## Phase 4 traceability

The matrix expanded to 128 rows after Phase 4. The generator now emits a dynamic timestamp and status legend; JSON/CSV/Markdown are generated from one source and checked for parity. Runtime behavioral analysis remains blocked (B-01), so no runtime parity percentage is claimed. Backlog capabilities without a dedicated row are dispositioned in `docs/SPECKIT_PHASE4_AUDIT.md`.

## Approach

1. Do not add UI claims or placeholder APIs.
2. Record the external dependency and required lab.
3. Implement only after an authorized isolated environment exists.
4. Produce real acceptance evidence before changing the matrix status.

## Verification

- Typecheck, unit/integration tests where applicable, manual acceptance where required.
- Update `.project-state/` and `docs/FEATURE_MATRIX.*`.
