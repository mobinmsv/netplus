# Desktop implementation status

Updated 2026-12-10. Status vocabulary: UNKNOWN, RESEARCH_REQUIRED,
NOT_STARTED, IN_PROGRESS, IMPLEMENTED_UNVERIFIED, TESTED_LOCALLY,
INTEGRATION_VERIFIED, PRODUCT_ACCEPTANCE_VERIFIED, BLOCKED_EXTERNAL,
NOT_APPLICABLE, REJECTED.

| Capability | Status | Notes |
|---|---|---|
| Real Windows desktop stream (console) | INTEGRATION_VERIFIED | WGC monitor, taskbar/Start/real windows; E-014 |
| Real keyboard/mouse input | INTEGRATION_VERIFIED | typing, Alt+Tab, Win+Down minimize, keyboard window move; E-014 |
| Window move/minimize/maximize | TESTED_LOCALLY | published-app max/restore/minimize verified against real Win32 flags (E-020); pointer drag moved a real desktop window under concurrent host use; desktop min/max contended |
| Taskbar / Start menu | TESTED_LOCALLY (partial) | real taskbar/Search used to open Explorer and apps (E-020); the Start menu did not open from an injected Win tap or taskbar Start click during the run — BLOCKED_HOST, retest on a quiet host |
| Multiple real applications | INTEGRATION_VERIFIED | OpenCode, Chrome, Notepad via Alt+Tab |
| Reconnect keeps desktop/apps | TESTED_LOCALLY (app) / NOT VERIFIED (desktop) | published-app native window state survived a reload and was re-requested (E-020); the full-desktop reconnect step was not reached under concurrent use |
| Full desktop fullscreen / resolution | TESTED_LOCALLY | existing client controls; no new run |
| Published application mode | INTEGRATION_VERIFIED | existing window sessions |
| Private desktop window host | TESTED_LOCALLY | real windows on the desktop (E-014) |
| Private desktop capture | REJECTED | PrintWindow black, WGC invalid |
| Private desktop input without switch | REJECTED | not the input desktop |
| Per-user isolated Windows session | BLOCKED_EXTERNAL | needs Windows Server RDS + CALs |
| Multi-user concurrent sessions | BLOCKED_EXTERNAL | client OS, no RDS/VM host |
| Session supervisor lifecycle | TESTED_LOCALLY | WTS discovery, token spawn, HMAC worker pipe, heartbeat, crash/restart, job orphan control, stats, singleton mutex, 5-min circuit breaker; 20 unit + 5 Windows; E-015/E-016 |
| Worker identity/desktop discovery | TESTED_LOCALLY | session 2, SID, WinSta0\Default, elevation type 3; 8 Windows tests |
| Worker window/process observation | TESTED_LOCALLY | EnumDesktopWindows (64 cap), Toolhelp session snapshot, handle delta 0 |
| Worker clipboard availability | TESTED_LOCALLY | format/sequence only, contents never read |
| Worker capture (WGC helper) | TESTED_LOCALLY | real WGC frame 400x225/6,437 bytes from the worker session; base64 over IPC |
| Worker input/window operations | TESTED_LOCALLY | keyboard, mouse, focus, min/max/restore, move/resize, Alt+Tab; session-guarded |
| Browser/control-plane frame streaming | NOT_STARTED | worker capture exists; API/portal routing not attached (the existing agent desktop stream is separate) |
| Browser keyboard leak guard | TESTED_LOCALLY | keys outside the remote canvas are not forwarded; Escape releases (mocked desktop-shell) |
| Win / Alt+Tab toolbar mapping | TESTED_LOCALLY | exact forwarded sequences asserted; real Alt+Tab changed the foreground |
| Published-app window state sync + reconnect | TESTED_LOCALLY | real Win32 maximize/restore/minimize mirrored; reload re-requests the real state (E-020) |
| Real desktop interaction suite | TESTED_LOCALLY (partial) | render/Explorer/multiple windows/Alt+Tab PASS; Start BLOCKED_HOST; drag/desktop states contended; clipboard/desktop reconnect not reached (E-020) |
| Real-host clipboard E2E | NOT_VERIFIED | client path exists and is policy-bound; the final run timed out before the step |
| Windows user discovery | TESTED_LOCALLY | CIM Win32_UserAccount/LogonSession/LoggedOnUser + WTS + registry; 7 local accounts, 3 sessions, SIDs/disabled/guest; E-021 |
| Host capability detection | TESTED_LOCALLY (client) | client OS => independentSessionSupport=no, capacity=1; RDS CAL capacity UNKNOWN by design; E-021 |
| Domain/AD discovery | IMPLEMENTED_UNVERIFIED | WORKGROUP host; domain CIM path not run against AD/Entra |
| Multi-user/RDS acceptance | BLOCKED_EXTERNAL | no Windows Server RDS host/CALs/second active session |
| Discovery API security | TESTED_LOCALLY (partial) | permission/offline/malformed/audit covered by integration tests; CSRF, cross-org and 429 verified by code review |
| Multi-user session broker | TESTED_LOCALLY | SID ownership + capability-gated allocation; real DB + fake agent; 11 unit + 6 integration; E-022 |
| Session ownership / concurrency | TESTED_LOCALLY | owner + SID checks; advisory lock, shared-console unique index, duplicate reuse; worker recovery |
| Windows credential validation | IMPLEMENTED_UNVERIFIED (success) / reject TESTED | LogonUserW via /auth/windows; no credential storage; invalid credential 401 tested on Windows |
| Kerberos/NTLM HTTP SSO | NOT_IMPLEMENTED | requires SPNEGO front end + domain; do not claim |
| Real two-user Windows sessions | BLOCKED_EXTERNAL | one active session on this client OS; no RDS/CALs; worker not attached |
| Browser input routing through the supervisor | NOT_STARTED | worker input ops exist; API/portal authorization/routing not attached |
| Cross-session input/capture proof | BLOCKED_EXTERNAL | one interactive session on Windows 11 Pro; needs RDS/VM |
| Worker security context | TESTED_LOCALLY | medium 8192, non-elevated, non-AppContainer, Administrators deny-only, no SeDebug (present/enabled false); winlogon terminate / SAM / HKLM\SECURITY denied (corrected probe, whoami cross-check) |
| Public pipe ACL | TESTED_LOCALLY | exact `D:P`; SYSTEM + session user 0x12019b; NU/AN deny; no other allow; external second open impossible (`ERROR_PIPE_BUSY`) |
| Same-user process isolation | REJECTED | same user can access its own process; not a boundary |
| Isolation acceptance (3 levels) | TESTED_LOCALLY / BLOCKED_EXTERNAL | E-019; per-user session isolation needs RDS/VM |
| SYSTEM service boundary | IMPLEMENTED_UNVERIFIED | no LocalSystem service run |
| Secure supervisor↔worker IPC v3 | TESTED_LOCALLY | explicit pipe ACL via native guard, nonce-bound HMAC hello, HKDF s2w/w2s keys, ordered/MAC frames, request correlation/cancel, rate/size limits; v2 rejected |
| Public worker pipe ACL | TESTED_LOCALLY | SDDL SYSTEM + session user only (no Everyone/Anonymous); guard-reported |
| Native pipe client PID binding | NOT_STARTED | `GetNamedPipeClientProcessId`/server PID binding |
| Live cross-user pipe denial | BLOCKED_EXTERNAL | no second account/RDS host; ACL is the evidence |
| Guard internal pipe ACL | UNVERIFIED (HMAC only) | random default-DACL internal pipe; only the HMAC protects it |
| Worker capture/input engine behind the pipe | NOT_STARTED | worker authenticates/supervises only in this cycle |
| SYSTEM/Session-0 service wiring | IMPLEMENTED_UNVERIFIED | entry + singleton + state-dir ACL exist; no elevated service run on this host |
| Cross-user pipe DACL / WTSQueryUserToken | BLOCKED_EXTERNAL | needs SYSTEM/elevated service or RDS host |
| Cross-session security tests | BLOCKED_EXTERNAL | no second session |
| TSplus runtime comparison | BLOCKED_EXTERNAL | installer not executed |
| VM-per-user isolation | BLOCKED_EXTERNAL | 8 GB host, already paging |

## What must not be said

- "Isolated desktop" while the shared console is shown.
- "Multi-user" after a single-user run.
- "Session created by NetPlus" — Windows creates sessions.
- "Private desktop is a security boundary".
| Multi-user dashboard | TESTED_LOCALLY | /admin/multi-user: host capability, discovery+search, own sessions lifecycle, allowed apps; 4 mocked E2E |
| Running Applications API | TESTED_LOCALLY | owner+SID list, opaque windowRef, app window min/max/restore/focus; 7 broker integration |
| Two-user concurrent sessions | BLOCKED_EXTERNAL | no RDS/CALs/VM; not faked |
