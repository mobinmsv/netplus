# Tasks: Core Platform

**Input**: Design documents from `specs/001-core-platform/`

**Prerequisites**: `plan.md`, `spec.md`

**Tests**: Required for migrations, configuration, health and admin scoping. Unimplemented test tasks remain unchecked.

**Organization**: Tasks are grouped by the two user stories in `spec.md`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story the task belongs to (`US1`, `US2`)
- Include exact file paths

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Workspace and control-plane foundation

- [x] T001 Create the pnpm workspace, strict TypeScript base config and root scripts in `pnpm-workspace.yaml`, `tsconfig.base.json`, `package.json`
- [x] T002 Bootstrap the Fastify API in `apps/api/src/app.ts` and `apps/api/src/index.ts`
- [x] T003 Configure the PostgreSQL pool and SQL migration runner in `apps/api/src/db/index.ts` and `apps/api/src/db/migrate.ts`
- [x] T004 Implement organization, role and bootstrap-admin seed in `apps/api/src/db/seed.ts`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Cross-cutting configuration, error, audit and serving behavior

- [x] T005 Validate environment configuration and fail closed on an unchanged production `SESSION_SECRET` in `apps/api/src/config.ts`
- [x] T006 Record applied migrations with checksums and refuse edited history in `apps/api/src/db/migrate.ts`
- [x] T007 Implement structured API errors and request IDs in `apps/api/src/lib/errors.ts`
- [x] T008 Create the audit table/helper and record sensitive mutations in `apps/api/src/lib/audit.ts`
- [x] T009 Serve the built SPA in production and shut down HTTP/WS/DB gracefully in `apps/api/src/app.ts` and `apps/api/src/index.ts`

**Checkpoint**: Foundation is usable by the identity, publishing and broker features.

---

## Phase 3: User Story 1 - Boot a clean installation (Priority: P1)

**Goal**: An operator can configure `.env`, run migrations/seed and start the API/web build.

**Independent Test**: `pnpm db:setup`, `pnpm test` and `pnpm --filter @netplus/web build` on a clean checkout with PostgreSQL available.

- [x] T010 [US1] Add a real-PostgreSQL integration harness that runs migrations and seed before API tests in `tests/helpers/server.ts`
- [ ] T011 [US1] Add an automated migration idempotency/checksum test (not present yet)
- [ ] T012 [US1] Verify a clean checkout on a second host (not evidenced yet)
- [x] T013 [US1] Implement production secret rejection in `apps/api/src/config.ts`
- [ ] T014 [US1] Add a dedicated automated test for production secret rejection (not present yet)

**Checkpoint**: Migration/seed path is exercised by integration tests; clean-host reproducibility remains unverified.

---

## Phase 4: User Story 2 - Observe a working control plane (Priority: P1)

**Goal**: `/health`, `/metrics` and the admin overview report live state, never fake values.

**Independent Test**: Start the API against PostgreSQL and compare `/health`, `/metrics` and the admin overview with database/hub state.

- [x] T015 [US2] Implement `/health` with database reachability and online-agent count
- [x] T016 [US2] Implement `/metrics` from PostgreSQL and the in-memory agent hub
- [x] T017 [US2] Scope the admin overview to the caller's organization
- [ ] T018 [US2] Add automated integration tests for `/health`, `/metrics` and admin overview scoping (not present yet)
- [ ] T019 [US2] Restrict `/metrics` at the reverse proxy or add a scrape-token deployment guide

**Checkpoint**: Endpoints are implemented and manually exercised; dedicated automated coverage is still missing.

---

## Phase 5: Polish & Cross-Cutting Concerns

- [x] T020 Run workspace typecheck and production web/API/agent builds (`docs/TEST_REPORT.md`)
- [x] T021 Document architecture, security, API and installation (`docs/ARCHITECTURE.md`, `docs/SECURITY_ARCHITECTURE.md`, `docs/API_DOCUMENTATION.md`, `docs/INSTALLATION_GUIDE_EN.md`)
- [ ] T022 Add an automated schema drift/upgrade test
- [ ] T023 Complete the installed Spec Kit artifact chain for this feature (separate `research.md`, `data-model.md`, `contracts/`, `quickstart.md`); the gap is recorded in `docs/SPECKIT_AUDIT.md`

---

## Dependencies & Execution Order

- Phase 1 has no dependencies.
- Phase 2 depends on Phase 1.
- US1 and US2 depend on Phase 2 and can proceed independently.
- Polish depends on the desired user stories.

## Evidence

- `.project-state/COMPLETED_TASKS.json` entry `T-001`
- `docs/TEST_REPORT.md` (44-test run and build/typecheck record)
- `pnpm db:setup`, `pnpm test`, `pnpm --filter @netplus/web build`

## Notes

- `[x]` reflects implementation or evidence that already exists in the repository. No new acceptance evidence was fabricated during this audit.
- Unchecked tasks are real remaining gaps; they must not be marked complete without a test or recorded manual evidence.
