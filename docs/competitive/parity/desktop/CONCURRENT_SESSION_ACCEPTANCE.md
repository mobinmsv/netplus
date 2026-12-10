# Concurrent session acceptance

Date: 2026-12-10. Host: Windows 11 Pro 22000, one active console session, no
RDS/CALs, no VM. Evidence: `E-023-concurrent-sessions-2026-12-10.log`.

| # | Test | Status | Evidence |
|---|---|---|---|
| 1 | Identify real Windows accounts | **TESTED_LOCALLY** | 7 local accounts by SID, disabled/guest detection; E-021/E-023 |
| 2 | Enumerate real sessions | **TESTED_LOCALLY** | 3 WTS sessions: console active (current), listener, services; session 1 has the current SID |
| 3 | Worker assignment mapping | **TESTED_LOCALLY** | broker/service mapping + `session_workers` one-per-session; real worker identity session 1/SID/station in E-019 |
| 4 | Ownership (A cannot use B's session) | **TESTED_LOCALLY** | broker foreign attach/disconnect/logoff 404; SID + user id checks (E-022) |
| 5 | Reconnect | **TESTED_LOCALLY** | broker attach/reconnect + real app-window reconnect (E-020/E-022) |
| 6 | Crash isolation — one worker | **TESTED_LOCALLY** | job kill-on-close, worker kill/restart, guard cleanup (E-019) |
| 7 | Crash isolation — Worker A vs Worker B | **BLOCKED_EXTERNAL** | two independent Windows sessions are required; one console only. Two workers in one session share the desktop, not isolation |
| 8 | Two different Windows users concurrently | **BLOCKED_EXTERNAL** | Windows 11 Pro one active session; no RDS Session Host/CALs or VM-per-user |
| 9 | Independent capture/input/clipboard per session | **BLOCKED_EXTERNAL** | needs per-session desktops; app-only capture is not OS isolation |
| 10 | Host capacity measurement | **TESTED_LOCALLY** | client=1/no; RDS CAL capacity UNKNOWN; CPU/free-RAM resource snapshot + gate (2 CPU/1024 MB floor) |
| 11 | Capacity exhausted | **TESTED_LOCALLY (simulated)** | broker test with injected RDS capacity 1 → second user `HOST_CAPACITY_EXHAUSTED` |
| 12 | Resource gate | **TESTED_LOCALLY** | unit tests: below CPU/RAM floor → `HOST_RESOURCES_EXHAUSTED`, missing → `RESOURCE_DATA_UNKNOWN` |
| 13 | Lifecycle transitions | **TESTED_LOCALLY (pure)** | 20 unit tests incl. valid/invalid transitions; full gateway wiring PARTIAL |
| 14 | Concurrent duplicate login | **TESTED_LOCALLY** | two concurrent creates → one session, one `reused` (E-022) |
| 15 | Disconnect A not stop B | **BLOCKED_EXTERNAL (real)** | simulated two sessions at the broker/DB level only |
| 16 | Worker crash A not kill B | **BLOCKED_EXTERNAL (real)** | same; one Windows session |

## Verdict

- **Verified:** account/session discovery, SID ownership, one-worker mapping,
  broker lifecycle operations, duplicate/concurrent allocation safety, resource
  decision rules, and single-worker crash/job cleanup.
- **Not verified / blocked:** any claim of two concurrent independent Windows
  desktops, cross-worker crash isolation, independent capture/input/clipboard,
  or RDS CAL capacity on this host.
- **Not implemented:** per-session OS worker attachment for a second session,
  VM-per-user lifecycle, full gateway lifecycle-state wiring, per-user
  CPU/RAM/GPU/network quotas.

Do not claim multi-user concurrency, RDS parity or isolation from this
acceptance. The honest next step is a licensed Windows Server RDS lab (or
VM-per-user) with two active sessions and real cross-session denial tests.
