-- NetPlus notifications (OPS-007) and configurable host health thresholds
-- (HOST-011), migration 007.
--
-- Notification channel/trigger settings are stored in the existing `settings`
-- table under key `notifications`; no duplicate settings table is introduced.
-- This migration only adds the delivery ledger, the per-event cooldown claim
-- table and the audit cursor. SMTP credentials stay in the environment and are
-- never persisted here.

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_code text NOT NULL,
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  dedupe_key text NOT NULL DEFAULT '',
  channel text NOT NULL CHECK (channel IN ('email', 'webhook')),
  recipient text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'disabled')),
  is_test boolean NOT NULL DEFAULT false,
  error text NOT NULL DEFAULT '',
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS notification_deliveries_org_idx
  ON notification_deliveries (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notification_deliveries_event_idx
  ON notification_deliveries (org_id, event_code, created_at DESC);
CREATE INDEX IF NOT EXISTS notification_deliveries_status_idx
  ON notification_deliveries (status, created_at);

-- One row per (organization, event code, stable dedupe key). The dispatch
-- claim is a single ON CONFLICT ... WHERE statement so two control-plane
-- instances cannot both send a flapping-host alert inside the cooldown.
CREATE TABLE IF NOT EXISTS notification_dedupe (
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_code text NOT NULL,
  dedupe_key text NOT NULL,
  last_dispatched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, event_code, dedupe_key)
);

CREATE INDEX IF NOT EXISTS notification_dedupe_time_idx
  ON notification_dedupe (last_dispatched_at);

-- Cursor for durable audit-event consumption. A first run records the current
-- maximum audit id so installing/upgrading the service never replays history as
-- fresh alerts.
CREATE TABLE IF NOT EXISTS notification_state (
  key text PRIMARY KEY,
  value bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
