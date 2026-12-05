-- P-050 / TR-003 M3: server-side RDP target model.
--
-- Additive and re-runnable. A target is an admin-configured binding to an
-- existing host and, optionally, an application whose normal deny-by-default
-- assignment policy authorizes the user. A target with no application is not
-- launchable (enforced by the API), so there is no implicit "everyone" grant.
--
-- Credentials are intentionally NOT stored here. The browser never supplies a
-- host, port, certificate or credential; a server-side credential provider is
-- still a blocker. Certificate fingerprints are SHA-256 values pinned for
-- guacd (mode `pinned`) or an explicit lab-only TOFU mode.
CREATE TABLE IF NOT EXISTS rdp_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  host_id uuid NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  application_id uuid REFERENCES applications(id) ON DELETE SET NULL,
  name text NOT NULL,
  rdp_host text NOT NULL,
  rdp_port integer NOT NULL DEFAULT 3389
    CONSTRAINT rdp_targets_port_check CHECK (rdp_port BETWEEN 1 AND 65535),
  domain text NOT NULL DEFAULT '',
  username text NOT NULL,
  security text NOT NULL DEFAULT 'nla'
    CONSTRAINT rdp_targets_security_check
    CHECK (security IN ('nla', 'tls', 'negotiate', 'rdp')),
  certificate_mode text NOT NULL DEFAULT 'pinned'
    CONSTRAINT rdp_targets_certificate_mode_check
    CHECK (certificate_mode IN ('pinned', 'tofu')),
  certificate_fingerprints text[] NOT NULL DEFAULT '{}'
    CONSTRAINT rdp_targets_fingerprints_check
    CHECK (coalesce(array_length(certificate_fingerprints, 1), 0) <= 16),
  execution_mode text NOT NULL DEFAULT 'desktop'
    CONSTRAINT rdp_targets_execution_mode_check
    CHECK (execution_mode IN ('desktop', 'remoteapp')),
  width integer NOT NULL DEFAULT 1920
    CONSTRAINT rdp_targets_width_check CHECK (width BETWEEN 640 AND 7680),
  height integer NOT NULL DEFAULT 1080
    CONSTRAINT rdp_targets_height_check CHECK (height BETWEEN 480 AND 4320),
  dpi integer NOT NULL DEFAULT 96
    CONSTRAINT rdp_targets_dpi_check CHECK (dpi BETWEEN 72 AND 240),
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

CREATE INDEX IF NOT EXISTS rdp_targets_org_enabled_idx
  ON rdp_targets (org_id, enabled);
CREATE INDEX IF NOT EXISTS rdp_targets_host_idx
  ON rdp_targets (host_id);
CREATE INDEX IF NOT EXISTS rdp_targets_application_idx
  ON rdp_targets (application_id)
  WHERE application_id IS NOT NULL;
