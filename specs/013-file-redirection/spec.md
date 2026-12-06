# Feature Specification: File and Device Redirection

**Feature Branch:** `013-file-redirection`  
**Status:** BLOCKED (drive/device redirection); SERVER-MEDIATED SESSION FILE TRANSFER PARTIAL IN `004-application-publishing`  
**Created:** 2026-12-02  
**Updated:** 2026-12-03  
**Input:** Phase 4 server-mediated file transfer is a separate tested vertical slice, not drive redirection. This group remains blocked for the redirection capabilities.

## Summary

Policy-controlled upload/download, clipboard/file payloads, audio, drives, printers, smart cards and USB where supported.

Phase 4 implemented **server-mediated session file transfer** (upload to a per-session directory, download from policy-allowed host directories, one-time tokens, agent path confinement). That work is specified and traced under `004-application-publishing` and `FILE-001`; it is **not** drive redirection and does not provide a virtual drive, file-dialog integration or malware/DLP scanning.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Server-mediated session file transfer (Priority: P2)

The owner of a running session uploads a file to the agent's per-session directory or downloads a file from a policy-allowed host directory through the session dialog. This slice is implemented and tested under `004-application-publishing`; it is repeated here only as a cross-reference and must not be read as drive redirection.

**Why this priority:** It is the only transfer capability with real tests, but it is a server-mediated policy path, not a mapped drive or a file-dialog integration.

**Independent Test:** `tests/integration/file-transfer.test.ts` (6 passed), `tests/unit/agent-file-transfer.test.ts`, `tests/unit/file-transfer-token.test.ts`, `tests/unit/file-transfer-validation.test.ts`, `tests/unit/file-transfer-policy.test.ts` (12 unit total) and the opt-in `tests/windows/file-transfer.test.ts` (1 passed). See `docs/FILE_TRANSFER.md`.

**Acceptance Scenarios:**

1. **Given** a running session with `fileTransfer=both`, **When** the owner uploads a file within policy, **Then** the API spools and hashes it, the agent writes it inside the per-session directory and completion is audited.
2. **Given** a disabled or one-way transfer policy, **When** the user requests the disallowed direction, **Then** the request is denied before bytes move.
3. **Given** a path outside the session directory or `allowedDirectories`, or one containing traversal/symlink components, **When** the agent resolves it, **Then** the transfer fails closed.
4. **Given** a one-time transfer token, **When** it is presented twice, **Then** the atomic database transition rejects the replay.

---

### User Story 2 - Drive redirection and real file dialogs (Priority: P1)

A user expects a mapped/virtual drive or an Open/Save dialog inside the remote application to read and write local client files.

**Why this priority:** This is the actual redirection requirement and remains unimplemented. A server-mediated upload dialog is not a substitute.

**Independent Test:** None. This requires a signed Windows client/driver, a configured drive mapping, real application Open/Save dialog acceptance and an isolated test host. No such implementation or evidence exists.

**Acceptance Scenarios:**

1. **Given** an authorized policy and a connected Windows client, **When** the session starts, **Then** a virtual drive/drive letter is visible inside the remote application with the documented ownership and audit behavior.
2. **Given** a path outside the authorized local roots, **When** the remote application requests it through the redirected drive, **Then** access is denied and audited.
3. **Given** a real application Open/Save dialog, **When** the user selects a redirected path, **Then** the operation succeeds only within policy and leaves an audit record.
4. **Given** a disconnected client, **When** the remote application accesses the redirected drive, **Then** the operation fails cleanly without hanging the session.

---

### User Story 3 - Audio, device and clipboard-payload redirection (Priority: P2)

A user expects audio output, microphone, webcam, smart card, USB or printer redirection, and clipboard image/file payloads.

**Why this priority:** These remain blocked under B-12/B-13 and must stay visibly unimplemented.

**Independent Test:** None. Each capability needs native media/driver work and real-device acceptance; text clipboard under `006` is not file/image clipboard.

**Acceptance Scenarios:**

1. **Given** an authorized audio policy, **When** the remote application plays sound, **Then** audio is delivered to the browser/client with measured latency and no false end-to-end-encryption claim.
2. **Given** microphone/webcam permission, **When** the application opens the device, **Then** only the authorized device is exposed and the event is audited.
3. **Given** clipboard image/file policy, **When** the user copies a payload, **Then** the payload is transferred only when policy allows it and size/type limits are enforced.
4. **Given** an unsupported smart card/USB device, **When** the application probes it, **Then** it is absent rather than silently exposed.

### Edge Cases

- The agent has no transfer root configured; every transfer request must fail closed.
- The spool fills or the session quota is exhausted; the transfer fails rather than silently truncating.
- A symlink/junction is swapped between validation and write; this residual TOCTOU risk is documented for the transfer slice.
- A redirected drive is accessed while the client sleeps/reconnects; the operation must time out cleanly.
- A file is renamed to an allowed extension but contains executable content; extension checks are not content scanning.
- Clipboard text is supported, but image/file payloads must not be advertised as working.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST provide the server-mediated upload/download slice through `004-application-publishing` with policy, size/extension, ownership, audit and one-time-token enforcement.
- **FR-002**: System MUST NOT describe the server-mediated transfer slice as drive redirection, a virtual drive, a mapped drive letter or an OS file boundary.
- **FR-003**: A future drive-redirection implementation MUST use a signed Windows client/driver, explicit local-root authorization and server-side policy; it MUST NOT expose arbitrary host filesystem paths.
- **FR-004**: System MUST enforce canonical path authorization and reject traversal/symlink components for downloads; uploads MUST stay inside the per-session directory.
- **FR-005**: System MUST use one-time HMAC-signed transfer tokens bound to transfer/session/host/direction/expiry and reject replay through an atomic state transition.
- **FR-006**: System MUST keep text clipboard support separate from clipboard image/file payloads; the latter MUST remain unimplemented until a size/type/policy design exists.
- **FR-007**: System MUST keep audio output, microphone, webcam, smart card, USB and printer redirection unimplemented until native/device acceptance exists.
- **FR-008**: System MUST NOT claim malware/DLP/content-disarm protection; extension and size checks are not content scanning.
- **FR-009**: System MUST keep an admin transfer browser and admin transfer history unimplemented until delivered and tested. Preview (inert text/image, 512 KB cap), chunked resumable transfers and owner cancellation ARE delivered and tested (FR-014a).
- **FR-014a**: Chunked uploads MUST append only at the server-confirmed offset, MUST keep accepted bytes across a failed chunk, and MUST verify size and SHA-256 before dispatch. Cancellation MUST delete the spool and MUST make the one-time agent token unclaimable.
- **FR-010**: System MUST keep shared spool/HA and per-organization storage quotas unimplemented until a multi-instance storage design exists.
- **FR-011**: System MUST fail closed when the transfer root, session ownership, policy or one-time token state is missing/invalid.
- **FR-012**: System MUST audit transfer request/denial/completion/failure without file content or token material.
- **FR-013**: Drive/device/audio redirection, real Open/Save dialog integration, malware scanning and shared spool/HA MUST remain visibly blocked until real acceptance evidence exists.

### Key Entities

- **file_transfers**: direction, filename, size, SHA-256, state, one-time token state, spool/remote path, audit linkage; owned by `004`.
- **session directory / allowedDirectories**: agent-side roots used by the transfer slice; not a virtual drive.
- **Future redirected drive**: client-driver mapping, local root, policy and audit identity; not implemented.
- **Future device bridge**: audio/microphone/webcam/smart-card/USB route; not implemented.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The transfer slice passes 6 integration tests, 12 unit tests and the opt-in real-Windows filesystem smoke; `docs/FILE_TRANSFER.md` records the evidence.
- **SC-002**: Disabled/one-way policy denies before bytes move; traversal/symlink/size violations fail closed; a replayed token is rejected; a cross-user transfer returns `404`.
- **SC-003**: No file content or token material appears in audit rows.
- **SC-004**: No UI, matrix row or document claims drive redirection, virtual drive letters, Open/Save dialog integration, malware/DLP scanning or device redirection from the transfer slice.
- **SC-005**: Drive/device/audio redirection remains listed as blocked, not counted as complete.

## Assumptions

- The tested transfer slice remains owned by `004-application-publishing`; this group cross-references it rather than duplicating the implementation.
- A future drive redirection feature needs a signed Windows client/driver and an isolated Windows lab; neither exists today.
- The same Windows user can access files outside the session directory; AppContainer/alternate identity is a separate isolation problem (B-05).
- The control plane is single-instance with local spool; shared spool/HA is out of scope.

## Security and constraints

- **Do not conflate file transfer with drive redirection.** The tested slice is not an OS file boundary and not a malware scanner.
- **No device redirection.** Do not expose UI labels as working.
- **No arbitrary write path.** The agent writes only inside the per-session directory or configured allowed roots.
- **No false isolation claim.** Per-session folders and app-only capture do not isolate the same Windows user.
- **Honest acceptance:** the real-Windows smoke exercises filesystem primitives, not a real application file dialog or a mapped drive.

## Acceptance evidence

- `docs/FILE_TRANSFER.md`
- `tests/integration/file-transfer.test.ts` (6 passed)
- `tests/unit/agent-file-transfer.test.ts`
- `tests/unit/file-transfer-token.test.ts`
- `tests/unit/file-transfer-validation.test.ts`
- `tests/unit/file-transfer-policy.test.ts`
- `tests/windows/file-transfer.test.ts` (1 passed, opt-in real-Windows filesystem smoke)

These evidence items cover the server-mediated slice only. No drive/device redirection evidence exists.

## Acceptance rule

This feature may only be marked `COMPLETE` when real drive/device redirection, file-dialog integration and malware/DLP acceptance exist. The server-mediated transfer slice is partial and cross-referenced from `004`; it must not be used to mark this group complete.
