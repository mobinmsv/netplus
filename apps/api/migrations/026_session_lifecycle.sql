-- MULTI-USER 03: per-session lifecycle and worker identity mapping.
-- One worker row per session (session_workers.session_id is already UNIQUE);
-- the worker pid/SID make the mapping auditable against the Windows session.

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS lifecycle_state text;
CREATE INDEX IF NOT EXISTS sessions_lifecycle_state_idx ON sessions (lifecycle_state);

ALTER TABLE session_workers ADD COLUMN IF NOT EXISTS worker_pid integer;
ALTER TABLE session_workers ADD COLUMN IF NOT EXISTS worker_sid text;
ALTER TABLE session_workers ADD COLUMN IF NOT EXISTS windows_session_id integer;
CREATE UNIQUE INDEX IF NOT EXISTS session_workers_host_worker_unique
  ON session_workers (host_id, worker_key);
