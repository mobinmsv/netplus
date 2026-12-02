# Implementation Plan: RDP Compatibility Transport

**Spec:** `specs/008-rdp-transport/spec.md`  
**Status:** BLOCKED (browser transport); build-only adapter/design exists

## Technical context

- TypeScript/Node.js control plane, React/Vite frontend, PostgreSQL, Windows Node host agent where applicable.
- Security invariants from `.specify/memory/constitution.md` and `AGENTS.md`.
- External host/TLS/identity dependencies are documented; no mocked production path.

## Phase 4 groundwork

The build-only `apps/api/src/transport/rdp/freerdp-adapter.ts` validates a server-configured target and launches `sdl-freerdp.exe` with stdin-only credentials. It is covered by `tests/transport/freerdp-adapter.test.ts` but provides no browser delivery, gateway or RDS session. The design and threat model are in `apps/api/src/transport/rdp/DESIGN.md`.

## Approach

1. Do not add UI claims or placeholder APIs.
2. Record the external dependency and required lab.
3. Keep the build-only adapter unreachable until a vetted gateway and RDS host exist.
4. Produce real acceptance evidence before changing the matrix status from BLOCKED.

## Verification

- Typecheck, unit/integration tests where applicable, manual acceptance where required.
- Update `.project-state/` and `docs/FEATURE_MATRIX.*`.
