# Implementation Plan: Core Platform

**Branch**: `001-core-platform` | **Date**: 2026-12-02 | **Spec**: `specs/001-core-platform/spec.md`

**Input**: Feature specification from `specs/001-core-platform/spec.md`

**Status**: Implemented/Tested (core scope)

## Summary

Stand up the PostgreSQL-backed modular-monolith control plane: pnpm workspace, Fastify API, checksummed SQL migrations, seed data, strict configuration, structured errors and request IDs, audit foundation, health/metrics, production static SPA serving and graceful shutdown.

## Technical Context

**Language/Version**: TypeScript 5.9 on Node.js 22 (ESM)

**Primary Dependencies**: Fastify 5, @fastify/*, pg 8, Zod 4, Pino 10; React 19/Vite 7 for the built SPA

**Storage**: PostgreSQL 16 with additive SQL migrations and a checksum ledger

**Testing**: Vitest 3 (unit + real-PostgreSQL integration); Playwright for browser E2E

**Target Platform**: Windows 11 development host; Node.js + PostgreSQL server; TLS supplied by a reverse proxy

**Project Type**: pnpm monorepo: control-plane API, web SPA/PWA, Windows host agent, shared packages

**Performance Goals**: local `/health` P95 under 100 ms (spec target); no external benchmark claim

**Constraints**: no fake dashboard values; startup fails closed on an unchanged production `SESSION_SECRET`; no default production administrator password

**Scale/Scope**: single organization in v1; single control-plane instance; all control-plane queries are org-scoped

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment |
|---|---|
| I Security-first architecture | PASS: boundaries are documented in `docs/ARCHITECTURE.md` and `docs/THREAT_MODEL.md` |
| II Deny-by-default access control | PASS at platform level; application authorization is specified in 004/005 |
| III Real operating-system enforcement | PASS by disclosure: no OS isolation is claimed; see 005 and B-05 |
| VII Test-driven, vertical-slice delivery | PASS for implemented paths; untested operational endpoints are recorded in `docs/TEST_REPORT.md` |
| X Modular architecture | PASS: API modules under `apps/api/src/{auth,routes,services,ws}` |
| XIII Secure defaults | PASS: loopback binding, production secret enforcement, no default production password |
| XIV Least-privilege identity and secrets | PASS: scrypt, encrypted MFA secrets, hashed session tokens (detail in 002) |
| XV Auditability | PASS: audit table and mutation/denial audit paths |
| XVI No fake production functionality | PASS: health/metrics read live database/hub state |
| XVII Backward-compatible API evolution | PASS: `/api/v1` routes and structured errors with request IDs |
| XVIII Reproducible installation | PARTIAL: `pnpm db:setup` and installation docs exist; clean-host reproducibility is not yet evidenced |
| XIX Documentation completeness | PARTIAL: core docs exist; Spec Kit artifact gaps are recorded in `docs/SPECKIT_AUDIT.md` |

No constitutional violation requires a complexity exception.

## Project Structure

### Documentation (this feature)

```text
specs/001-core-platform/
├── spec.md
├── plan.md
└── tasks.md
```

`spec.md` contains the data model, API contracts, threat model and acceptance criteria. Separate `research.md`, `data-model.md`, `contracts/` and `quickstart.md` were not produced for this foundational feature; the gap is recorded in `docs/SPECKIT_AUDIT.md`.

### Source Code (repository root)

```text
apps/api/          Fastify control plane, migrations, seed and WS gateway
apps/web/          React/Vite portal and admin SPA
apps/host-agent/   Windows agent (separate feature 006)
packages/shared/   Types, schemas, permissions and access policy
packages/ui/       Vendored VibeFarsi components and tokens
tests/unit/        Pure unit tests
tests/integration/ Real PostgreSQL/API/WS tests
tests/e2e/         Playwright browser E2E
scripts/           Database, backup, documentation and development tooling
docs/              Architecture, operations, traceability and evidence
```

**Structure Decision**: Modular monolith for the control plane; the web app and Windows agent are separate workspace packages. This matches D-001/D-002 and keeps identity, authorization, broker, transport and audit modules separable.

## Complexity Tracking

No violations.
