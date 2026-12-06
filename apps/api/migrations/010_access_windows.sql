-- SEC-004 / SEC-D: security working hours for an organization, a group or a user.
--
-- These windows are a separate control from an application assignment schedule.
-- Both apply; the stricter rule wins. The row is optional: no rows means the
-- organization has no working-hours restriction, preserving existing behaviour.
-- The API validates timezone names and principal existence on write; the
-- constraints here protect the enum-like values and the principal shape.
-- This migration is intentionally re-runnable (IF NOT EXISTS only).
CREATE TABLE IF NOT EXISTS access_windows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  principal_type text NOT NULL
    CONSTRAINT access_windows_principal_type_check
    CHECK (principal_type IN ('organization', 'user', 'group')),
  principal_id uuid,
  days smallint[] NOT NULL DEFAULT '{1,2,3,4,5}',
  start_time text NOT NULL DEFAULT '09:00',
  end_time text NOT NULL DEFAULT '17:00',
  timezone text NOT NULL DEFAULT 'UTC',
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT access_windows_principal_shape_check CHECK (
    (principal_type = 'organization' AND principal_id IS NULL)
    OR (principal_type <> 'organization' AND principal_id IS NOT NULL)
  ),
  CONSTRAINT access_windows_days_check CHECK (
    cardinality(days) BETWEEN 1 AND 7
    AND days <@ ARRAY[0,1,2,3,4,5,6]::smallint[]
  )
);

CREATE INDEX IF NOT EXISTS access_windows_org_idx
  ON access_windows (org_id, enabled);

CREATE INDEX IF NOT EXISTS access_windows_principal_idx
  ON access_windows (org_id, principal_type, principal_id);
