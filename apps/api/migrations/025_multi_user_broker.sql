-- MULTI-USER 02: Windows identity links, broker ownership, workers and
-- browser connections. No credential material is stored anywhere here.

CREATE TABLE IF NOT EXISTS windows_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Windows SID string (S-1-5-...); the identity, never the username.
  sid text NOT NULL,
  username text NOT NULL,
  domain text,
  provider text NOT NULL DEFAULT 'windows-logon',
  source text NOT NULL DEFAULT 'manual',
  disabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  UNIQUE (org_id, sid),
  UNIQUE (user_id)
);
CREATE INDEX IF NOT EXISTS windows_identities_sid_idx ON windows_identities (sid);

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS windows_sid text;
CREATE INDEX IF NOT EXISTS sessions_windows_sid_idx ON sessions (windows_sid, status);

-- At most one shared-console interactive session per host. Broker sessions set
-- metadata.sharedConsole=true when the host cannot serve independent sessions;
-- a second owner's insert fails instead of silently sharing the console.
CREATE UNIQUE INDEX IF NOT EXISTS sessions_shared_console_unique
  ON sessions (host_id)
  WHERE status IN ('requested', 'launching', 'running', 'disconnected')
    AND (metadata->>'sharedConsole') = 'true';

CREATE TABLE IF NOT EXISTS session_workers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  host_id uuid NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  session_id uuid NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
  worker_key text NOT NULL,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'recovering', 'dead', 'ended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  heartbeat_at timestamptz,
  ended_at timestamptz
);
CREATE INDEX IF NOT EXISTS session_workers_host_state_idx ON session_workers (host_id, state);

CREATE TABLE IF NOT EXISTS session_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'owner' CHECK (kind IN ('owner', 'observer')),
  state text NOT NULL DEFAULT 'attached' CHECK (state IN ('attached', 'detached', 'reconnecting', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  detached_at timestamptz,
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS session_connections_active_unique
  ON session_connections (session_id, user_id, kind)
  WHERE state IN ('attached', 'reconnecting');
CREATE INDEX IF NOT EXISTS session_connections_user_idx ON session_connections (user_id, session_id);
