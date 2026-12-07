-- Network bind/port/origin settings editable by an administrator.
-- This table is a plan, not an applied state: a save never opens a port and
-- never edits Windows Firewall. Applying writes the restricted config file
-- through an explicitly configured adapter and is audited separately.
CREATE TABLE IF NOT EXISTS network_settings (
  org_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  bind_mode text NOT NULL DEFAULT 'loopback' CHECK (bind_mode IN ('loopback', 'lan')),
  http_port integer NOT NULL DEFAULT 8080 CHECK (http_port BETWEEN 1 AND 65535),
  tls_port integer CHECK (tls_port BETWEEN 1 AND 65535),
  public_origin text NOT NULL DEFAULT 'http://localhost:8080',
  firewall_opt_in boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (tls_port IS NULL OR tls_port <> http_port)
);
