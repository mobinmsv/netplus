# Notifications and host health thresholds (OPS-007 / HOST-011)

Updated: 2026-12-05. Status: implemented and targeted-tested; not yet exercised
against a real SMTP relay or an operator-owned webhook. Those remain operator
acceptance items, not product claims.

## What it does

The notification service sends an alert when one of these stable events occurs:

| Event code | Trigger | Default severity |
|---|---|---|
| `host.offline` | A host has no heartbeat/`last_seen_at` for the configured threshold and is not connected to this control plane | critical |
| `host.reconnected` | A new `host.connected` audit event arrives | info |
| `security.login_lockout` | A failed password/MFA login crosses the lock threshold (`detail.locked=true`) | critical |
| `session.launch_failed` | An agent failure before the session reached running (`pid` is null), or a launch timeout | warning |
| `session.ended_unexpectedly` | A session that had a PID ends for a non-expected reason (`process_exit_1`, capture loss, …) | warning |

Normal endings do not alert: `user_requested`, `admin_requested`,
`access_revoked`, `session_timeout`, `idle_timeout`, `disconnected_timeout`,
`launch_timeout` (reported as a launch failure instead), `window_closed`,
`agent_shutdown`, `process_exit_0`.

Every event includes organization context, and the relevant host, application,
user and session. The event code is the stable identifier in email, webhook JSON
and the delivery ledger. Human titles are Persian; the codes are English.

## Channels

### Email (SMTP)

SMTP is configured **only** through environment variables. The settings API can
enable the channel and choose recipients; it cannot read or write credentials.

| Variable | Meaning |
|---|---|
| `NOTIFICATION_SMTP_HOST` | Submission host. Required for email. |
| `NOTIFICATION_SMTP_PORT` | Default `587` (or `465` when `SECURE=true`). |
| `NOTIFICATION_SMTP_SECURE` | Implicit TLS on connect; default true for port 465. |
| `NOTIFICATION_SMTP_REQUIRE_TLS` | Require STARTTLS; default `true`. |
| `NOTIFICATION_SMTP_ALLOW_INSECURE` | Allow authenticated plaintext. Default `false`; do not enable on an untrusted network. |
| `NOTIFICATION_SMTP_USER` | Optional submission username. |
| `NOTIFICATION_SMTP_PASSWORD` | Optional password. A username without a password leaves email unconfigured. |
| `NOTIFICATION_SMTP_FROM` | Envelope/From address. Required for email. |
| `NOTIFICATION_SMTP_FROM_NAME` | Display name, default `NetPlus`. |
| `NOTIFICATION_SMTP_TIMEOUT_MS` | Connect/response timeout, default `15000`. |

The client is a small dependency-free SMTP submission implementation: EHLO,
optional STARTTLS, AUTH PLAIN/LOGIN, MAIL FROM, RCPT TO, DATA, QUIT. It sends a
UTF-8 base64 text/plain message, not attachments or HTML alternatives. A `sent`
status means the SMTP server accepted the DATA payload (2xx); it is **not** a
delivery receipt, spam-folder guarantee or bounce report.

### Local SMTP sink (development only)

`scripts/dev/smtp-sink.mjs` is a loopback-only SMTP fixture for exercising the
real transport protocol without operator credentials:

```powershell
node scripts/dev/smtp-sink.mjs
# default: 127.0.0.1:2525, messages in .data/smtp-sink/
node scripts/dev/smtp-sink.mjs --port 0 --out .data/smtp-sink
# --port 0 chooses an ephemeral port and prints SMTP_SINK_READY port=<n>
```

It supports EHLO/HELO, MAIL FROM, RCPT TO, DATA, RSET, NOOP and QUIT. Accepted
messages are stored as `<timestamp>-<uuid>.eml` with an `index.json` containing
the file name, envelope sender/recipients, size, receipt time and raw Subject
header. The sink has **no AUTH and no TLS**, binds only `127.0.0.1`, and must
never be exposed to a network or used as a production mail server. It is a test
fixture, not an SMTP relay.

The transport test `tests/integration/smtp-sink.test.ts` spawns the sink on an
ephemeral port and temp directory, sends one rendered `host.offline` alert over
the actual `sendSmtpMail` path, then asserts the `.eml`/index exist, the decoded
Subject and body contain the event content, and injected secret-shaped detail is
absent. Live SMTP acceptance still requires an operator-owned relay, credentials
and TLS configuration; the sink does not satisfy that gate.

### Webhook (generic JSON)

The admin sets an absolute `http(s)` URL. Requests are `POST` with
`content-type: application/json`, `x-netplus-event: <event-code>` and
`user-agent: NetPlus-Notifications/0.1`. Redirects are not followed. A response
outside 2xx is a failure. The response body is never read or stored.

Security rules:

- HTTPS is mandatory in production.
- URLs with embedded credentials or fragments are rejected.
- Loopback/private/link-local targets are rejected in production unless the
  operator sets `NOTIFICATION_WEBHOOK_ALLOW_PRIVATE=true`. This blocks the
  common cloud-metadata SSRF target, but DNS names are not resolved/rebound
  checked; network egress policy remains part of the deployment boundary.
- The URL can contain a capability token, so it is stored but **never returned
  by the API**. Responses expose only `scheme://host/…`. To replace it, type a
  new URL; to remove it, clear the stored URL while disabling the channel.
- `NOTIFICATION_WEBHOOK_TIMEOUT_MS` defaults to `10000`.

## Settings and delivery model

Settings are stored in the existing `settings` table with key `notifications`:
global enabled, email enabled/recipients, webhook enabled/URL, offline threshold
minutes (1–1440, default 5) and cooldown minutes (0–1440, default 15).
`GET/PATCH /api/v1/admin/notifications` and
`POST /api/v1/admin/notifications/test` require `settings.read`/`settings.write`
and CSRF on mutations. Every settings change and test send is audited.

Delivery ledger (`notification_deliveries`):

- `queued`: the attempt row exists, transport not finished. A queued row older
  than 10 minutes is marked failed as `interrupted before completion`; it is
  never presented as delivered.
- `sent`: the transport returned success (SMTP accepted DATA; webhook 2xx).
- `failed`: transport error, non-2xx, timeout or interruption. The sanitized
  error is shown to administrators.
- `disabled`: the channel was off or not configured; no network attempt was
  made. This is recorded for the test-send path and for triggered events once
  per cooldown claim.

A transport failure is never upgraded to `sent`. Email attempts are recorded per
recipient even though one SMTP transaction sends to all recipients.

## Cooldown / deduplication

`notification_dedupe` has one row per `(org_id, event_code, dedupe_key)` and is
claimed with a single atomic `INSERT … ON CONFLICT DO UPDATE … WHERE
last_dispatched_at < now() - cooldown`. Stable keys:

- `host:<host-id>` for offline and reconnected events (event code keeps them
  distinct, so a reconnect can be reported immediately after an offline alert);
- `user:<user-id>:lockout`;
- `session:<session-id>`.

A flapping host therefore produces at most one alert per cooldown window per
event code. Two control-plane instances share the database claim, so they do not
double-send within the cooldown.

## Host health thresholds (HOST-011)

The monitor checks hosts every `NOTIFICATION_POLL_SECONDS` (5–300, default 15).
A host that is not live on the local hub and whose
`last_seen_at`/`connected_at`/`created_at` is older than the organization's
threshold is marked `offline` (if still `online`) and audited as
`host.offline_threshold_exceeded`. This happens even when notifications are
globally disabled. The existing session sweeper still has its own 2-minute
safety sweep; the operator-configured threshold governs alerting, not the
immediate socket-disconnect status written by the WebSocket gateway.

`host.connected` audit events are consumed from a durable cursor
(`notification_state`). A first run records the current maximum audit id, so
installing/upgrading the service never replays history as fresh alerts. An event
that throws is skipped and the cursor advances (at-most-once); a send that
already happened is protected from replay by the cooldown claim.

## Integration

The parent integrates one registration line after the existing route plugins in
`apps/api/src/app.ts`:

```ts
import { registerNotificationRoutes } from "./routes/notifications.js";

// after registerSystemRoutes / registerGateway, with the existing deps:
await registerNotificationRoutes(app, deps);
```

`deps` already contains `{ db, config, hub }`. The plugin starts the background
monitor by default outside `NODE_ENV=test`; tests pass `startMonitor: false` and
an injected fake transport. No shared-package barrel export is required.

## Evidence

- `tests/unit/notifications.test.ts` — templates, escaping, redaction,
  webhook URL policy, event classification, settings validation, SMTP config.
- `tests/unit/smtp-transport.test.ts` — a local fake SMTP server verifies the
  EHLO/MAIL/RCPT/DATA flow, UTF-8 base64 body, header-injection rejection and
  plaintext-auth refusal. No external email is sent.
- `tests/integration/smtp-sink.test.ts` — spawns `scripts/dev/smtp-sink.mjs` and
  sends one rendered alert through `DefaultNotificationTransport`/`sendSmtpMail`
  over loopback; asserts the `.eml`, JSON index, decoded subject/body and absence
  of injected secret detail. No external email is sent.
- `tests/integration/notifications.test.ts` — real PostgreSQL and Fastify:
  settings validation/persistence, masked webhook URL, test-send success and
  failure with a fake transport, disabled-channel recording, host threshold and
  cooldown, reconnect, lockout, launch failure and unexpected end.

## Limitations

- No retry/backoff queue; each event is attempted once. A failed delivery is
  visible in the ledger but is not retried automatically.
- SMTP is one text part; no attachments, HTML alternative, DKIM/SPF setup,
  bounce processing or delivery receipts.
- Webhook DNS rebinding is not solved by the URL validator.
- The host offline threshold does not replace the session sweeper's 2-minute
  status safety net; see above.
- The monitor is in-process. Multi-instance cooldown is database-safe, but
  each instance polls independently and the audit cursor is shared/best-effort.
- No notification history export, acknowledgment workflow, SMS/Teams/Slack
  adapters, or per-trigger enable/disable beyond the global/channel switches.
