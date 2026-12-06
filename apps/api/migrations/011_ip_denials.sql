-- SEC-B: time-boxed IP denials. A denial is active while expires_at is in the
-- future; expiry needs no cron job because every evaluation filters on it.
-- This is an application access control, not a host firewall rule.
CREATE TABLE IF NOT EXISTS security_ip_denials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ip inet NOT NULL,
  reason text NOT NULL DEFAULT '',
  expires_at timestamptz NOT NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS security_ip_denials_active_idx
  ON security_ip_denials (org_id, ip, expires_at DESC);

CREATE INDEX IF NOT EXISTS security_ip_denials_expiry_idx
  ON security_ip_denials (expires_at);
