-- SEC-005: trusted browser devices (optimization, never a replacement for the
-- password). Trust is opt-in per organization and defaults to off. A browser
-- holds a non-extractable WebCrypto P-256 key plus an HttpOnly device cookie;
-- the cookie identifies the device row, the private key signs a short-lived
-- single-use challenge. Possession of the cookie alone never completes login.
--
-- Additive and idempotent-ish: no existing row is rewritten. auth_sessions
-- gains an assurance level (default single_factor, so older sessions cannot
-- skip MFA) and an optional device binding.
--
-- Rollback (manual, in this order, then remove the schema_migrations row):
--   DROP INDEX IF EXISTS auth_sessions_device_idx;
--   ALTER TABLE auth_sessions DROP COLUMN IF EXISTS device_id;
--   ALTER TABLE auth_sessions DROP COLUMN IF EXISTS assurance;
--   DROP TABLE IF EXISTS trusted_device_challenges;
--   DROP TABLE IF EXISTS trusted_devices;
--   DROP TABLE IF EXISTS trusted_device_settings;
--   DELETE FROM schema_migrations WHERE version = '017_trusted_devices.sql';
-- Dropping these tables removes device trust only. Passwords, TOTP, passkeys,
-- directory identities, OIDC links and user accounts remain intact.

CREATE TABLE IF NOT EXISTS trusted_device_settings (
  org_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'off' CHECK (mode IN ('off', 'optional')),
  trust_days integer NOT NULL DEFAULT 30 CHECK (trust_days BETWEEN 1 AND 365),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS trusted_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label text NOT NULL DEFAULT '' CHECK (char_length(label) <= 60),
  -- Public JWK only: {"kty":"EC","crv":"P-256","x":"...","y":"..."}. A private
  -- key, key_ops, ext or any extra member is rejected before this column.
  public_key_jwk jsonb NOT NULL,
  -- SHA-256 of the HttpOnly np_device cookie token. The raw token is returned
  -- to the browser once (on registration and rotated on every assertion) and is
  -- never stored in PostgreSQL. Lookup is scoped per user, so one browser's
  -- cookie can never identify another user's device.
  cookie_hash char(64) NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  last_ip text NOT NULL DEFAULT '',
  last_user_agent text NOT NULL DEFAULT '',
  revoked_at timestamptz,
  revoked_by uuid REFERENCES users(id) ON DELETE SET NULL,
  revoked_reason text NOT NULL DEFAULT '' CHECK (char_length(revoked_reason) <= 120),
  UNIQUE (user_id, cookie_hash)
);

CREATE INDEX IF NOT EXISTS trusted_devices_user_idx
  ON trusted_devices (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS trusted_devices_org_idx
  ON trusted_devices (org_id, status, created_at DESC);

-- Challenges are short (60 s) and single-use. The challenge value is not a
-- credential: a valid login additionally requires the device's private key.
CREATE TABLE IF NOT EXISTS trusted_device_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id uuid REFERENCES trusted_devices(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('registration', 'assertion')),
  challenge text NOT NULL CHECK (char_length(challenge) BETWEEN 16 AND 128),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE INDEX IF NOT EXISTS trusted_device_challenges_user_idx
  ON trusted_device_challenges (user_id, purpose, expires_at DESC);
CREATE INDEX IF NOT EXISTS trusted_device_challenges_expiry_idx
  ON trusted_device_challenges (expires_at);

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS device_id uuid REFERENCES trusted_devices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assurance text NOT NULL DEFAULT 'single_factor'
    CHECK (assurance IN ('single_factor', 'multi_factor'));

CREATE INDEX IF NOT EXISTS auth_sessions_device_idx
  ON auth_sessions (device_id) WHERE device_id IS NOT NULL;
