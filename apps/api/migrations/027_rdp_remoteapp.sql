-- RemoteApp (MS-RDPERP / RAIL) target fields. The program and options are
-- admin-managed server-side values; a RemoteApp target must name a program.
ALTER TABLE rdp_targets
  ADD COLUMN IF NOT EXISTS remote_app_program text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS remote_app_arguments text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS remote_app_working_directory text NOT NULL DEFAULT '';

ALTER TABLE rdp_targets
  DROP CONSTRAINT IF EXISTS rdp_targets_remoteapp_program_check;

ALTER TABLE rdp_targets
  ADD CONSTRAINT rdp_targets_remoteapp_program_check
  CHECK (execution_mode <> 'remoteapp' OR length(btrim(remote_app_program)) > 0);
