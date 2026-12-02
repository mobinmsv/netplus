# Implementation Plan: Application Publishing

**Branch:** `004-application-publishing` | **Date:** 2026-12-03 | **Spec:** `specs/004-application-publishing/spec.md`

**Input:** Phase 4 addition: server-mediated session file transfer under the existing application/policy model.

## Summary

Keep the existing catalog/assignment/schedule/policy core and add a server-mediated file-transfer vertical slice:

1. The API evaluates the effective application policy and session ownership before any bytes move.
2. Uploads stream into a hashed spool; downloads are read only from agent-approved roots.
3. One-time HMAC tokens are bound to transfer/session/host/direction/expiry and consumed atomically.
4. The agent re-enforces path confinement and fails closed without a transfer root.

## Technical Context

**Language/Version:** TypeScript on Node.js 22; React 18/Vite; PostgreSQL 16.  
**Primary Dependencies:** Fastify raw `application/octet-stream` parser, `pg`, Zod, Node `crypto`, `fs/promises`; host agent `ws`, `zod`.  
**Storage:** `applications`, `application_assignments`, `sessions`, `file_transfers`; local spool under `FILE_TRANSFER_DIR`; agent per-session directory under the configured transfer root.  
**Testing:** Vitest unit/integration with real PostgreSQL; opt-in Windows filesystem smoke.  
**Target Platform:** Control plane/server plus Windows host agent; browser session dialog.  
**Project Type:** Modular monolith plus host agent.  
**Performance Goals:** Streaming upload with a hard cap; no full-file buffering in memory; bounded active transfers per session.  
**Constraints:** No drive redirection, no malware/DLP, no shared spool/HA, no arbitrary write path, no token/content logging.  
**Scale/Scope:** Single control-plane instance; per-org quota and multi-instance spool are out of scope.

## Constitution Check

- **Security-first:** browser, control plane, agent and filesystem are separate boundaries.
- **Deny by default:** no assignment = no launch; no policy direction = no transfer.
- **Real OS enforcement:** not claimed; the per-session directory is not an OS sandbox.
- **Evidence-based parity:** the vertical slice is TESTED, not called drive redirection.
- **Least privilege and secrets:** one-time HMAC tokens, no file content in audit/logs.
- **No fake production functionality:** every UI row reflects an API result; no mock transfer path.
- **Documentation completeness:** `docs/FILE_TRANSFER.md` records limits and residual risks.

**Result:** PASS. Drive redirection remains blocked under B-12; no complexity exception is requested.

## Project Structure

### Documentation (this feature)

```text
specs/004-application-publishing/
├── spec.md
├── plan.md
└── tasks.md
```

The project uses a lightweight profile; `research.md`, `data-model.md`, `contracts/` and `quickstart.md` are not present. Operational detail is in `docs/FILE_TRANSFER.md`.

### Source Code (repository root)

```text
apps/api/src/
├── routes/admin-applications.ts
├── routes/file-transfers.ts
├── services/file-transfer.ts
├── services/file-transfer-tokens.ts
└── services/session-policy.ts

apps/host-agent/src/
└── file-transfer.ts

apps/web/src/
├── components/SessionFilesDialog.tsx
└── pages/ApplicationEditorPage.tsx

packages/shared/src/
└── files.ts

tests/
├── integration/acceptance.test.ts
├── integration/application-patch.test.ts
├── integration/schedule-enforcement.test.ts
├── integration/instance-limit.test.ts
├── integration/file-transfer.test.ts
├── unit/access.test.ts
├── unit/agent-file-transfer.test.ts
├── unit/file-transfer-token.test.ts
├── unit/file-transfer-validation.test.ts
├── unit/file-transfer-policy.test.ts
└── windows/file-transfer.test.ts
```

**Structure Decision:** Extend the existing publishing module and host agent; no new service.

## Approach

1. **Policy first:** compute the effective application policy (base + assignment override) and intersect it with the current policy at transfer time.
2. **Upload:** accept raw octet-stream, validate CSRF/ownership/status/host/policy/name/extension/size/quota/active-count, stream to a hashed spool with a cap, then mark `pending` and notify the owning host.
3. **Download:** validate path shape/server policy, sign a one-time callback URL, let the agent resolve real paths under `allowedDirectories`/session directory, POST bytes to the callback, verify hash/size and store a short-lived spool.
4. **Tokens:** HKDF-derived HMAC key, claims bound to transfer/session/host/direction/expiry; relative URL pinned to the agent's control-plane origin; DB atomic one-time claim.
5. **Audit:** request/denial/completion/failure/download events without content or token material.
6. **Disclosure:** keep drive redirection, malware/DLP, preview, resume/cancel, admin browser, per-org quota and shared spool as open gaps.

## Verification

```powershell
pnpm exec vitest run tests/integration/file-transfer.test.ts
pnpm exec vitest run tests/unit/file-transfer-validation.test.ts tests/unit/file-transfer-token.test.ts tests/unit/agent-file-transfer.test.ts tests/unit/file-transfer-policy.test.ts
$env:NETPLUS_REAL_FILE_TRANSFER="1"; pnpm exec vitest run --config vitest.windows.config.ts tests/windows/file-transfer.test.ts
```

Expected evidence: 6 integration tests, 12 unit tests, 1 real-Windows filesystem smoke. The core publishing/schedule/instance tests remain in `tests/integration` and `tests/unit`.

## Complexity Tracking

No constitution violation. The one-time token and spool add complexity, but a direct browser-to-agent path would bypass control-plane policy and audit.

## Post-Phase 4 gaps

- Drive redirection/virtual drive letters; Open/Save dialog integration.
- Antivirus/content disarm/DLP and file-type sniffing.
- Preview, resumable/parallel chunks, cancellation UI and admin transfer history.
- Per-org disk quota and shared spool/HA for multi-instance control planes.
- Real-application file-dialog acceptance and physical-device/browser E2E of the dialog.
