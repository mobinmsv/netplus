# Multi-user E2E tests

Date: 2026-12-10. The two-session browser E2E **cannot run on this host**
(Windows 11 Pro, one active session, no RDS/CALs, no VM-per-user).

| Scenario | Status | Evidence |
|---|---|---|
| User A connects, desktop/app | TESTED_LOCALLY | E-018/E-020 real host |
| User B connects concurrently | BLOCKED_EXTERNAL | needs RDS/VM; not faked |
| A and B remain connected | BLOCKED_EXTERNAL | same |
| A launches app, B launches another | BLOCKED_EXTERNAL (real) | app-mode verified single-user |
| A cannot access B session | TESTED_LOCALLY (broker/API) | broker integration: foreign attach/logoff 404; SID ownership |
| B cannot control A windows | BLOCKED_EXTERNAL (real) | single console; input is shared |
| Disconnect A keeps B | BLOCKED_EXTERNAL (real) | broker two-session state tested with injected capability only |
| Reconnect A restores state | TESTED_LOCALLY | E-020/E-022 |
| Logoff A keeps B | BLOCKED_EXTERNAL (real) | simulated at broker/DB |
| Unauthorized app launch rejected | TESTED_LOCALLY | acceptance/authz integration tests |

## What is real

- 11 broker unit + 7 broker integration tests (ownership, duplicate, capacity,
  recovery, Windows logon rejection) pass with real PostgreSQL and a fake agent.
  The broker suite grew from 6 to 7 tests in cycle 07; `tests/integration/multi-user-broker.test.ts`
  now contains 7 cases.
- Real host discovery: 7 local accounts, 3 WTS sessions, one interactive session.

## What must not be claimed

Two concurrent independent Windows desktops, cross-user capture/input isolation,
or RDS delivery. The required lab is a licensed Windows Server RDS host (or
VM-per-user) with two active sessions and cross-session denial tests.

## Cycle 07 full regression

- Full suite and build/typecheck are recorded in `E-027`; the concurrent
  duplicate race test is fixed (7/7 broker integration).
- Dashboard/running-apps UI tests: 4 mocked Playwright tests pass.
- Two-user concurrent browser acceptance remains **BLOCKED_EXTERNAL** (single
  Windows session); no FakeAgent/two-worker result is accepted as multi-user.
