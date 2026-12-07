-- Editable organization branding for the portal, login hero and footer.
-- Additive only: existing organizations receive the defaults below.
-- The footer default must stay byte-identical to DEFAULT_FOOTER_TEXT in
-- packages/shared/src/schemas.ts so the public endpoint fallback matches the DB.
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS footer_text text NOT NULL DEFAULT 'NetPlus remote enterprise - Powered by network-pulse.ir',
  ADD COLUMN IF NOT EXISTS footer_url text NOT NULL DEFAULT 'https://network-pulse.ir',
  ADD COLUMN IF NOT EXISTS footer_logo_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS login_title text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS login_subtitle text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS boot_title text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS boot_subtitle text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS copyright_text text NOT NULL DEFAULT '© NetPlus';

-- Rollback (manual, then delete the schema_migrations row):
--   ALTER TABLE organizations
--     DROP COLUMN IF EXISTS footer_text,
--     DROP COLUMN IF EXISTS footer_url,
--     DROP COLUMN IF EXISTS footer_logo_url,
--     DROP COLUMN IF EXISTS login_title,
--     DROP COLUMN IF EXISTS login_subtitle,
--     DROP COLUMN IF EXISTS boot_title,
--     DROP COLUMN IF EXISTS boot_subtitle,
--     DROP COLUMN IF EXISTS copyright_text;
--   DELETE FROM schema_migrations WHERE version = '019_branding.sql';
