# Feature Specification: Core Platform

**Feature Branch:** `001-core-platform`  
**Feature ID:** 001  
**Created:** 2026-12-02  
**Status:** Implemented/Tested (core scope)  
**Traceability:** Platform foundation is tracked by `.project-state/TASK_QUEUE.json` feature `PLATFORM-001` / task `T-001`; it is not a TSplus parity row in `docs/FEATURE_MATRIX.json`. See `docs/SPECKIT_AUDIT.md`.  
**Input:** Stand up a PostgreSQL-backed modular control plane for NetPlus with migrations, typed configuration, structured errors, audit foundation and reproducible development setup.

## User Scenarios & Testing

### User Story 1 — Boot a clean installation (Priority: P1)
An operator clones the repository, creates the database, configures `.env`, runs migrations/seed and starts the API and web UI.

**Independent test:** `pnpm db:setup` followed by `pnpm test` and `pnpm --filter @netplus/web build` from a clean checkout with PostgreSQL available.

**Acceptance scenarios**
1. Given an empty `netplus` database, when migrations run, then all tables and the schema-migration ledger exist exactly once.
2. Given a second migration run, when no files changed, then zero migrations are applied and checksums match.
3. Given an edited applied migration, when migrations run, then the runner fails loudly instead of silently diverging.
4. Given a production environment without a changed `SESSION_SECRET`, when the API starts, then startup fails.
5. Given a request failure, when the API responds, then a structured error with code/message/requestId is returned.

### User Story 2 — Observe a working control plane (Priority: P1)
An operator can check `/health`, `/metrics` and admin overview without fake values.

**Acceptance scenarios**
1. `/health` reports database reachability and online agent count from live state.
2. `/metrics` reports counts from PostgreSQL and the in-memory agent hub.
3. Admin overview is scoped to the caller's organization.

## Functional requirements

- FR-001: Strict TypeScript, ESM, pnpm workspace.
- FR-002: PostgreSQL connection pool, parameterized queries, transactional helpers.
- FR-003: Versioned SQL migrations with checksums.
- FR-004: Seed an organization, system roles, and one bootstrap administrator without a predictable production password.
- FR-005: Environment validation with production secret enforcement.
- FR-006: Structured errors, request IDs, audit table, capacity for monitoring.
- FR-007: Static web build served by the API in production with SPA fallback.
- FR-008: Graceful shutdown of HTTP/WS/DB.

## Non-functional requirements
- P95 health response under 100 ms on the local host.
- No secrets in logs or API responses.
- Startup must fail closed on invalid configuration.

## Data model
`organizations`, `roles`, `users`, `user_roles`, `groups`, `group_members`, `settings`, `audit_events`, `alerts`, `backup_jobs`, `schema_migrations`.

## API contracts
`GET /health`, `GET /metrics`, `GET /api/v1/public/branding`, admin overview/settings/audit endpoints.

## Acceptance criteria
- Migrations idempotent and checksum-verified.
- Seed creates roles and one admin; re-running is safe.
- All modules typecheck; production web build succeeds.
- No fake dashboard counts: all values originate from DB or hub.

## Testing requirements
- Unit: config validation, migrations if isolated.
- Integration: health, migrations/seed, admin overview with real Postgres.
- Manual: start API and serve built SPA.

## Source evidence
- TSplus documentation: built-in web server, admin tool, server management, logs/backup sections (docs.tsplus.net v19).
- Internal architecture decisions D-001/D-002.

## Threat model (summary)
- DB injection → parameterized queries.
- Misconfiguration → startup validation.
- Secret leakage → redaction, no secrets in responses.
- Unauthenticated operational endpoints → health only exposes aggregate status; deployment must restrict `/metrics` at the proxy if needed.

## Status and evidence
`IMPLEMENTED`, `TESTED`. See `.project-state/COMPLETED_TASKS.json` and `docs/TEST_REPORT.md`.
