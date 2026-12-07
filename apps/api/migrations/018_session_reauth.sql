-- Phase 7 hardening: record an explicit re-authentication proof on the session.
-- Existing sessions are NULL, so they must step up before sensitive credential
-- changes. A fresh password/passkey login sets it at creation; OIDC/LDAP cannot.

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS reauth_at timestamptz;

CREATE INDEX IF NOT EXISTS auth_sessions_reauth_idx
  ON auth_sessions (reauth_at) WHERE reauth_at IS NOT NULL;
