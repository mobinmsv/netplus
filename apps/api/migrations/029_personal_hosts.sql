-- Personal hosts: any active portal account may enroll its own Windows computer
-- as a host owned by that user. Organization hosts keep owner_user_id NULL and
-- remain available to every authorized user through normal assignment/broker rules.
ALTER TABLE hosts ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS hosts_org_owner_idx ON hosts (org_id, owner_user_id);
