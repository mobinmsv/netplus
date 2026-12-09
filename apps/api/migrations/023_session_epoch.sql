-- F-019: an atomic revocation guard. A password reset or suspension bumps the
-- user epoch; any session minted from a stale read carries the old epoch and is
-- rejected on its next request, even if it raced the revocation statements.
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_epoch integer NOT NULL DEFAULT 0;
ALTER TABLE auth_sessions ADD COLUMN IF NOT EXISTS session_epoch integer NOT NULL DEFAULT 0;
