-- NetPlus host-folder grants, migration 020.
-- A grant exposes exactly one canonical directory on the control-plane Windows
-- host to one organization user. The browser never supplies a path outside the
-- stored root. This is not agent-host filesystem browsing, SMB redirection or a
-- drive letter, and it does not create an OS isolation boundary.

CREATE TABLE host_folder_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 120),
  root_path text NOT NULL CHECK (length(root_path) BETWEEN 3 AND 4096),
  access text NOT NULL CHECK (access IN ('read', 'write')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE INDEX host_folder_grants_org_idx
  ON host_folder_grants (org_id, created_at DESC) WHERE revoked_at IS NULL;
CREATE INDEX host_folder_grants_user_idx
  ON host_folder_grants (org_id, user_id, created_at DESC) WHERE revoked_at IS NULL;
-- One active grant per user and canonical root. Windows paths are
-- case-insensitive, so the uniqueness check is too.
CREATE UNIQUE INDEX host_folder_grants_active_unique_idx
  ON host_folder_grants (org_id, user_id, lower(root_path)) WHERE revoked_at IS NULL;
