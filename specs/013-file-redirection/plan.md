# Implementation Plan: File and Device Redirection

**Branch:** `013-file-redirection` | **Date:** 2026-12-03 | **Spec:** `specs/013-file-redirection/spec.md`

**Input:** Phase 4 server-mediated session file transfer is specified and tested under `004-application-publishing`. This plan keeps drive/device redirection blocked and documents the cross-reference so the tested transfer slice is not mistaken for drive redirection.

## Summary

1. The policy-facing upload/download slice is owned by `004-application-publishing` (`FILE-001`): API policy enforcement, one-time HMAC URLs, agent path confinement, hashing/size checks and audit.
2. This group owns the remaining redirection scope: drive letters/virtual drives, real Open/Save dialog integration, audio/microphone, smart card/USB, printer redirection, clipboard image/file payloads, malware/DLP scanning and shared spool/HA.
3. No drive/device/audio redirection is implemented; all of it stays `BLOCKED` under B-12/B-13 until a real Windows driver/device acceptance environment exists.

## Technical Context

**Language/Version:** TypeScript on Node.js 22; React/Vite; PostgreSQL 16; Windows host agent.  
**Primary Dependencies (existing slice):** Fastify, `pg`, Windows host agent, per-session directory and `allowedDirectories`, one-time HMAC tokens.  
**Testing:** `tests/integration/file-transfer.test.ts` (6), four file-transfer unit suites (12), and opt-in `tests/windows/file-transfer.test.ts` (1). No redirection test exists.  
**Target Platform:** Windows 10/11 host with the browser portal; drive redirection would require a Windows client/driver.  
**Constraints:** App-only capture and per-session folders are not an OS isolation boundary; the same Windows user retains access outside the session directory.  
**Scale/Scope:** Single-host transfer spool; no shared spool/HA, no per-org quota.

## Constitution Check

- **Security-first:** path confinement, one-time tokens, size/extension policy and audit are already enforced for the transfer slice.
- **Deny by default:** a disabled/one-way policy denies before bytes move; missing transfer root fails closed.
- **No arbitrary file access:** download paths are confined to the session directory or configured roots; traversal/symlink components are rejected.
- **Honest scope:** the transfer slice is not drive redirection, not an OS sandbox and not malware scanning.
- **Evidence-based:** virtual/uncertain items remain blocked; no UI label implies a redirection capability that does not exist.
- **Documentation completeness:** `docs/FILE_TRANSFER.md` records the slice and residual risks; this group records the redirection gaps.

**Result:** PASS. No constitution violation is introduced; the full redirection feature remains blocked.

## Project Structure

```text
specs/013-file-redirection/
├── spec.md
├── plan.md
└── tasks.md

apps/api/src/routes/file-transfers.ts        # owned by 004
apps/api/src/services/file-transfer.ts       # owned by 004
apps/host-agent/src/file-transfer.ts         # owned by 004
apps/web/src/components/SessionFilesDialog.tsx
docs/FILE_TRANSFER.md
tests/integration/file-transfer.test.ts
tests/unit/file-transfer-*.test.ts
tests/unit/agent-file-transfer.test.ts
tests/windows/file-transfer.test.ts

# Not implemented
apps/client-drive/ or a signed Windows driver     # drive redirection
native audio/device bridge                        # audio/microphone/webcam
malware/DLP scanner integration                   # content scanning
shared spool/HA                                   # multi-instance transfer
```

**Structure Decision:** Keep the tested transfer implementation under `004`; do not create placeholder redirection modules or UI routes.

## Approach

1. **Cross-reference, do not duplicate:** point the transfer slice to `004`/`FILE-001` and keep `REF-006` as `IN_PROGRESS` with an explicit "not drive redirection" limitation.
2. **Keep redirection blocked:** drive letters, Open/Save dialog integration, audio/microphone, smart card/USB and printer redirection require native Windows/driver work and real-device acceptance.
3. **Content safety stays explicit:** extension/size checks are not malware scanning; DLP/content disarm remains absent.
4. **No arbitrary write path:** any future client-drive work must preserve canonical path authorization, one-time tokens and the agent's fail-closed root check.
5. **Acceptance:** only real drive/device/driver evidence may change a redirection row; the existing transfer tests cannot be reused as redirection evidence.

## Verification

```powershell
pnpm exec vitest run tests/integration/file-transfer.test.ts
pnpm exec vitest run tests/unit/agent-file-transfer.test.ts tests/unit/file-transfer-token.test.ts tests/unit/file-transfer-validation.test.ts tests/unit/file-transfer-policy.test.ts
$env:NETPLUS_WINDOWS_TESTS = "1"; pnpm exec vitest run tests/windows/file-transfer.test.ts
```

These commands verify the server-mediated transfer slice only. There is no verification command for drive/device redirection because no implementation exists.

## Complexity Tracking

No constitution violation. A native client-drive/audio bridge would add a signed Windows component and a new trust boundary; it must not be started without an isolated test host and driver signing plan.

## Post-Phase 4 gaps (B-12/B-13)

- Drive redirection / virtual drive letters and real Open/Save dialog integration.
- Audio output, microphone and webcam redirection.
- Clipboard image/file payloads (text clipboard is implemented under `006`).
- Smart card, USB and printer redirection where supported.
- Malware/DLP/content scanning, preview, resumable/cancel transfers and an admin transfer browser.
- Shared spool/HA and per-organization storage quota.
- Real application file-dialog acceptance and same-user filesystem-boundary acceptance.
