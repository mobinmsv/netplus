-- NetPlus control-plane schema, migration 004: generic OpenID Connect SSO.
--
-- Additive only: password, TOTP, recovery codes and WebAuthn/passkeys keep
-- working. The migration deliberately stores no OAuth/OIDC tokens (access,
-- refresh or ID tokens); the callback extracts validated claims and discards
-- the token response. `oidc_transactions` holds only the short-lived protocol
-- state needed to complete one Authorization Code + PKCE exchange.
--
-- Rollback (run manually in this order, then remove the schema_migrations row):
--   DROP TABLE IF EXISTS oidc_transactions;
--   DROP TABLE IF EXISTS external_identities;
--   DELETE FROM schema_migrations WHERE version = '004_oidc.sql';
-- Dropping these tables removes SSO links/transactions only. Local accounts,
-- passwords, TOTP, passkeys and sessions are untouched.

-- A federated identity is one (issuer, subject) pair bound to one local user.
-- `issuer` is compared as the exact discovered issuer identifier. `email` is
-- retained for display/diagnostics only; it is never the lookup key.
CREATE TABLE external_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issuer text NOT NULL CHECK (char_length(issuer) BETWEEN 1 AND 2048),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 255),
  email text NOT NULL DEFAULT '' CHECK (char_length(email) <= 320),
  email_verified boolean NOT NULL DEFAULT false,
  linked_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz,
  UNIQUE (issuer, subject),
  -- One account may have at most one link per provider; re-linking updates it.
  UNIQUE (user_id, issuer)
);
CREATE INDEX external_identities_user_idx ON external_identities (user_id, linked_at DESC);
CREATE INDEX external_identities_org_idx ON external_identities (org_id);

-- Single-use login transaction. The browser-held state is stored only as a
-- SHA-256 hash; the PKCE verifier is AES-256-GCM encrypted with the server
-- session key before it reaches PostgreSQL. No authorization code or token is
-- ever written here.
CREATE TABLE oidc_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  state_hash char(64) NOT NULL UNIQUE,
  nonce text NOT NULL CHECK (char_length(nonce) BETWEEN 16 AND 256),
  code_verifier_encrypted text NOT NULL,
  binding_hash char(64) NOT NULL,
  redirect_uri text NOT NULL CHECK (char_length(redirect_uri) BETWEEN 1 AND 2048),
  return_to text NOT NULL DEFAULT '/' CHECK (char_length(return_to) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX oidc_transactions_expiry_idx ON oidc_transactions (expires_at);
