# Per-session worker implementation plan

Date: 2026-12-10. Feasibility: the current agent can evolve; no rewrite needed.

## Reusable

`wts-session.ts` (WTS/token/CreateProcessAsUser/job), `session-supervisor.ts`,
`worker.ts`/`worker-capture.ts`/`worker-input.ts`, IPC v2 + pipe guard, discovery
(capability/SID/session), broker ownership/lifecycle, running-apps API.

## Gaps

1. Service install/run as LocalSystem with recovery (entry exists, never run).
2. WTS session notifications (`WTSRegisterSessionNotification`) for logon/
   logoff/unlock and one-supervisor-per-session lifecycle.
3. Per-session supervisor registry, token acquisition/refresh, environment block,
   worker launch per session (partially present).
4. Worker → supervisor identity binding: `GetNamedPipeClientProcessId`,
   per-connection nonce, direction MAC.
5. Broker↔service worker mapping and frame/input routing (currently agent
   shared-console; worker stream not attached).
6. Per-session capture/input end-to-end over the authenticated channel.
7. Resource quotas per worker (CPU/RAM/GPU/network) and load/soak.
8. RDS/VM lab for acceptance.

## Phases

- P0 (current host): service install/run test, WTS notifications, one supervisor
  in session 1, identity binding — no multi-user claim.
- P1: per-session worker stream to broker/browser; ownership tests.
- P2: two-session RDS lab (licensed) + cross-session denial.
- P3: resource quotas, crash/soak, CAL capacity.
- P4: VM-per-user alternative.

## Why implementation waits

The current host has one active session, no elevation/service install and no
RDS/CALs. Building the service path without running it as SYSTEM would repeat
the existing "implemented but unverified" state. The safe next step is P0 on an
elevated lab host (or explicit approval), then P2 on licensed RDS.

## 2026-12-11 (10A) WinSW packaging audit

The installer build ships only `WinSW-LICENSE.txt`; no `WinSW.exe`, version or
service XML exists. The LocalSystem service template and install/uninstall/test
scripts are added (`apps/host-agent/service/netplus-session-supervisor.xml`,
`scripts/windows/*-session-service.ps1`), but the package is **not installable**
until a pinned WinSW binary is vendored. Install/start/LocalSystem/WTSQueryUserToken
remain BLOCKED (non-elevated + missing wrapper binary).
