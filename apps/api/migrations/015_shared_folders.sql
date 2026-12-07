-- NetPlus shared-folder vertical slice, migration 015.
-- A shared folder is a persistent org-scoped blob collection. It is not a
-- session file transfer, a host directory, an SMB share or a drive letter.
-- Bytes live in the control-plane shared store; PostgreSQL stores metadata.

CREATE TABLE shared_folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  visibility text NOT NULL DEFAULT 'org' CHECK (visibility IN ('org', 'restricted')),
  quota_bytes bigint NOT NULL CHECK (quota_bytes > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX shared_folders_org_idx
  ON shared_folders (org_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX shared_folders_org_name_idx
  ON shared_folders (org_id, lower(name)) WHERE deleted_at IS NULL;

CREATE TABLE shared_folder_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  folder_id uuid NOT NULL REFERENCES shared_folders(id) ON DELETE CASCADE,
  principal_type text NOT NULL CHECK (principal_type IN ('user', 'group')),
  principal_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('read', 'write')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (folder_id, principal_type, principal_id)
);

CREATE INDEX shared_folder_grants_principal_idx
  ON shared_folder_grants (principal_type, principal_id);

CREATE TABLE shared_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  folder_id uuid NOT NULL REFERENCES shared_folders(id) ON DELETE CASCADE,
  uploader_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  size_bytes bigint NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  sha256 char(64),
  status text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready', 'rejected', 'failed')),
  error text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE UNIQUE INDEX shared_files_folder_name_idx
  ON shared_files (folder_id, lower(name)) WHERE deleted_at IS NULL AND status = 'ready';
CREATE INDEX shared_files_folder_idx
  ON shared_files (folder_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX shared_files_sha_idx
  ON shared_files (sha256) WHERE sha256 IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX shared_files_trash_idx
  ON shared_files (deleted_at) WHERE deleted_at IS NOT NULL;
