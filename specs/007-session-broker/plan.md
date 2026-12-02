# Implementation Plan: Session Broker

**Spec:** `specs/007-session-broker/spec.md`  
**Status:** IMPLEMENTED/TESTED (single control plane)

## Technical context

- TypeScript/Node.js control plane, React/Vite frontend, PostgreSQL, Windows Node host agent where applicable.
- Security invariants from `.specify/memory/constitution.md` and `AGENTS.md`.
- External host/TLS/identity dependencies are documented; no mocked production path.

## Approach

1. Implement the smallest vertical slice with schema/API/UI/tests.
2. Enforce authorization and audit server-side.
3. Test positive, negative and revocation paths.
4. Record evidence and update traceability.
5. Harden and document remaining limitations.

## Verification

- Typecheck, unit/integration tests where applicable, manual acceptance where required.
- Update `.project-state/` and `docs/FEATURE_MATRIX.*`.
