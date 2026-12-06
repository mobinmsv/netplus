# Security working hours (SEC-004 / SEC-D)

**Status:** TESTED (unit + real-Postgres integration). Not a parity claim.

Working hours are an access restriction that is **separate from an application
assignment schedule**. Both apply; the stricter rule wins. They are enforced on the
server, audited on denial, and never rely on a hidden button.

## Model

| Table | Purpose |
|---|---|
| `access_windows` (migration `010_access_windows.sql`) | One row per organization, group or user window: `days` (0 = Sunday … 6 = Saturday), `start_time`, `end_time` (`HH:MM`, 24-hour), IANA `timezone`, `enabled`. |

Rules (`isWithinWorkingWindows` in `packages/shared/src/access.ts`):

1. No applicable window → unrestricted (existing installations are unaffected).
2. Windows on **one principal** are alternatives (OR): an organization can have a
   morning and an evening window.
3. **Every principal that has windows must be satisfied** (AND). An organization
   window, a group window and a user window all constrain the same subject, so the
   strictest combination wins.
4. Overnight windows are supported (`22:00–06:00`).
5. Daylight-saving transitions are handled by `Intl` with the configured IANA zone, not
   by a fixed UTC offset.
6. An invalid timezone is rejected on write and fails closed if one ever reaches
   evaluation.

## Enforcement points

- **Launch** — `requireApplicationLaunchAccess` evaluates the subject's windows after
  the assignment/schedule decision. Denial returns `403 OUTSIDE_WORKING_HOURS` and
  writes `session.launch_denied` with `reason: "OUTSIDE_WORKING_HOURS"` and the denying
  `windowId`.
- **Reconnect** — `reconnectSession` re-evaluates the windows. A session outside the
  window is **terminated** (`end_reason = outside_working_hours`) and the reconnect is
  refused, so an open socket cannot outlive the policy. The refusal is audited as
  `session.reconnect_denied`.
- **Administration** — `GET/POST/PUT/DELETE /api/v1/admin/security/working-hours`,
  gated by `security.read` / `security.write`, CSRF-protected on writes, org-scoped,
  and audited (`security.working_hours_created|updated|deleted`). The admin panel is in
  **Admin → Security → ساعات کاری امنیتی**.

## Evidence

| Command | Result |
|---|---|
| `npx vitest run tests/unit/working-hours.test.ts` | 8 passed (OR/AND semantics, days, overnight, DST, invalid zone) |
| `npx vitest run tests/integration/working-hours.test.ts` | 4 passed (validation, launch denial + audit, reconnect termination, disable/delete recovery, permission split) |
| `pnpm -r typecheck` | all workspaces pass |

## Known limits

- The portal still lists an application outside its working hours; the launch is
  refused. Hiding a tile is not enforcement, and the same choice already applies to
  application schedules.
- An **already-running** session is not terminated merely because the clock passes the
  end time. It is terminated on the next reconnect attempt. A background sweep that
  closes live sessions at the window boundary is not implemented.
- Only one timezone model is supported: the explicitly stored IANA zone per window. A
  tenant-vs-user-vs-host resolution order is not implemented.
- The control is not a substitute for RDS licensing, OS session limits or an OS
  isolation boundary.
