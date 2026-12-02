# Development guide

## Setup
See `docs/INSTALLATION_GUIDE_EN.md`. Node 22, pnpm 8, PostgreSQL 16, Windows for agent work.

## Structure
- `apps/api`: Fastify routes, auth, policy, sessions, WS gateway, DB migrations.
- `apps/web`: React/Vite portal/admin, VibeFarsi UI, session canvas, PWA.
- `apps/host-agent`: Windows launch/capture/input/inventory agent.
- `packages/shared`: TS types, Zod schemas, permission vocabulary, access policy, protocol.
- `packages/ui`: vendored VibeFarsi components and theme.
- `tests`: unit/integration; real-host checks are opt-in/manual.
- `scripts/docs`: spec/matrix generators; `scripts/research`: VibeFarsi provenance fetch.
- `specs`, `docs`, `research`, `.project-state`.

## Change workflow
1. Read `AGENTS.md`, `.project-state/CURRENT_PHASE.md`, `NEXT_ACTION.md`.
2. Pick the highest-priority unblocked task.
3. Read its spec and acceptance criteria.
4. Make the smallest complete change; update migrations only by adding new files.
5. Add/extend tests (positive + negative + security for auth/policy).
6. Run:
```powershell
pnpm typecheck
pnpm test
pnpm --filter @netplus/web build
pnpm --filter @netplus/host-agent typecheck
```
7. Update feature matrix (`python scripts/docs/generate_matrix.py` after editing its data), project state and evidence.
8. Commit a meaningful checkpoint.

## Coding rules
- TypeScript strict; ESM; no `any` in new code unless justified.
- Validate every external input with Zod (shared schemas).
- Never trust tenant/user IDs from the client; always scope DB queries by `org_id` / authenticated subject.
- Mutating cookie routes call `assertCsrf`; permission routes call `requirePermission`.
- Use parameterized SQL; never string-concatenate user input.
- Audit sensitive mutations/denials.
- Never log tokens/passwords/clipboard.
- The agent must never accept executable paths from the client; use only signed broker app definitions.
- UI uses VibeFarsi tokens/components; no shadcn primary system; Persian-first and logical CSS.
- Do not add fake data or mock production behavior. Test doubles live under `tests/helpers` and are labelled.

## Database changes
Add `apps/api/migrations/NNN_description.sql`. The runner stores checksums; never edit an applied migration. Add a test or verification query. Consider indexes and org scoping for new tables.

## Adding an API route
- Place in the appropriate route module; `parseBody` with a shared schema.
- Use `requirePermission`/`requireAuth`, `assertCsrf` for mutations.
- Return structured errors via `ApiError` and audit.
- Add integration test(s) and update API docs/OpenAPI/matrix.

## Adding an agent capability
- Extend protocol schemas/types.
- Authenticate and authorize before acting; validate payload bounds.
- Enforce policy on both control plane and agent.
- Add a real Windows test or clearly gated opt-in test; never claim from a compile.

## UI
- Fetch actual VibeFarsi components if needed; record provenance.
- Use Persian digits for display, LTR isolation for technical values, Jalali dates.
- Verify RTL/LTR + light/dark + keyboard focus; don't mirror remote pixels.

## Tests and evidence
- `tests/unit` for pure logic; `tests/integration` for DB/API/WS with real Postgres.
- `tests/**` must not target `netplus` (production/dev DB); only `_test` and the helper enforces it.
- For real Windows, record commands/screenshots in `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`.
- A passing unit test does not prove OS enforcement; mark accordingly.

## Release
No signed release process exists yet. The unsigned Electron EXEs were rebuilt after the dependency upgrade, and the final 17:10 release bundle includes the current 20:10 EXEs. Before release: harden TLS/isolation, sign and test installers, wire a maintained dependency CVE programme and commission an independent pentest (point-in-time `pnpm audit --prod` is clean; SBOM has 119 production components), verify backup restore/retention, accessibility and browser/mobile matrix. See `docs/KNOWN_LIMITATIONS.md`.

## Code navigation with Graphify

Graphify is installed and a local code graph can be built without an LLM:

```powershell
graphify extract . --code-only --out .
graphify cluster-only . --no-viz --no-label
graphify query "Where is session authorization enforced?" --budget 2000
graphify god-nodes --top 12
```

See `docs/CODE_GRAPH.md`. `graphify-out/` is local and gitignored.
