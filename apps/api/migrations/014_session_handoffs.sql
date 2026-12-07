-- REF-013: secure QR/mobile session handoff.
--
-- A handoff is a short-lived, single-use pointer from one signed-in browser to
-- another device for the same user. The raw token is returned once in a URL
-- fragment and is never stored; only its SHA-256 hex digest is kept here. The
-- token is not an authentication credential: the phone must sign in normally,
-- and this row only permits one reconnect of the owning user's session.
CREATE TABLE IF NOT EXISTS session_handoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash char(64) NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_ip text NOT NULL DEFAULT '',
  created_user_agent text NOT NULL DEFAULT '',
  redeemed_ip text,
  redeemed_user_agent text
);

CREATE INDEX IF NOT EXISTS session_handoffs_session_idx
  ON session_handoffs (session_id, expires_at);
