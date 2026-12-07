-- NetPlus print-to-PDF jobs (Phase 5).
-- The base print_jobs row exists in 001_init.sql. This additive migration links
-- a job to the existing one-time file-transfer delivery and records the render
-- limits. No PDF bytes live in PostgreSQL.
ALTER TABLE print_jobs
  ADD COLUMN IF NOT EXISTS transfer_id uuid UNIQUE REFERENCES file_transfers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_kind text NOT NULL DEFAULT 'image'
    CHECK (source_kind IN ('text', 'image')),
  ADD COLUMN IF NOT EXISTS rtl boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_pages integer NOT NULL DEFAULT 40 CHECK (max_pages BETWEEN 1 AND 100),
  ADD COLUMN IF NOT EXISTS error text;

CREATE INDEX IF NOT EXISTS print_jobs_session_created_idx
  ON print_jobs (session_id, created_at DESC);
