# Desktop mission

**Goal:** a real Windows desktop in the browser: Explorer, taskbar, Start menu,
real applications, real window management and input, with session reconnect and
per-user isolation where Windows supports it.

**Non-negotiable:** no HTML window simulator, no fake taskbar, no fake session.
A private desktop must never be reported as a separate Windows session, and the
shared host console must never be reported as an isolated desktop.

## Current truth (2026-12-10)

| Capability | State | Evidence |
|---|---|---|
| Real Windows desktop streamed to the browser | **INTEGRATION_VERIFIED** (console session) | `E-014`, session a64cd09b |
| Real input (Win+R, Alt+Tab) reaches Windows | **INTEGRATION_VERIFIED** | `E-014` |
| Reconnect keeps the desktop and windows | **INTEGRATION_VERIFIED** | `E-014` |
| Per-user isolated Windows session | **BLOCKED_EXTERNAL** | client OS, no RDS/CALs |
| Private desktop as isolation boundary | **REJECTED** | `E-014` (same session, not input, capture black/invalid) |
| Multi-user concurrent sessions | **BLOCKED_EXTERNAL** | Windows 11 Pro, no RDS host |
| Session worker / service split | **IMPLEMENTED_UNVERIFIED** (design + IPC foundation only) | `docs/SESSION_WORKER_ARCHITECTURE.md` |
| TSplus runtime behavior | **BLOCKED_EXTERNAL** | installer not executed; `research/reports/TSPLUS_RUNTIME_BEHAVIOR.md` |

## Architecture decision

The supported Windows model is:

```
one real interactive Windows session (console or RDP)
  -> one session worker with that user's token
  -> capture + input inside that session
```

New sessions are created by Windows logon (console/RDP), not by NetPlus. On
Windows 11 Pro only one interactive session is active at a time; concurrent
per-user desktops need Windows Server RDS with CALs or one VM per user. The
service/broker design must route to existing sessions and never spawn UI in
Session 0.

## Phases

0. Architecture discovery and feasibility evidence (this cycle).
1. Private-desktop feasibility probe -> done, rejected for isolation.
2. Session worker wiring for the real session (design exists).
3. Full desktop acceptance on the console session (partially done).
4. Browser integration and reconnect (mostly done for desktop).
5. Isolation/security acceptance inside one session.
6. Multi-user (BLOCKED until RDS/VM infrastructure exists).
7. Application publishing (already real for window sessions).
8. Product acceptance on the target infrastructure.
