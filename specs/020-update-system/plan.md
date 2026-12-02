# Implementation Plan: Update System

**Spec:** `specs/020-update-system/spec.md`  
**Status:** BLOCKED

## Technical context

- TypeScript/Node.js control plane, React/Vite frontend, PostgreSQL, Windows Node host agent where applicable.
- Security invariants from `.specify/memory/constitution.md` and `AGENTS.md`.
- External host/TLS/identity dependencies are documented; no mocked production path.

## Phase 4 traceability

The unsigned server EXE and host-agent MSI built by `021-installers` are installer artifacts, not an update system. There is no signed update manifest, update channel, verification, service-safe update procedure or rollback. Do not let `REF-018`'s IN_PROGRESS status imply update-system progress.

## Approach

1. Do not add UI claims or placeholder APIs.
2. Record the external dependency and required lab.
3. Implement only after an authorized isolated environment exists.
4. Produce real acceptance evidence before changing the matrix status.

## Verification

- Typecheck, unit/integration tests where applicable, manual acceptance where required.
- Update `.project-state/` and `docs/FEATURE_MATRIX.*`.
