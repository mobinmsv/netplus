# Parallel execution board — 2026-12-05 (post setup build)

Integrator: parent session. Goal: implement remaining code-level TSplus gaps in
parallel waves, with **one heavy operation at a time** on this 7.9 GB host.

## Resource governor (mandatory)

- **Only the parent** runs: `pnpm build`, full `pnpm test`, Playwright/E2E,
  installer builds, Windows-native compiles, VM boot, service installs.
- Subagents edit code and may run **one targeted `tsc --noEmit`** at most; they must
  not run vitest/build/e2e/installer/VM/native compile concurrently.
- Maximum **5 code editors** at once. No two editors may touch the same file.
- Host floor for the VM: ≥2.5 GB free RAM. Do not start the VM while agents/builds run.
- No commits by subagents. The parent integrates, typechecks, tests and commits.
- No fake completion: rows stay BLOCKED/IN_PROGRESS until evidence exists.

## Performance wave — 2026-12-05 (this session)

Root causes measured on the Windows host (not guessed):

| Measurement | Result |
|---|---|
| `Monitor.captureImage()` | 34 ms |
| composited window path (capture + crop + raw + blackness) | ~50 ms before encode |
| `Window.captureImage()` (XCap fallback) | 53 ms |
| `sharp` JPEG 1600×852 RGB q70 | ~21 ms |
| downscale to 0.85 with lanczos3 | 38–49 ms (slower than native size) |
| WGC helper frame + encode | capture free, ~21–38 ms encode |

Fixes shipped:

- API `AgentHub.sendBinaryToSessionClients`: drop a frame when that client's
  `bufferedAmount > 512 KiB` instead of queueing stale frames (latency).
- Agent→API backlog lowered 2 MiB → 512 KiB.
- Cursor metadata 10 Hz → 30 Hz; gateway budget 30/s → 60/s.
- WGC helper cap 30 → 60 fps (agent requests 60).
- Encode at native size skips the resize; downscale uses `cubic` (not lanczos3).
- Balanced preset now 30 fps / q65 / scale 1; low 15 / q50 / 0.7; high 60 / q80 / 1.
- Cursor overlay position updates the DOM directly (no 30 Hz React re-render).
- WebSocket `maxPayload` 2 MiB → 8 MiB (4K JPEG frames no longer close the socket).
- Unit test: `tests/unit/agent-hub-backpressure.test.ts`.

Not yet done: real end-to-end acceptance on the second computer; H.264/WebCodecs
hardware transport (the only way to approach RDP bandwidth); tile/delta updates.

## Wave A — parked out of the shipped tree

Subagents hit the OpenCode Go weekly usage limit, so these arrived half-integrated:
some live routes (`/admin/sessions/:id/shadow`, `/admin/backup/*`), an unreviewed
session-observation socket, and an unregistered LDAP page. Shipping unreviewed
security surface in a beta installer is not worth it, so **all of it was moved to
`.data/wip/wave-a-2026-12-05/` and the tracked files were reverted to HEAD**. Only
the performance wave is in this build.

| Card | State | What is missing |
|---|---|---|
| P-034 LDAP/AD | parked: migration 010, shared contract, adapter, routes, page | register routes, route the page, real AD acceptance |
| P-011 session shadowing | parked: service, migration 011, gateway socket, admin route, page | register/route, transport + policy acceptance |
| P-030/031 posture | parked: API route, collectors, fixtures | register route, real read-only probe, UI |
| P-037 backup | parked: scripts + read-only API + tests (20/20 green) | real encrypted dump/restore drill, scheduled task |
| P-041 service/worker | reverted to HEAD | not acceptance-tested; do not ship the supervisor model yet |

To restore a card: move its files back from `.data/wip/wave-a-2026-12-05/` and
re-apply the integration hunks (they were only partially wired).

## Wave B — queued

- P-050 real RDP (needs guacd 1.6.x + RDS lab)
- P-053 audio output, P-055 printing
- P-016 update apply/rollback
- P-013 accessibility sweep, P-062 input-to-photon harness
- P-064 UWP/Store launcher resolver

## Environment-gated

RDS/CALs, VM isolation, TSplus runtime analysis, physical mobile/passkey,
real GeoIP/SMTP/IdP/EDR feeds, independent pentest.
