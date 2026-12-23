# Feature Specification: Windows Host Agent

**Feature Branch:** `006-windows-host-agent`  
**Status:** VERIFIED VERTICAL SLICE; ISOLATION GATE, FILE TRANSFER AND UNSIGNED SERVICE PACKAGING PARTIAL  
**Created:** 2026-12-02  
**Updated:** 2026-12-03  
**Input:** Phase 4 additions: measured isolation health/gate, server-mediated file transfer and unsigned WinSW/MSI service packaging on top of the verified launch/capture/input agent.

## Summary

Windows agent that enrolls with Ed25519, receives signed launch tickets, launches approved apps, captures app/desktop surfaces, injects input and reconnects. Phase 4 adds a fail-closed isolation gate, file-transfer handling with path confinement, and an unsigned MSI/WinSW service packaging path. The agent still runs as one interactive user; the per-user session-worker split, AppContainer isolation, signed installer and clean-VM service acceptance remain missing.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Real app-only remote session (Priority: P1)

A host enrolls with a one-time token, connects over a signed WebSocket, receives a signed launch ticket, launches the approved app, streams app-only frames and accepts mouse/keyboard input.

**Why this priority:** This is the verified end-to-end vertical slice.

**Independent Test:** `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`, `docs/WINDOWS_REAL_AGENT_TEST.md`, `tests/integration/acceptance.test.ts` frame path and the opt-in real-Windows smoke.

**Acceptance Scenarios:**

1. **Given** a one-time enrollment token, **When** the agent enrolls, **Then** the server stores only the public key and the private key remains local/protected at rest.
2. **Given** a valid signed ticket bound to host/session/app/user/expiry/JTI, **When** the agent launches, **Then** only the approved executable runs.
3. **Given** a launched process window, **When** capture runs, **Then** frames contain the app window and not unrelated windows.
4. **Given** a real browser session, **When** input is sent, **Then** mouse/keyboard events reach the app and a real frame is displayed.

---

### User Story 2 - Fail-closed isolation gate and input ownership (Priority: P1)

The agent reports measured isolation health and refuses a restricted launch when the required profile cannot be proven. Input is sent only when the foreground/target window belongs to the launched process.

**Why this priority:** It prevents an unproven host from being presented as isolated.

**Independent Test:** `tests/unit/agent-isolation-gate.test.ts` (3 passed), `tests/unit/isolation-policy.test.ts` (29 passed), `tests/windows/isolation.test.ts` (6 passed).

**Acceptance Scenarios:**

1. **Given** no structured isolation health, **When** a restricted launch is requested, **Then** the agent refuses before consuming the ticket.
2. **Given** a foreground window not owned by the launched PID, **When** input arrives, **Then** the agent attempts focus once and then drops the input.
3. **Given** an executable not in the approved list or with a changed hash, **When** the agent evaluates it, **Then** the launch is refused.

---

### User Story 3 - Server-mediated file transfer (Priority: P2)

The agent receives a `session.file` request, fetches upload bytes from a one-time relative URL, or posts download bytes to a one-time callback, while confining all paths to the session directory or configured `allowedDirectories`.

**Why this priority:** It is a tested Phase 4 vertical slice and a prerequisite for future file workflows, but not drive redirection.

**Independent Test:** `tests/unit/agent-file-transfer.test.ts`, `tests/integration/file-transfer.test.ts` (6 passed), `tests/windows/file-transfer.test.ts` (1 passed, opt-in).

**Acceptance Scenarios:**

1. **Given** an upload request, **When** the agent fetches the relative URL, **Then** it verifies size/hash, rejects symlinks/directories and writes only inside the per-session directory.
2. **Given** a download path outside `allowedDirectories` or with traversal, **When** the agent resolves it, **Then** the transfer fails closed.
3. **Given** no transfer root configured, **When** `session.file` arrives, **Then** the agent returns `FILE_TRANSFER_ROOT_UNCONFIGURED`.
4. **Given** a one-time token, **When** it is replayed, **Then** the API rejects it with `409 FILE_TOKEN_USED`.

---

### User Story 4 - Windows service packaging (Priority: P2)

An administrator installs the unsigned host-agent MSI, configures enrollment through a Start Menu script, and the demand-start WinSW service runs the agent.

**Why this priority:** Packaging exists, but it is unsigned and not clean-VM tested.

**Independent Test:** `installer/windows/BUILD_EVIDENCE.md`, `installer/windows/README.md`, `installer/windows/SHA256SUMS`; MSI administrative extraction and service registration were inspected, but no clean-VM install/service start was performed.

**Acceptance Scenarios:**

1. **Given** the MSI, **When** it is administratively extracted, **Then** the agent, portable Node, hoisted `node_modules`, WinSW and scripts are present and the service rows exist.
2. **Given** the configure script and a one-time token, **When** enrollment runs, **Then** the DPAPI-protected agent config is written and the token is removed from the service XML.
3. **Given** a clean Windows VM, **When** the MSI is installed, the service starts and an app launches, **Then** acceptance passes. **This has not been performed.**

### Edge Cases

- A single-instance app reuses an existing process; window discovery may fail. No arbitrary-window fallback exists.
- The agent reconnects while a session is running; reconciliation must avoid duplicate launches.
- A private desktop exists but the current capture/input path cannot see it; do not claim interactive private-desktop support.
- The MSI service runs as LocalSystem by default; a dedicated low-privilege account is not configured.
- Enrollment is a post-install step; the MSI does not prompt for a token by design.
- The hoisted production dependency tree is not a minimized per-app dependency set.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Agent MUST enroll with a one-time token and an Ed25519 key; the server MUST store only the public key.
- **FR-002**: Agent MUST authenticate its WebSocket with a signed handshake and pin the control-plane key.
- **FR-003**: Agent MUST verify ticket signature, host, session, app, expiry and JTI replay before launch.
- **FR-004**: Agent MUST launch only the approved executable with fixed admin-supplied args/env and MUST NOT accept an arbitrary path from the browser.
- **FR-005**: Agent MUST assign the process to a Job Object for lifecycle/resource control and reap descendants.
- **FR-006**: Agent MUST capture app-only windows filtered by the launched PID; desktop capture requires explicit desktop app assignment.
- **FR-007**: Agent MUST deliver mouse, wheel, keyboard/Unicode input and reject malformed control messages.
- **FR-008**: Agent MUST provide a text clipboard bridge under policy and accept clipboard messages only from the session's owning host.
- **FR-009**: Agent MUST scan installed applications from the registry and report executable paths.
- **FR-010**: Agent MUST reconnect with running-session reconciliation and heartbeat/last-seen updates.
- **FR-011**: Agent MUST report structured isolation health and capability strings in hello.
- **FR-012**: Agent MUST refuse a restricted launch when health is missing/unhealthy/mismatched, private desktop is required but unavailable, file boundary is not AppContainer, or executable identity is unapproved.
- **FR-013**: Agent MUST check foreground/target window ownership before input and drop input when not owned.
- **FR-014**: Agent MUST handle `session.file` upload/download with relative-URL pinned origin, size/hash checks and path confinement.
- **FR-015**: Agent MUST fail closed when no transfer root is configured.
- **FR-016**: Agent MUST register as a demand-start WinSW service in the unsigned MSI and keep enrollment as a separate configure step.
- **FR-017**: Agent MUST NOT claim per-user session-worker isolation, AppContainer isolation, signed installer acceptance or clean-VM service acceptance until those exist.

### Key Entities

- **host**: enrollment public key, capabilities, isolation health, last-seen.
- **launch ticket**: signed claims bound to host/session/app/user/expiry/JTI.
- **session**: running app, owning host, effective policy snapshot, file transfers.
- **isolation health**: measured checks and primary error code.
- **file transfer**: direction, filename, size, SHA-256, one-time token state, remote path.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Real Windows 11 session evidence exists for launch, app-only capture, input and process-tree cleanup.
- **SC-002**: Isolation gate tests pass (3 agent + 29 policy), and 6/6 opt-in Windows isolation tests pass.
- **SC-003**: File transfer passes 6 integration + agent unit suites + 1 real-Windows filesystem smoke.
- **SC-004**: The unsigned MSI builds and contains the expected service rows/files; this is not clean-VM or signed acceptance.
- **SC-005**: OS isolation, per-user session worker, signed MSI/service and clean-VM install remain listed as gaps.

## Assumptions

- The host is Windows 10/11 x64; Windows Server/RDS is untested.
- The operator explicitly authorizes any test that launches processes; the opt-in Windows suite uses harmless built-ins.
- The control plane is a single instance; multi-instance coordination is out of scope.
- The default isolation mode is `restricted`; demo mode requires `--isolation off`.
- The MSI is build-only and unsigned; no Authenticode certificate is available.

## Security and constraints

- **Signed/authorized launch:** ticket verification and host key pinning remain the authentication boundary.
- **App-only capture is privacy, not isolation:** do not present it as an OS boundary.
- **Job Object is not a security boundary:** it controls lifetime/resources.
- **No arbitrary execution:** admin-defined paths only; approved-executable hash check when configured.
- **No secret leakage:** private key at rest (DPAPI/AES-GCM fallback), no ticket/key logging, child environment allow-listed.
- **Honest packaging:** MSI is unsigned and not clean-VM tested; service runs as LocalSystem by default.
- **No licensing bypass:** multi-user Windows requires RDS or per-VM isolation.

## Acceptance evidence

- `docs/WINDOWS_ACCEPTANCE_EVIDENCE.md`
- `docs/WINDOWS_REAL_AGENT_TEST.md`
- `docs/WINDOWS_ISOLATION_IMPLEMENTATION.md`
- `docs/FILE_TRANSFER.md`
- `tests/integration/acceptance.test.ts`
- `tests/unit/agent-isolation-gate.test.ts` (3 passed)
- `tests/unit/isolation-policy.test.ts` (29 passed)
- `tests/windows/isolation.test.ts` (6 passed, opt-in)
- `tests/unit/agent-file-transfer.test.ts`
- `tests/windows/file-transfer.test.ts` (1 passed, opt-in)
- `installer/windows/BUILD_EVIDENCE.md`
- `installer/windows/README.md`

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible. The MSI/service and isolation primitives are partial deliverables, not OS isolation or signed-installer acceptance.
