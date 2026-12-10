# Isolation architecture

**Rule: two desktops in one user session are not two security boundaries.**

## Boundary matrix

| Layer | Separates | Does not separate | Test |
|---|---|---|---|
| Windows logon session | User identity, token, credentials | Windows desktops inside the same logon | `whoami`, token SID, E-014 |
| Windows session ID | Process tree, window stations, display | Users sharing one session | `qwinsta`, process SessionId |
| Window station | Clipboard, desktops, atom table | Files, registry, network | `GetProcessWindowStation` |
| Desktop object | Window namespace and input queue | Process memory, files, token | E-014 |
| Private desktop | Window namespace only | Session, token, filesystem, clipboard | E-014 (same session, not input) |
| Restricted/AppContainer token | Filesystem/registry/network capability set | Same-session window/desktop access by the same user | `docs/APPCONTAINER_ISOLATION.md` |
| Job Object | Process tree lifecycle and limits | UI/desktop isolation | `docs/PHASE2_ISOLATION_REPORT_FA.md` |

## Options evaluated

### A. Shared interactive console desktop (current)

- **Real Windows desktop**: Explorer, taskbar, Start, real apps, real input.
- **No isolation**: the remote user sees and controls the host's own windows
  (measured: the stream showed the host's OpenCode and Chrome; Win+R/Alt+Tab
  changed the host console).
- Status: **INTEGRATION_VERIFIED for the desktop experience, FAIL for
  isolation.** The UI already labels it "shared interactive session, not
  dedicated RDP". Keep that label; never call it isolated.

### B. Windows Server RDS sessions

- One real session per user, created by Windows logon, with the user's token,
  desktop, Explorer and process tree.
- Requires Windows Server, RDS role, CALs, and a host with enough RAM. This is
  how TSplus-class products deliver multi-user desktops.
- Status: **BLOCKED_EXTERNAL** (no Server host/CALs). This is the correct
  product architecture for per-user isolation.

### C. VM per user

- Strong isolation (separate OS), but heavy: RAM/CPU/disk per user and a
  hypervisor. This host has 8 GB and is already paging.
- Status: **BLOCKED_EXTERNAL** for this host; valid for larger deployments.

### D. Private desktop inside one session

- Creates a separate window namespace, but measured: same session, same window
  station, not the input desktop; GDI capture black, WGC invalid; input needs
  `SwitchDesktop`, which takes over the console.
- Status: **REJECTED** as an isolation or multi-user mechanism. Can still be
  used as a UI-separation experiment inside a single user's own session, never
  sold as isolation.

### E. Same session, different user token

- A second user's process can be started in the current session with a token,
  but it still shares the session and display; window station/desktop ACLs can
  separate windows only if the desktop is visible/input, which brings back the
  same capture/input problem.
- Status: **REJECTED** for multi-user.

## Recommended path

1. Keep the real shared-console desktop mode and label it honestly.
2. Implement the existing session-worker split (`docs/SESSION_WORKER_ARCHITECTURE.md`)
   so capture/input run with the session user's token and never in Session 0.
   This is least privilege and correct capture location, not multi-user
   isolation.
3. For per-user isolated desktops, deploy Windows Server RDS + CALs (or VMs)
   and add a broker route to those sessions. Do not fake it with CreateDesktop.
