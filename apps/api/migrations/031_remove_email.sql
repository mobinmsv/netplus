-- Remove email as an account and notification field (2026-12-23).
-- Login, user administration, directory provisioning and OIDC provisioning are
-- all username-based. The legacy email column is retained only as an optional
-- compatibility column with an empty default so old bundles/data still upgrade;
-- no API or UI reads or exposes it.

DROP INDEX IF EXISTS users_org_email_lower_idx;
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE users ALTER COLUMN email SET DEFAULT '';

-- Strip email notification channel settings and historical email deliveries.
UPDATE settings
   SET value = value - 'emailEnabled' - 'emailRecipients',
       updated_at = now()
 WHERE key = 'notifications'
   AND jsonb_typeof(value) = 'object';

DELETE FROM notification_deliveries WHERE channel = 'email';
