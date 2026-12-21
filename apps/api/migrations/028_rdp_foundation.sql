-- RDP-first foundation: host RDP state, automatic per-host Windows accounts,
-- password-sync version, RDP sessions and server-side launch records.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS windows_password_version integer NOT NULL DEFAULT 1;

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS transport text NOT NULL DEFAULT 'agent';
ALTER TABLE sessions
  DROP CONSTRAINT IF EXISTS sessions_transport_check;
ALTER TABLE sessions
  ADD CONSTRAINT sessions_transport_check CHECK (transport IN ('agent', 'rdp'));

CREATE TABLE IF NOT EXISTS host_rdp_state (
  host_id uuid PRIMARY KEY REFERENCES hosts(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  address text NOT NULL DEFAULT '',
  rdp_port integer NOT NULL DEFAULT 3389 CHECK (rdp_port BETWEEN 1 AND 65535),
  certificate_sha256 text NOT NULL DEFAULT '',
  management_elevated boolean NOT NULL DEFAULT false,
  remoteapp_sync_ok boolean NOT NULL DEFAULT false,
  remoteapp_synced_paths jsonb NOT NULL DEFAULT '[]'::jsonb,
  remoteapp_sync_error text,
  rdp_error text,
  reported_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS host_rdp_state_org_idx ON host_rdp_state (org_id);

CREATE TABLE IF NOT EXISTS user_windows_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host_id uuid NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  windows_username text NOT NULL,
  sid text NOT NULL,
  domain text,
  disabled_desired boolean NOT NULL DEFAULT false,
  synced_password_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_synced_at timestamptz,
  last_error text,
  UNIQUE (user_id, host_id),
  UNIQUE (org_id, host_id, sid)
);
CREATE UNIQUE INDEX IF NOT EXISTS user_windows_accounts_host_username_idx
  ON user_windows_accounts (org_id, host_id, lower(windows_username));
CREATE INDEX IF NOT EXISTS user_windows_accounts_user_idx
  ON user_windows_accounts (user_id);
CREATE INDEX IF NOT EXISTS user_windows_accounts_host_idx
  ON user_windows_accounts (host_id);

CREATE TABLE IF NOT EXISTS rdp_launches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  auth_session_id uuid NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  host_id uuid NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  session_id uuid NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
  jti uuid NOT NULL UNIQUE,
  mode text NOT NULL CHECK (mode IN ('desktop', 'remoteapp')),
  rdp_host text NOT NULL,
  rdp_port integer NOT NULL CHECK (rdp_port BETWEEN 1 AND 65535),
  certificate_sha256 text NOT NULL,
  remote_app_program text NOT NULL DEFAULT '',
  remote_app_arguments text NOT NULL DEFAULT '',
  remote_app_working_directory text NOT NULL DEFAULT '',
  windows_username text NOT NULL,
  domain text NOT NULL DEFAULT '',
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rdp_launches_user_idx ON rdp_launches (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS rdp_launches_session_idx ON rdp_launches (session_id);
CREATE INDEX IF NOT EXISTS rdp_launches_expires_idx ON rdp_launches (expires_at) WHERE consumed_at IS NULL;
