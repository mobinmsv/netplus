-- SEC-002/SEC-003: organization-scoped network access policy.
--
-- The row is optional: no row means "disabled" and preserves the previous
-- behavior for existing installations. CIDR and country values are validated
-- by the API on write; the constraints here protect the two enum-like modes.
-- The migration is intentionally re-runnable: it only uses IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS security_access_settings (
  org_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'disabled'
    CONSTRAINT security_access_settings_mode_check
    CHECK (mode IN ('disabled', 'allowlist', 'denylist')),
  cidrs text[] NOT NULL DEFAULT '{}',
  country_policy text NOT NULL DEFAULT 'disabled'
    CONSTRAINT security_access_settings_country_policy_check
    CHECK (country_policy IN ('disabled', 'allow', 'deny')),
  country_codes text[] NOT NULL DEFAULT '{}',
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS security_access_settings_updated_idx
  ON security_access_settings (updated_at DESC);
