# Implementation Plan: Electron Client and Admin Shell

**Spec:** `specs/011-electron-client/spec.md`  
**Status:** NOT IMPLEMENTED / BLOCKED

## Technical context

- TypeScript/Node.js control plane, React/Vite frontend, PostgreSQL, Windows Node host agent where applicable.
- Security invariants from `.specify/memory/constitution.md` and `AGENTS.md`.
- External host/TLS/identity dependencies are documented; no mocked production path.

## Approach

1. Do not add UI claims or placeholder APIs.
2. Record the external dependency and required lab.
3. Implement only after an authorized isolated environment exists.
4. Produce real acceptance evidence before changing the matrix status.

## Verification

- Typecheck, unit/integration tests where applicable, manual acceptance where required.
- Update `.project-state/` and `docs/FEATURE_MATRIX.*`.
