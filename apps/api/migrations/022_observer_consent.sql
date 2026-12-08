-- S6.5: explicit owner consent before any observer frame is delivered.
-- connected_at still marks one-time ticket consumption; consent_at marks the
-- owner's explicit approval. Frames are never attached before consent_at.
ALTER TABLE session_observers
  ADD COLUMN IF NOT EXISTS consent_at timestamptz,
  ADD COLUMN IF NOT EXISTS consent_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS session_observers_pending_consent_idx
  ON session_observers (session_id)
  WHERE connected_at IS NOT NULL AND consent_at IS NULL AND ended_at IS NULL;
