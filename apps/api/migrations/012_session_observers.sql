-- P-011 / SES-007: read-only session observation with an explicit owner notice.
--
-- One row represents one observer grant. `expires_at` bounds the observation
-- window independently of the one-time WebSocket ticket TTL. There is no
-- hidden/background mode: every row is created by an authorized admin request
-- and its start/end is written to audit_events and session_events.
--
-- Additive and re-runnable (IF NOT EXISTS only).
CREATE TABLE IF NOT EXISTS session_observers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  observer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  auth_session_id uuid REFERENCES auth_sessions(id) ON DELETE SET NULL,
  client_ip text NOT NULL DEFAULT '',
  user_agent text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  connected_at timestamptz,
  expires_at timestamptz NOT NULL,
  ended_at timestamptz,
  end_reason text
);

CREATE INDEX IF NOT EXISTS session_observers_session_idx
  ON session_observers (session_id, created_at DESC);

CREATE INDEX IF NOT EXISTS session_observers_active_idx
  ON session_observers (session_id, expires_at)
  WHERE ended_at IS NULL;

CREATE INDEX IF NOT EXISTS session_observers_user_idx
  ON session_observers (observer_user_id, created_at DESC);
