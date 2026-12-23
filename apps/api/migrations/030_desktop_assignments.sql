-- Shared Windows desktops: an application of kind 'desktop' may run under a
-- specific portal user's linked Windows account instead of the requester's.
-- ON DELETE RESTRICT keeps a shared desktop from silently reverting to the
-- requester when the assigned user is deleted.
ALTER TABLE applications
  ADD COLUMN desktop_user_id uuid REFERENCES users(id) ON DELETE RESTRICT;

ALTER TABLE rdp_launches
  ADD COLUMN windows_user_id uuid REFERENCES users(id) ON DELETE RESTRICT;

CREATE INDEX applications_desktop_user_id_idx ON applications (desktop_user_id);
CREATE INDEX rdp_launches_windows_user_id_idx ON rdp_launches (windows_user_id);
