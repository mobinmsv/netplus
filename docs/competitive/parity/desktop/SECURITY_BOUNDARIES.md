# Security boundaries

**Never assume two desktops in one session are two security boundaries.**
Status terms follow the project vocabulary; "verified" here always names the
test that proved it.

| Feature | What it separates | What it does NOT separate | Who can cross it | Proof |
|---|---|---|---|---|
| Shared console desktop | Nothing between host and remote user | Host windows, clipboard, files, input | Anyone attached to the session | E-014: remote Win+R/Alt+Tab changed the host console |
| Private desktop | Window namespace/input queue only | Session, token, files, registry, clipboard | Same-user processes with desktop access | E-014: same SessionId 2, WinSta0; not input; capture failed |
| Restricted/AppContainer token | Filesystem/registry/network capabilities | Same-session window/desktop access | Broker/COM with granted capabilities | `docs/APPCONTAINER_ISOLATION.md` |
| Job Object | Process lifetime and resource limits | UI/desktop isolation | Parent process | `docs/PHASE2_ISOLATION_REPORT_FA.md` |
| Named pipe + HMAC handshake | Message authenticity between supervisor/worker | Same-user process impersonation if the DACL is permissive | Pipe owner / same user | `worker-protocol` unit tests; runtime DACL unverified |
| Windows session ID (RDS) | Process tree, desktop, display per user | — (this is the real boundary) | Administrators/SYSTEM | BLOCKED: no RDS host |

## Threats and current controls

| Threat | Current control | Gap |
|---|---|---|
| Remote user touches host windows | None in shared mode | **Measured leak** (E-014); only RDS/VM fixes it |
| Input reaches another session | Session-bound input + foreground ownership | No second session to test; relies on Windows session isolation |
| Clipboard leak across sessions | Per-session policy, observer filtering | Window station clipboard is shared inside a session |
| Named pipe impersonation | Random pipe, HMAC, PID/SID checks | DACL and real client PID not yet verified in a service run |
| Token theft / same-user process access | Worker token = user, no host key | Same user can inspect own process; not a boundary |
| Handle inheritance | Explicit handle lists / close-on-exec | Not audited end to end on the service path |
| Process injection / window messages | Foreground ownership check | Same-user injection is outside this boundary |
| Reparse-point/junction abuse | Session directory validation, explicit DACLs | Same-user filesystem access remains |

## Rules

1. Keep the AppContainer probe and existing isolation primitives; do not replace
   them with a weaker private-desktop claim.
2. Any "isolated" label must name the Windows session (and its token) that
   provides the boundary.
3. The desktop app must keep the honest footer label
   "نشست تعاملی مشترک، نه RDP اختصاصی" until an RDS/VM path exists.
4. Session 0 must never capture or inject input; it only supervises.
