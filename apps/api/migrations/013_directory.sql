-- NetPlus control-plane schema, migration 013: LDAP / Active Directory provider.
--
-- Additive and idempotent: no existing table or column is altered, and a
-- password/TOTP/passkey/OIDC login path is untouched. This migration proves a
-- local mock LDAP slice only; it does not claim real AD/Entra acceptance.
--
-- The service-account bind password is stored only as AES-256-GCM ciphertext
-- produced by apps/api/src/lib/crypto.ts. No token, filter value, user
-- password or directory credential is stored here.
--
-- Rollback (run manually in this order, then remove the schema_migrations row):
--   DROP TABLE IF EXISTS directory_identities;
--   DROP TABLE IF EXISTS directory_providers;
--   DELETE FROM schema_migrations WHERE version = '013_directory.sql';
-- Dropping these tables removes directory links/config only. Local users,
-- roles, sessions and all other identity methods remain intact.

CREATE TABLE IF NOT EXISTS directory_providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider_type text NOT NULL DEFAULT 'ldap' CHECK (provider_type IN ('ldap')),
  name text NOT NULL DEFAULT 'LDAP / Active Directory' CHECK (char_length(name) BETWEEN 1 AND 120),
  enabled boolean NOT NULL DEFAULT false,
  url text NOT NULL DEFAULT '' CHECK (char_length(url) <= 2048),
  base_dn text NOT NULL DEFAULT '' CHECK (char_length(base_dn) <= 1024),
  bind_dn text NOT NULL DEFAULT '' CHECK (char_length(bind_dn) <= 1024),
  bind_password_encrypted text CHECK (bind_password_encrypted IS NULL OR char_length(bind_password_encrypted) <= 8192),
  user_filter text NOT NULL DEFAULT '(&(objectClass=person)(uid={{login}}))' CHECK (char_length(user_filter) BETWEEN 1 AND 1024),
  group_attribute text NOT NULL DEFAULT 'memberOf' CHECK (char_length(group_attribute) BETWEEN 1 AND 100),
  unique_id_attribute text NOT NULL DEFAULT 'objectGUID' CHECK (char_length(unique_id_attribute) BETWEEN 1 AND 100),
  email_attribute text NOT NULL DEFAULT 'mail' CHECK (char_length(email_attribute) BETWEEN 1 AND 100),
  display_name_attribute text NOT NULL DEFAULT 'displayName' CHECK (char_length(display_name_attribute) BETWEEN 1 AND 100),
  -- Explicit admin mapping: [{ "group": "...", "role": "role_key" }]. A
  -- directory value never names a role on its own.
  group_role_map jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(group_role_map) = 'array'),
  jit_provisioning boolean NOT NULL DEFAULT false,
  start_tls boolean NOT NULL DEFAULT false,
  tls_verify boolean NOT NULL DEFAULT true,
  connect_timeout_ms integer NOT NULL DEFAULT 5000 CHECK (connect_timeout_ms BETWEEN 1000 AND 30000),
  operation_timeout_ms integer NOT NULL DEFAULT 10000 CHECK (operation_timeout_ms BETWEEN 1000 AND 30000),
  last_test_at timestamptz,
  last_test_ok boolean,
  last_error_code text CHECK (last_error_code IS NULL OR char_length(last_error_code) <= 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, provider_type)
);
CREATE INDEX IF NOT EXISTS directory_providers_org_idx ON directory_providers (org_id);

-- One row links one local user to one directory identity. `directory_key` is
-- the configured unique attribute (AD objectGUID as lowercase hex) or the
-- normalized DN, so a rename in the directory does not create a second local
-- account. A directory identity can never claim a local account by email:
-- provisioning refuses an existing local email and requires an administrator.
CREATE TABLE IF NOT EXISTS directory_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider_id uuid NOT NULL REFERENCES directory_providers(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  directory_key text NOT NULL CHECK (char_length(directory_key) BETWEEN 1 AND 1024),
  directory_dn text NOT NULL DEFAULT '' CHECK (char_length(directory_dn) <= 1024),
  username text NOT NULL DEFAULT '' CHECK (char_length(username) <= 64),
  email text NOT NULL DEFAULT '' CHECK (char_length(email) <= 320),
  linked_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz,
  UNIQUE (provider_id, directory_key),
  UNIQUE (user_id, provider_id)
);
CREATE INDEX IF NOT EXISTS directory_identities_user_idx ON directory_identities (user_id);
CREATE INDEX IF NOT EXISTS directory_identities_org_idx ON directory_identities (org_id);
