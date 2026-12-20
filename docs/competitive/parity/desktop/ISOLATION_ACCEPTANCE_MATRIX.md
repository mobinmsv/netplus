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
| Crash containment | worker force-killed while the authenticated client stays open; guard gone within a bounded wait; test process alive. Forced supervisor kill → job kills worker is proven in the supervisor test | TESTED_LOCALLY | security acceptance + `session-supervisor.test.ts` |
| Orphan processes | job kill-on-close + registry scan; creation time nonzero required | TESTED_LOCALLY | supervisor tests; review fix |
| Resource limits | job active-process limit 64; no stress test | IMPLEMENTED_UNVERIFIED | job object code |
| Handle ownership | worker owns its own process; SYSTEM process terminate denied | TESTED_LOCALLY | security probe |
| Process tree cleanup | guard is a child and disappears with the worker; WGC helper job membership is not separately asserted | TESTED_LOCALLY (partial) | job stats, guard check |

Process isolation is real for crash/resource containment inside the session.
It is **not** a security boundary between the worker and the same user.

## Level 2 — Security context isolation

| Control | Observed | Status | Evidence |
|---|---|---|---|
| User SID | worker SID == session user SID (`S-1-5-21-...-1001`) | TESTED_LOCALLY | identity probe |
| Integrity level | **8192 (Medium)** | TESTED_LOCALLY | token probe |
| Elevation | `elevated=false`, type 3 (Limited) | TESTED_LOCALLY | token probe |
| Admin group | **deny_only** (UAC-filtered administrator); not enabled | TESTED_LOCALLY | token probe + `whoami /groups` |
| Groups / privileges | 17 groups, 5 privileges; `SeDebugPrivilege` absent (present and enabled both false) | TESTED_LOCALLY | corrected token probe + `whoami /priv` |
| AppContainer | **false** (worker is not AppContainer) | TESTED_LOCALLY | token probe |
| Process ACL | opening `winlogon` for terminate: **denied**; own process: allowed | TESTED_LOCALLY | process probe |
| File access | `C:\Windows\System32\config\SAM`: **unreadable**; user temp: read/write | TESTED_LOCALLY | file probe |
| Registry access | `HKLM\SECURITY`: **denied**; `HKCU\Environment`: allowed | TESTED_LOCALLY | registry probe |
| Named pipe ACL | public pipe: deny Network/Anonymous; SYSTEM + session user **ReadWrite (0x12019b)**, no other allow; exact-mask test | TESTED_LOCALLY | guard live readback; external second open fails `ERROR_PIPE_BUSY` |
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
| Independent shell/input/capture | worker shares the host console desktop: no independent shell/input/capture | **REJECTED** (shared console); a real per-user session is **BLOCKED_EXTERNAL** |
| Second concurrent user/session | no RDS host/CALs; Windows 11 Pro has one active interactive session | **BLOCKED_EXTERNAL** |
| Cross-session IPC/input/capture | not possible to test; ACL/guard evidence only | **BLOCKED_EXTERNAL** |
| Private desktop | same session, not input, capture black/WGC invalid | **REJECTED** (E-014) |
| Multi-worker in one session | not multi-user isolation; would share the session | **REJECTED as isolation** |

The worker is on the **shared console session**, not a per-user isolated
desktop. Real per-user isolation needs a multi-session Windows host or a VM per
user. The existing AppContainer, private-desktop and job primitives do not
change that.

## Overall verdict

| Claim | Verdict |
|---|---|
| Process/crash containment within the session | **TESTED_LOCALLY** |
| Worker runs as the user, not SYSTEM | **TESTED_LOCALLY** |
| Worker cannot terminate `winlogon`, read the SAM file, or read `HKLM\SECURITY` | **TESTED_LOCALLY** |
| Public pipe ACL masks (SYSTEM/user ReadWrite, NU/AN deny, no other allow) | **TESTED_LOCALLY**; cross-process/cross-user live attempt **BLOCKED_EXTERNAL** (single instance busy; no second session) |
| Same-user process isolation | **REJECTED** — not a boundary |
| Private desktop isolation | **REJECTED** |
| Per-user Windows session isolation | **BLOCKED_EXTERNAL** (RDS/VM) |
| Multi-user concurrency | **BLOCKED_EXTERNAL** |
| SYSTEM session-supervisor boundary | **BLOCKED_LOCAL_ELEVATION** — no elevated session-supervisor run (`WTSQueryUserToken`, SYSTEM state-dir/pipe). A separate NetPlusHostAgent service is installed and stopped; it is not the session supervisor |

## Evidence

- `tests/windows/security-acceptance.test.ts` — real worker, wrong-proof
  rejection, verified worker hello proof, token/process/file/registry probes
  (cross-checked with `whoami`), exact pipe SDDL, capability-denied negative
  test, job stats, active session list, crash with the client still connected.
- `tests/windows/session-supervisor.test.ts` — crash/restart, orphan, job.
- `tests/windows/secure-ipc.test.ts` — unauthorized/malformed/replay.
- `E-014` private desktop; `E-015`/`E-016` session/worker; `E-017` IPC;
  `E-018` capture/input; `E-019` this acceptance.

## Multi-user broker isolation (cycle 07)

| Control | Result | Status |
|---|---|---|
| Session ownership by user id + SID | cross-user attach/disconnect/logoff 404 | TESTED_LOCALLY |
| Running-app list ownership | user B sees no A sessions; window action 404 | TESTED_LOCALLY |
| Desktop window control via app API | rejected `WINDOW_NOT_APPLICATION` | TESTED_LOCALLY |
| Two independent Windows sessions | needs a multi-session host/VM | BLOCKED_EXTERNAL |
| Cross-session capture/input/clipboard | requires two real sessions | BLOCKED_EXTERNAL |
| Per-session worker crash isolation | no per-session worker | BLOCKED_EXTERNAL |
