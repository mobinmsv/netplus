# Multi-user frontend

Date: 2026-12-10 (updated 2026-12-11). Status: **admin multi-user dashboard IMPLEMENTED;
portal user flow and worker streaming NOT wired**.
This document is deliberately honest. The admin dashboard requested in MULTI-USER 04
was built in MULTI-USER 05 (`/admin/multi-user`, mocked E2E only). The portal-side
user flow and browser streaming from a per-session worker remain unimplemented;
the existing UI and the broker APIs are listed so the remaining work is unambiguous.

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

The dedicated admin page was delivered in MULTI-USER 05 (next section). Still not
implemented: portal-side wiring of the broker actions for a user's own sessions,
and forwarding per-session worker frames/input to the browser. Do not claim real
multi-user streaming from the dashboard alone.

## 2026-12-10 — MULTI-USER 05 dashboard (implemented)

`/admin/multi-user` (permission `hosts.discover`, server-enforced) now provides:

- Host selector + cached capability overview (Windows/build, sessions,
  capacity, RDS role, warnings) with an explicit "not reported" state.
- "Scan users" calls the existing `POST /admin/hosts/:id/users/discover` and
  renders the real Windows users (SID, domain, display name, enabled/guest,
  sessions) with client-side search and an empty state.
- "My sessions" from `GET /portal/windows/sessions` with attach (stores the WS
  token and opens the existing desktop/app session page), disconnect,
  reconnect and logoff. Disconnect/logoff ask for confirmation. After an
  action the list is re-fetched from the backend; a scan is repeated if user
  data is loaded. Sessions owned by other users are not controllable here
  (owner-only backend rule), and the page says so.
- Selected-user effective applications via
  `GET /admin/users/:id/effective-applications` (allowed only; empty state when
  no NetPlus identity is linked).
- Loading, empty, error and permission-denied states; no fake data; responsive
  layout using the existing admin/UI components.
- Admin users list now exposes `windowsSid` for the SID→NetPlus mapping.

Tests: `tests/e2e/multi-user-dashboard.spec.ts` (4 mocked Playwright tests):
load/search, permission denial with no user rows, lifecycle confirmation and the
running-apps/window-actions section. Real two-user session execution remains
BLOCKED_EXTERNAL (single Windows session).
