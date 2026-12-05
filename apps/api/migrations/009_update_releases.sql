-- NetPlus signed update releases (SEC-012 / P-016), migration 009.
--
-- The control plane stores operator-signed manifests only. It never hosts an
-- artifact: `artifact_url` points at operator-provided storage and the signed
-- SHA-256/size are the authority used by the host agent before staging.
-- Denormalized columns exist for lookup and audit; `manifest` remains the
-- canonical signed document and is re-verified before it is served.
--
-- Additive and idempotent: safe to re-run on a database that already has it.

CREATE TABLE IF NOT EXISTS update_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  manifest jsonb NOT NULL,
  signature text NOT NULL,
  key_id text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('stable', 'beta', 'dev')),
  version text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('win32', 'linux', 'darwin')),
  arch text NOT NULL CHECK (arch IN ('x64', 'arm64')),
  min_version text NOT NULL,
  rollback_floor text NOT NULL,
  artifact_url text NOT NULL,
  artifact_size bigint NOT NULL CHECK (artifact_size > 0),
  artifact_sha256 text NOT NULL CHECK (artifact_sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'revoked')),
  rollout_percent integer NOT NULL DEFAULT 100 CHECK (rollout_percent BETWEEN 0 AND 100),
  expires_at timestamptz NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES users(id) ON DELETE SET NULL,
  revoke_reason text NOT NULL DEFAULT '',
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One release per organization/channel/platform/arch/version. A revoked
-- version is intentionally not resurrected by republishing the same slot.
CREATE UNIQUE INDEX IF NOT EXISTS update_releases_slot_idx
  ON update_releases (org_id, channel, platform, arch, version);

CREATE INDEX IF NOT EXISTS update_releases_lookup_idx
  ON update_releases (org_id, status, channel, platform, arch, published_at DESC);

CREATE INDEX IF NOT EXISTS update_releases_expiry_idx
  ON update_releases (expires_at);
