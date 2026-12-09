# Multi-monitor desktop sessions

Status: **implemented vertical slice, tested at unit/API/protocol level; real monitor geometry is reported by the Windows agent.** This is capture/placement of a chosen display for **desktop** sessions. It is not a virtual multi-monitor desktop, not per-application monitor pinning, and not display reconfiguration.

## What works

- On every authenticated agent connection the host sends a bounded `monitors` list in its signed `hello`: OS monitor id (HMONITOR), device name, virtual-screen x/y, pixel width/height, primary flag and scale factor.
- The control plane stores only the normalized list on the host row and validates every selection against it.
- Before launching a desktop session the portal can read the host's displays and ask which one to connect to. A single-display host is not prompted; the primary is recorded explicitly.
- The API accepts `POST /api/v1/portal/applications/:id/launch` with `{ "monitorId": <number> }`. An unknown or malformed id is a `400` (`MONITOR_NOT_FOUND` / `MONITOR_INVALID` / `MONITOR_UNAVAILABLE`), never a silent fallback to the primary monitor.
- A running desktop session can switch displays over its authenticated session socket with `{ "type": "display.set", "monitorId": <number> }`. The API re-checks ownership, desktop kind, session state, host online state and the stored monitor list; the agent re-checks the live monitor list before changing the capture target.
- The agent captures the selected monitor, maps mouse coordinates from the normalized frame back into that monitor's rectangle, and reports the new monitor in `session.display.result`. The API records `session.metadata.monitorId` and audits `session.display_changed`.
- Switching force-invalidates the static-frame dedupe hash so the browser receives a fresh frame instead of keeping the previous display.
- Desktop sessions use the selected monitor for both raw capture and the composited-screen fallback; the fallback crops from the window's own monitor (or the primary if Windows reports none), not blindly from the primary.

## API and protocol

| Surface | Contract |
|---|---|
| Agent hello | `{ type: "hello", monitors: MonitorInfo[] }` (max 16, normalized) |
| Launch | `{ type: "launch", sessionId, ticket, app, monitorId?, limits }` |
| Live switch | `{ type: "session.display", sessionId, monitorId }` |
| Agent ack | `{ type: "session.display.result", sessionId, monitorId, ok, error? }` |
| Browser request | `{ type: "display.set", monitorId }` |
| Browser event | `{ type: "display", monitorId, monitors }` |
| Display list | `GET /api/v1/portal/applications/:id/displays` → `{ monitors, defaultMonitorId, canSelect }` |
| Session state | `GET /api/v1/portal/sessions/:id/display` → `{ monitors, monitorId, applicationKind, canSwitch }` |

`MonitorInfo` is `{ id, name, x, y, width, height, primary, scaleFactor }`. The id is opaque to the browser; it is validated against the host's last hello and then against the live Windows monitor list in the agent.

## Validation rules

- Monitor ids must be non-negative safe integers; the agent list is capped at 16 entries.
- Coordinates and dimensions are bounded; non-finite, negative-size or malformed entries are dropped.
- A host with no reported displays cannot honour an explicit selection; the agent still refuses an explicit id that no longer exists.
- Only `kind: "desktop"` applications accept `monitorId`; application sessions return `DISPLAY_NOT_DESKTOP`.
- A monitor switch is accepted only while the session is `running`; the WS handler has a small per-second budget and only the owning browser socket can request it.
- The agent never switches a window session, an unknown session or a stopped session.

## UI

- Portal: launching a desktop application with more than one display opens a small dialog listing every reported display, marked primary, with resolution and position. Cancel returns to the portal.
- Session page: desktop sessions show a monitor selector in the header; changing it sends `display.set` and reflects the agent's acknowledgment. A refresh button re-reads the reported display list from the API. The selector is hidden for application sessions and single-display hosts. This manual refresh is not a hot-plug event and is untested on physical multi-display hardware.
- Persian-first copy; remote pixels are never mirrored for RTL.

## Evidence

- `tests/unit/display-selection.test.ts` — monitor list normalization, duplicate/invalid rejection, primary default, explicit selection, malformed ids, host with no displays.
- `tests/unit/agent-control-validation.test.ts` — `session.display` accepted; missing/negative/fractional/string ids rejected; launch schema still validates.
- `tests/integration/multi-monitor.test.ts` — pre-launch display list, explicit secondary-monitor launch reaching the agent, invalid id and wrong-kind rejection, live switch over the session WebSocket with agent ack and persisted metadata, unauthenticated access rejection.
- `tests/transport/transport-contract.test.ts` — the shipping WebSocket transport now declares multi-monitor/file-transfer capability honestly.

## Known limitations

- Monitor ids are HMONITOR values valid for the current agent process/session. A display changed while the agent stays connected is not reported until the agent reconnects; a stale id fails closed (`DISPLAY_MONITOR_NOT_FOUND`), it does not fall back.
- Applications are still captured by window; choosing a monitor does not move an application window to that display.
- No per-monitor quality/DPI scaling controls; capture is at the monitor's native pixel geometry.
- No virtual desktop spanning all displays, no display hot-plug event, no display configuration changes from the portal. The manual refresh re-reads the last reported host list; it does not make the agent re-enumerate live topology.
- Auto-routed desktop launches can select a different host between the display-list request and the launch; a stale monitor id then returns `400`, and the user must relaunch. Pinning the application to a host avoids this.
