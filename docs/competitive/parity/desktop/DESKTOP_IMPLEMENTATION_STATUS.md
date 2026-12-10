# Desktop implementation status

Updated 2026-12-10. Status vocabulary: UNKNOWN, RESEARCH_REQUIRED,
NOT_STARTED, IN_PROGRESS, IMPLEMENTED_UNVERIFIED, TESTED_LOCALLY,
INTEGRATION_VERIFIED, PRODUCT_ACCEPTANCE_VERIFIED, BLOCKED_EXTERNAL,
NOT_APPLICABLE, REJECTED.

| Capability | Status | Notes |
|---|---|---|
| Real Windows desktop stream (console) | INTEGRATION_VERIFIED | WGC monitor, taskbar/Start/real windows; E-014 |
| Real keyboard/mouse input | INTEGRATION_VERIFIED | typing, Alt+Tab, Win+Down minimize, keyboard window move; E-014 |
| Window move/minimize/maximize | TESTED_LOCALLY (partial) | keyboard move and Win+Down minimize verified; maximize/pointer drag need a retest |
| Taskbar / Start menu | INTEGRATION_VERIFIED | real Windows UI; the Win button opens Search/Start |
| Multiple real applications | INTEGRATION_VERIFIED | OpenCode, Chrome, Notepad via Alt+Tab |
| Reconnect keeps desktop/apps | INTEGRATION_VERIFIED | same session + window rect preserved |
| Full desktop fullscreen / resolution | TESTED_LOCALLY | existing client controls; no new run |
| Published application mode | INTEGRATION_VERIFIED | existing window sessions |
| Private desktop window host | TESTED_LOCALLY | real windows on the desktop (E-014) |
| Private desktop capture | REJECTED | PrintWindow black, WGC invalid |
| Private desktop input without switch | REJECTED | not the input desktop |
| Per-user isolated Windows session | BLOCKED_EXTERNAL | needs Windows Server RDS + CALs |
| Multi-user concurrent sessions | BLOCKED_EXTERNAL | client OS, no RDS/VM host |
| Session supervisor lifecycle | TESTED_LOCALLY | WTS discovery, token spawn, HMAC worker pipe, heartbeat, crash/restart, job orphan control, stats; E-015 |
| Worker capture/input engine behind the pipe | NOT_STARTED | worker authenticates/supervises only in this cycle |
| SYSTEM/Session-0 service wiring | IMPLEMENTED_UNVERIFIED | entry + adapter exist; no elevated service run on this host |
| Cross-user pipe DACL / WTSQueryUserToken | BLOCKED_EXTERNAL | needs SYSTEM/elevated service or RDS host |
| Cross-session security tests | BLOCKED_EXTERNAL | no second session |
| TSplus runtime comparison | BLOCKED_EXTERNAL | installer not executed |
| VM-per-user isolation | BLOCKED_EXTERNAL | 8 GB host, already paging |

## What must not be said

- "Isolated desktop" while the shared console is shown.
- "Multi-user" after a single-user run.
- "Session created by NetPlus" — Windows creates sessions.
- "Private desktop is a security boundary".
