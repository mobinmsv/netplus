# Running applications API

Date: 2026-12-10. Status: **IMPLEMENTED + TESTED** for the owner-scoped list and
app-window lifecycle; real multi-user capture remains BLOCKED_EXTERNAL.

## API

`GET /api/v1/portal/windows/applications` (authenticated owner):
returns the caller's active broker sessions enriched with application metadata:
applicationId/name/kind, publisher (host inventory), userId, windowsSid,
sessionId, processId, launchState, lifecycleState, windowState (when reported),
startedAt, lastActivity, workerHealth/heartbeat and an **opaque** `windowRef`
(`w_<sessionId>`); the raw HWND is never exposed. `executablePath` is returned
only to callers with `applications.read`.

`POST /api/v1/portal/windows/sessions/:id/window` (owner + CSRF, app sessions):
`minimize | maximize | restore | focus`. Ownership is checked by user id AND the
linked Windows SID; desktop sessions are refused (`WINDOW_NOT_APPLICATION`);
the agent receives `session.window` only after those checks. `focus` is new in
the agent (focusWindow + forced state report).

## Security

- Ownership uses session id + user id + Windows SID; PID alone is never trusted.
- Cross-user list is empty and cross-user window/attach/logoff are 404.
- Launch remains ticket-bound (signed, short-lived, session/app/host claims,
  replay-checked by the agent); this API never accepts an executable path or
  arbitrary application id for launch.
- No HWND, ticket, credential or executable path (without permission) is logged.

## Tests

- Integration (real PostgreSQL + fake agent): owner list has the session/SID and
  opaque ref; user B sees none; B window action 404; desktop window action 400.
- Mocked dashboard E2E: running apps row, opaque ref, focus action, refresh.
- Existing: invalid/expired/replay tickets, duplicate launch/instance limits,
  cross-user session access, termination and reconnect (E-022 and acceptance).
- Real Windows app-window capture/state: E-020; two-user concurrent windows
  BLOCKED_EXTERNAL (single session).
