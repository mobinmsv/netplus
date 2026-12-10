# Application publishing

Date: 2026-12-10. Status: existing catalog/authorization/launch verified; the
04 consolidated admin view and per-app running-window panel are **NOT_IMPLEMENTED**.

## Existing and verified

- Discovery: agent inventory (name, executable path, version, publisher).
- Catalog: `applications` with executable path/arguments/working directory,
  policy, instance limit, timeouts, schedule.
- Authorization: explicit assignments (user/group, allow/deny), RBAC, server-side
  `requireApplicationLaunchAccess`; hiding UI is not enforcement.
- Launch: signed short-lived ticket bound to user/app/host/session; the agent
  launches the executable and captures only its process-tree window.
- Per-app session: PID/window state, minimize/maximize/restore/resize/close,
  reconnect, termination; app-only capture is not OS isolation.
- Running list/termination/reconnect: portal sessions (`GET/DELETE
  /portal/sessions`, reconnect endpoint).

## Required fields mapping

| Field | Source |
|---|---|
| Executable path, name, publisher | application row + agent inventory |
| Allowed users | application assignments + effective access preview |
| Required permissions | launch authorization + RBAC/assignment policy |
| Session ID / PID / launch state | `sessions` row + agent `session.status` |
| Window handle | agent-internal (`target.hwnd`); not exposed to browsers |
| Window capture | WGC/PrintWindow of the launched process tree |

## Limits

- A per-app "running windows" admin panel and the 04 UI are not built.
- A published app is launched by the host agent with its own token; a user's app
  is never launched with another user's token.
- App-only capture is a privacy/presentation control, not an OS isolation boundary.

## Running applications (2026-12-10)

`GET /portal/windows/applications` lists the owner's active app sessions with
application metadata, SID/session/PID, lifecycle/worker state and an opaque
window ref; `POST /portal/windows/sessions/:id/window` supports minimize/
maximize/restore/focus for app sessions (owner + SID checked). The dashboard
shows the list and lifecycle buttons and refreshes from the backend after every
action. Raw HWNDs are not exposed. Real concurrent two-user windows remain
BLOCKED_EXTERNAL.
