-- One-click host pairing: the agent starts a short-lived pairing request and
-- opens an admin approval link. No enrollment token is typed by the operator.
CREATE TABLE IF NOT EXISTS host_pairings (
  id uuid PRIMARY KEY,
  secret_hash text NOT NULL,
  public_key_pem text NOT NULL,
  hostname text NOT NULL,
  name text NOT NULL,
  os text NOT NULL,
  version text NOT NULL,
  capabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  org_id uuid REFERENCES organizations(id) ON DELETE SET NULL,
  host_id uuid REFERENCES hosts(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS host_pairings_status_expires_idx
  ON host_pairings (status, expires_at);
CREATE INDEX IF NOT EXISTS host_pairings_org_idx
  ON host_pairings (org_id, created_at DESC);
