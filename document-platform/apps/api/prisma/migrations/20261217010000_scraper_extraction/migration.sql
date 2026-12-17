-- Phase 02: single-page extraction jobs next to crawls, the stored request, the
-- run outcome, and the purge marker for the 24-hour retention sweep.
-- Idempotent, so it also completes databases adopted from `db push`
-- (scripts/adopt-migrations.mjs deploys it after adoption for the CHECKs).
ALTER TABLE scraper.jobs ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'crawl';
ALTER TABLE scraper.jobs ADD COLUMN IF NOT EXISTS request_json JSONB;
ALTER TABLE scraper.jobs ADD COLUMN IF NOT EXISTS outcome TEXT;
ALTER TABLE scraper.jobs ADD COLUMN IF NOT EXISTS purged_at TIMESTAMP(3);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jobs_mode_check' AND conrelid = 'scraper.jobs'::regclass) THEN
    ALTER TABLE scraper.jobs ADD CONSTRAINT jobs_mode_check CHECK (mode IN ('crawl', 'extract'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jobs_extract_single_page_check' AND conrelid = 'scraper.jobs'::regclass) THEN
    ALTER TABLE scraper.jobs ADD CONSTRAINT jobs_extract_single_page_check CHECK (mode <> 'extract' OR max_pages = 1);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jobs_request_json_size_check' AND conrelid = 'scraper.jobs'::regclass) THEN
    ALTER TABLE scraper.jobs ADD CONSTRAINT jobs_request_json_size_check CHECK (request_json IS NULL OR pg_column_size(request_json) <= 65536);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jobs_outcome_check' AND conrelid = 'scraper.jobs'::regclass) THEN
    ALTER TABLE scraper.jobs ADD CONSTRAINT jobs_outcome_check CHECK (outcome IS NULL OR outcome IN ('success', 'partial'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS jobs_purged_at_expires_at_idx ON scraper.jobs (purged_at, expires_at);
