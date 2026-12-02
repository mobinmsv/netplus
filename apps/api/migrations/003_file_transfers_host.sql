-- NetPlus file-transfer vertical slice, migration 003.
-- The base `file_transfers` table already exists in 001_init.sql. These
-- additive columns bind a transfer to the host that served the session and
-- record the user's explicit overwrite consent. No file content is stored in
-- PostgreSQL; only the control-plane spool directory holds bytes temporarily.

ALTER TABLE file_transfers
  ADD COLUMN IF NOT EXISTS host_id uuid REFERENCES hosts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS overwrite boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS detail jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS file_transfers_session_idx
  ON file_transfers (session_id, created_at DESC);

CREATE INDEX IF NOT EXISTS file_transfers_status_idx
  ON file_transfers (status, created_at);
