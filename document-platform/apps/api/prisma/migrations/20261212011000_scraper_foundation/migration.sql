CREATE TABLE scraper.policy_acceptances (
  org_id TEXT NOT NULL,
  version TEXT NOT NULL,
  user_id TEXT NOT NULL,
  accepted_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT policy_acceptances_pkey PRIMARY KEY (org_id, version)
);
CREATE TABLE scraper.jobs (
  id TEXT NOT NULL PRIMARY KEY,
  org_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  url TEXT NOT NULL,
  max_pages INTEGER NOT NULL CHECK (max_pages BETWEEN 1 AND 50),
  status TEXT NOT NULL DEFAULT 'pending',
  error_code TEXT,
  page_count INTEGER,
  started_at TIMESTAMP(3),
  expires_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX jobs_org_id_request_id_key ON scraper.jobs (org_id, request_id);
CREATE INDEX jobs_org_id_created_at_id_idx ON scraper.jobs (org_id, created_at, id);
