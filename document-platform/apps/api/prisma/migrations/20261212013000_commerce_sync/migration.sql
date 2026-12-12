BEGIN;

CREATE TABLE commerce.write_requests (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  connection_id text NOT NULL,
  product_id text NOT NULL,
  actor_id text NOT NULL,
  operation text NOT NULL CHECK (operation IN ('price', 'inventory')),
  payload_json jsonb NOT NULL,
  status text NOT NULL DEFAULT 'unconfirmed',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  confirmed_at timestamptz,
  finished_at timestamptz,
  error_code text,
  FOREIGN KEY (org_id, connection_id) REFERENCES commerce.store_connections (org_id, id),
  FOREIGN KEY (org_id, product_id) REFERENCES commerce.products (org_id, id)
);
CREATE INDEX write_requests_org_status_idx ON commerce.write_requests (org_id, status, created_at);
CREATE INDEX sync_jobs_queued_idx ON commerce.sync_jobs (type, created_at, id) WHERE status = 'queued';

COMMIT;
