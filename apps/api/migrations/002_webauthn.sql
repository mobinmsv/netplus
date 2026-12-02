-- NetPlus control-plane schema, migration 002: WebAuthn / passkeys.
--
-- Additive only: password + TOTP + recovery-code authentication keeps working.
-- A credential is bound to one local user and one relying party (the RP is
-- resolved from configuration at verification time; rows keep no RP column
-- because rotating an RP invalidates every credential by design).
--
-- Rollback (run manually in this order, then remove the schema_migrations row):
--   DROP TABLE IF EXISTS webauthn_challenges;
--   DROP TABLE IF EXISTS webauthn_credentials;
--   DELETE FROM schema_migrations WHERE version = '002_webauthn.sql';
-- Dropping these tables only removes passkey enrolments; passwords, TOTP and
-- sessions are untouched. Users can re-enrol a passkey afterwards.

CREATE TABLE webauthn_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Base64url credential ID exactly as produced by the authenticator.
  credential_id text NOT NULL,
  -- COSE public key bytes; never returned by the API.
  public_key bytea NOT NULL,
  -- Signature counter. Synced passkeys legitimately report 0 forever; any
  -- non-zero counter must strictly increase (enforced by compare-and-set).
  counter bigint NOT NULL DEFAULT 0 CHECK (counter >= 0),
  transports text[] NOT NULL DEFAULT '{}',
  aaguid text NOT NULL DEFAULT '',
  device_type text NOT NULL DEFAULT '' CHECK (device_type IN ('', 'singleDevice', 'multiDevice')),
  backed_up boolean NOT NULL DEFAULT false,
  label text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  UNIQUE (credential_id)
);
CREATE INDEX webauthn_credentials_user_idx ON webauthn_credentials (user_id, created_at DESC);
CREATE INDEX webauthn_credentials_org_idx ON webauthn_credentials (org_id);

-- Short-lived, single-use ceremony state. The random challenge is stored
-- server-side and bound to an HttpOnly browser cookie (binding_hash); it is
-- consumed atomically and is never written to logs or audit events.
CREATE TABLE webauthn_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('registration', 'authentication')),
  challenge text NOT NULL,
  binding_hash char(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX webauthn_challenges_expiry_idx ON webauthn_challenges (expires_at);
CREATE INDEX webauthn_challenges_user_idx ON webauthn_challenges (user_id, purpose);
