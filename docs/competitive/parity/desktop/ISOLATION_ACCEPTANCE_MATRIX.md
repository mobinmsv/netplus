# Windows isolation acceptance matrix

Date: 2026-12-10. Host: Windows 11 Pro 22000, **one active interactive session
(1)**, user `MOBIN\khattesabz`, Medium integrity, 1600x900, no elevation.
Evidence: `E-019-windows-isolation-2026-12-10.log`.

Status vocabulary: **VERIFIED** (independent repeatable evidence), **TESTED_LOCALLY**,
**IMPLEMENTED_UNVERIFIED**, **BLOCKED_EXTERNAL**, **REJECTED**, **NOT_APPLICABLE**.

## Level 1 — Process isolation

| Control | Result | Status | Evidence |
|---|---|---|---|
| Worker + native guard inside a kill-on-close Job | active processes >= 2 (observed 3) | TESTED_LOCALLY | security acceptance; supervisor tests |
| Crash containment | worker killed; guard gone; test/supervisor alive | TESTED_LOCALLY | security acceptance; supervisor restart |
| Orphan processes | job kill-on-close + registry scan; creation time nonzero required | TESTED_LOCALLY | supervisor tests; review fix |
| Resource limits | job active-process limit 64; no stress test | IMPLEMENTED_UNVERIFIED | job object code |
| Handle ownership | worker owns its own process; SYSTEM process terminate denied | TESTED_LOCALLY | security probe |
| Process tree cleanup | guard + WGC helper are children of the worker/job | TESTED_LOCALLY | job stats, guard check |

Process isolation is real for crash/resource containment inside the session.
It is **not** a security boundary between the worker and the same user.

## Level 2 — Security context isolation

| Control | Observed | Status | Evidence |
|---|---|---|---|
| User SID | worker SID == session user SID (`S-1-5-21-...-1001`) | TESTED_LOCALLY | identity probe |
| Integrity level | **8192 (Medium)** | TESTED_LOCALLY | token probe |
| Elevation | `elevated=false`, type 3 (Limited) | TESTED_LOCALLY | token probe |
| Admin group | absent/deny-only; not enabled | TESTED_LOCALLY | token probe |
| Groups / privileges | 17 groups, 5 privileges; `SeDebugPrivilege` disabled | TESTED_LOCALLY | token probe |
| AppContainer | **false** (worker is not AppContainer) | TESTED_LOCALLY | token probe |
| Process ACL | opening `winlogon` for terminate: **denied**; own process: allowed | TESTED_LOCALLY | process probe |
| File access | `C:\Windows\System32\config\SAM`: **unreadable**; user temp: read/write | TESTED_LOCALLY | file probe |
| Registry access | `HKLM\SECURITY`: **denied**; `HKCU\Environment`: allowed | TESTED_LOCALLY | registry probe |
| Named pipe ACL | public pipe: deny Network/Anonymous; SYSTEM + session user **ReadWrite** | TESTED_LOCALLY | guard SDDL |
| Clipboard | availability/sequence only; contents never read | TESTED_LOCALLY | clipboard probe |

The worker runs with the **user token**, cannot touch SYSTEM processes or
protected files/registry, and is not elevated. This is **not** isolation from
same-user processes: a same-user process can access the worker and the user's
own resources. The worker is not AppContainer; the existing AppContainer probe
is a separate restricted-launch slice, not full isolation.

## Level 3 — Windows session isolation

| Control | Result | Status |
|---|---|---|
| Session ID | worker reports the current console session (1) | TESTED_LOCALLY |
| Window station / desktop | `WinSta0\Default` | TESTED_LOCALLY |
| Independent shell/input/capture | worker shares the host console desktop; no independent shell | **NOT_APPLICABLE / BLOCKED** |
| Second concurrent user/session | no RDS host/CALs; Windows 11 Pro has one active interactive session | **BLOCKED_EXTERNAL** |
| Cross-session IPC/input/capture | not possible to test; ACL/guard evidence only | **BLOCKED_EXTERNAL** |
| Private desktop | same session, not input, capture black/WGC invalid | **REJECTED** (E-014) |
| Multi-worker in one session | not multi-user isolation; would share the session | **REJECTED as isolation** |

The worker is on the **shared console session**, not a per-user isolated
desktop. Real per-user isolation requires Windows Server RDS + CALs or a VM per
user. The existing AppContainer, private-desktop and job primitives do not
change that.

## Overall verdict

| Claim | Verdict |
|---|---|
| Process/crash containment within the session | **TESTED_LOCALLY** |
| Worker runs as the user, not SYSTEM | **TESTED_LOCALLY** |
| Worker cannot access SYSTEM process/file/registry resources | **TESTED_LOCALLY** |
| Public pipe ACL (SYSTEM + user, Network/Anonymous deny) | **TESTED_LOCALLY** (cross-user live attempt **BLOCKED_EXTERNAL**) |
| Same-user process isolation | **REJECTED** — not a boundary |
| Private desktop isolation | **REJECTED** |
| Per-user Windows session isolation | **BLOCKED_EXTERNAL** (RDS/VM) |
| Multi-user concurrency | **BLOCKED_EXTERNAL** |
| SYSTEM service boundary | **IMPLEMENTED_UNVERIFIED / BLOCKED** — not installed/run as LocalSystem |

## Evidence

- `tests/windows/security-acceptance.test.ts` — real worker, wrong-proof
  rejection, token/process/file/registry probes, pipe SDDL, job stats, active
  session list, crash cleanup.
- `tests/windows/session-supervisor.test.ts` — crash/restart, orphan, job.
- `tests/windows/secure-ipc.test.ts` — unauthorized/malformed/replay.
- `E-014` private desktop; `E-015`/`E-016` session/worker; `E-017` IPC;
  `E-018` capture/input; `E-019` this acceptance.
