# Feature Specification: Application Publishing

**Feature Branch:** `004-application-publishing`  
**Status:** IMPLEMENTED/TESTED (core); SERVER-MEDIATED FILE TRANSFER TESTED VERTICAL SLICE; DRIVE REDIRECTION BLOCKED  
**Created:** 2026-12-02  
**Updated:** 2026-12-03  
**Input:** Phase 4 addition: server-mediated session file transfer under the per-application policy, plus the existing catalog/assignment/schedule/policy core.

## Summary

Admin catalog of Windows applications with allowlisted launch definitions, user/group allow and explicit deny assignments, schedules, per-assignment policy tightening, instance limits and revocation. Phase 4 adds a server-mediated upload/download path for a running session; it is **not** drive redirection and **not** a malware/DLP boundary.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Publish and assign an application (Priority: P1)

An administrator publishes an absolute executable path with fixed arguments/environment/working directory, assigns it to a user or group, and the user launches only that application.

**Why this priority:** This is the core publishing contract and the basis for server-side authorization.

**Independent Test:** `tests/unit/access.test.ts`, `tests/integration/acceptance.test.ts`, `tests/integration/application-patch.test.ts`.

**Acceptance Scenarios:**

1. **Given** an administrator creates an application, **When** the form is submitted, **Then** the app persists with its allowlisted executable path and security fields.
2. **Given** USER_A has one assigned app and USER_B has another, **When** USER_A opens the portal, **Then** USER_A sees only their assigned tile and cannot launch USER_B's app through the API.
3. **Given** a PATCH that omits security fields, **When** the admin updates display metadata, **Then** the omitted security fields are preserved.

---

### User Story 2 - Schedules, policy tightening and revocation (Priority: P1)

An administrator restricts an application to a schedule, tightens clipboard/file policy per assignment, limits concurrent instances, and revokes a live session when access changes.

**Why this priority:** These controls are server-enforced and must not be bypassable by a modified client.

**Independent Test:** `tests/unit/access.test.ts`, `tests/integration/schedule-enforcement.test.ts`, `tests/integration/instance-limit.test.ts`, `tests/integration/acceptance.test.ts`.

**Acceptance Scenarios:**

1. **Given** an assignment outside its allowed window, **When** the user tries to launch, **Then** the launch is denied server-side and audited.
2. **Given** a live session whose assignment is removed or whose schedule becomes excluded, **When** the broker re-evaluates, **Then** the session is terminated.
3. **Given** two concurrent launches for the same user/app with an instance limit of one, **When** both requests arrive, **Then** one succeeds and one receives `409`.

---

### User Story 3 - Server-mediated session file transfer (Priority: P2)

The owner of a running session uploads a file to an agent-managed per-session directory, or requests a file from a policy-allowed host directory, through the session dialog.

**Why this priority:** It is a tested vertical slice added in Phase 4, but it is not drive redirection and must not be presented as a file-system security boundary.

**Independent Test:** `tests/integration/file-transfer.test.ts` (6 passed), `tests/unit/agent-file-transfer.test.ts`, `tests/unit/file-transfer-token.test.ts`, `tests/unit/file-transfer-validation.test.ts`, `tests/unit/file-transfer-policy.test.ts`, and the opt-in `tests/windows/file-transfer.test.ts` real-Windows filesystem smoke.

**Acceptance Scenarios:**

1. **Given** a running session with `fileTransfer=both`, **When** the owner uploads a file within the size/extension policy, **Then** the API spools and hashes it, the agent writes it inside the per-session directory, and `file.completed` is audited.
2. **Given** `fileTransfer=disabled` or a one-way policy, **When** the user requests the disallowed direction, **Then** the request is denied server-side before any bytes move.
3. **Given** a download path outside `allowedDirectories` or containing traversal/symlink components, **When** the agent resolves it, **Then** the transfer fails closed.
4. **Given** a one-time transfer token, **When** it is presented a second time, **Then** the database state transition rejects it and the replay is audited.
5. **Given** USER_B requests USER_A's transfer content, **When** the API checks ownership, **Then** it returns `404`.

### Edge Cases

- A file extension is allowed but the content is executable; the current implementation does not sniff content and must not be treated as malware scanning.
- The agent has no transfer root configured; every `session.file` request must fail closed with `FILE_TRANSFER_ROOT_UNCONFIGURED`.
- The spool fills disk; quota/retention/sweepers must fail the transfer rather than silently succeed.
- A symlink or junction is created between check and write; this is a residual local TOCTOU risk documented in `docs/FILE_TRANSFER.md`.
- A multi-instance control plane has no shared spool; this is not supported and must be documented.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST store an absolute executable path, fixed arguments, working directory and environment per application; users MUST NOT supply arbitrary paths or arguments.
- **FR-002**: System MUST support user and group allow assignments and explicit deny assignments, with deny taking precedence.
- **FR-003**: System MUST evaluate access server-side at launch and MUST re-evaluate schedules and policy on reconnect.
- **FR-004**: System MUST support per-assignment policy tightening; an override MUST NOT widen the base application policy.
- **FR-005**: System MUST enforce instance limits and idle/max session timeouts.
- **FR-006**: System MUST revoke active sessions when assignment, application or policy access changes.
- **FR-007**: System MUST audit publishing, assignment, policy, schedule, launch, denial and revocation changes.
- **FR-008**: System MUST expose an effective-access preview that reports allow/deny, reason and policy.
- **FR-009**: System MUST support `fileTransfer` direction (`disabled`/`upload`/`download`/`both`), size ceiling, extension allow-list, sanitized basename path shape and session ownership.
- **FR-010**: System MUST stream upload bytes to a hashed spool with a hard byte cap and MUST verify the browser-provided SHA-256.
- **FR-011**: System MUST read download bytes only from the agent-managed session directory or configured `allowedDirectories`, with real-path containment, size cap and hash verification.
- **FR-012**: System MUST use one-time HMAC-signed transfer URLs bound to transfer/session/host/direction/expiry; the agent MUST resolve relative URLs against its pinned control-plane origin and MUST reject absolute/`//` URLs.
- **FR-013**: System MUST enforce one-time token use through an atomic database state transition, not only signature validation.
- **FR-014**: System MUST audit file request/denial/completion/failure without file content or token material.
- **FR-015**: Drive redirection, virtual drive letters, malware/DLP/content scanning, admin transfer browsing, per-org quota and shared spool/HA MUST remain visibly unimplemented. Resumable/cancel transfers and a capped inert preview are delivered and tested (see `docs/FILE_TRANSFER.md`).

### Key Entities

- **applications**: executable definition, kind, display metadata, base policy, enabled state.
- **application_assignments**: user/group, allow/deny, schedule and policy override.
- **sessions**: owner, host, app, effective policy snapshot and state.
- **file_transfers**: direction, filename, size, SHA-256, state, one-time token state, spool/remote path, audit linkage.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Core publishing/assignment/deny/schedule/policy tests pass (`tests/unit/access.test.ts`, `tests/integration/acceptance.test.ts`, `application-patch.test.ts`, `schedule-enforcement.test.ts`, `instance-limit.test.ts`).
- **SC-002**: File transfer passes 6 integration tests, 12 unit tests across four suites, and the opt-in real-Windows filesystem smoke.
- **SC-003**: A disabled/one-way policy denies before bytes move; traversal/symlink/size violations are rejected; a replayed token returns a conflict; a cross-user transfer returns `404`.
- **SC-004**: No file content or token material appears in audit rows.
- **SC-005**: Drive redirection, malware/DLP scanning and real-application Open/Save acceptance remain listed as gaps, not completion claims.

## Assumptions

- The host agent is connected and has a configured transfer root for file transfer; otherwise it fails closed.
- The control plane is single-instance with a local spool; multi-instance shared storage is out of scope.
- The per-session directory is protected by deployment ACLs, but this is not a per-user OS boundary.
- Application definitions are admin-managed; no signed app package format exists yet.
- A schedule timezone is configured per deployment.

## Security and constraints

- **Server-side enforcement:** hiding a tile or disabling a button is never authorization.
- **Defense in depth:** the agent re-checks direction, filename, extension, size and path containment; the control plane still owns policy.
- **No arbitrary execution:** the agent never accepts an executable path from the browser.
- **No false file-boundary claim:** app-only capture and per-session folders are not drive redirection or an OS sandbox.
- **No malware guarantee:** extension checks are not content checks; antivirus/DLP is absent.
- **Honest acceptance:** the real-Windows smoke exercises filesystem primitives, not a real application writing through a file dialog.

## Acceptance evidence

- `tests/unit/access.test.ts`
- `tests/integration/acceptance.test.ts`
- `tests/integration/application-patch.test.ts`
- `tests/integration/schedule-enforcement.test.ts`
- `tests/integration/instance-limit.test.ts`
- `tests/integration/file-transfer.test.ts` (6 passed)
- `tests/unit/agent-file-transfer.test.ts`
- `tests/unit/file-transfer-token.test.ts`
- `tests/unit/file-transfer-validation.test.ts`
- `tests/unit/file-transfer-policy.test.ts`
- `tests/windows/file-transfer.test.ts` (opt-in real-Windows filesystem smoke, 1 passed)
- `docs/FILE_TRANSFER.md`

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible. The file-transfer slice is not drive redirection, malware scanning or a per-user filesystem boundary.
