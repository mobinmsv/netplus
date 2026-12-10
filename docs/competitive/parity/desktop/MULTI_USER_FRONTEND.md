# Multi-user frontend

Date: 2026-12-10. Status: **backend ready, dedicated multi-user dashboard NOT_IMPLEMENTED**.
This document is deliberately honest: the React dashboard requested in MULTI-USER 04
was not built in this cycle. The existing UI and the new broker APIs are listed so
the remaining work is unambiguous.

## Existing frontend (verified)

- `SessionPage` full desktop mode: real console stream, keyboard/mouse, clipboard,
  Win/Alt+Tab controls, reconnect; Start menu host-limited (E-020).
- Published application mode: app-only capture, per-app session, window controls,
  reconnect; window state mirrors real Win32 (E-020).
- Portal: assigned apps/desktop tiles, launch, active sessions, reconnect.
- Admin: users, groups, applications/assignments, hosts, live sessions, audit.

## Backend ready for the dashboard

- `GET /admin/hosts/:id/users|capability` (discovery, `hosts.discover`/`hosts.read`).
- `GET /portal/windows/identity|sessions|capacity`.
- `POST /portal/windows/sessions` + `/:id/attach|detach|disconnect|reconnect|logoff`.
- `GET/POST/DELETE /admin/users/:id/windows-identity`.
- Broker enforces SID ownership and host capability; no cross-user session access.

## Not implemented / next

A dedicated page (Windows users by SID, session state, assigned worker, running
apps, connect/disconnect/reconnect/logoff) with permission-scoped data and the
broker actions above. Until it exists, do not claim a multi-user dashboard.
