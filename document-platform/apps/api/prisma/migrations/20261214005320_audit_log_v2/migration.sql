ALTER TABLE audit_logs
  DROP CONSTRAINT audit_logs_organization_id_fkey,
  DROP CONSTRAINT audit_logs_user_id_fkey,
  ADD COLUMN category "AuditCategory" NOT NULL DEFAULT 'ACTIVITY',
  ADD COLUMN outcome "AuditOutcome" NOT NULL DEFAULT 'ALLOWED',
  ADD COLUMN actor_type "AuditActorType" NOT NULL DEFAULT 'USER',
  ADD COLUMN impersonator_user_id TEXT,
  ADD COLUMN permission_key VARCHAR(120),
  ADD COLUMN app_key VARCHAR(40),
  ADD COLUMN request_id TEXT,
  ADD COLUMN http_method VARCHAR(8),
  ADD COLUMN path TEXT,
  ADD COLUMN status_code INTEGER,
  ADD COLUMN before_json JSONB,
  ADD COLUMN after_json JSONB;

UPDATE audit_logs
SET category = 'DENIED',
    outcome = 'DENIED',
    actor_type = CASE WHEN user_id IS NULL THEN 'ANONYMOUS'::"AuditActorType" ELSE 'USER'::"AuditActorType" END,
    permission_key = left(metadata_json->>'permission', 120),
    request_id = metadata_json->>'requestId',
    http_method = left(metadata_json->>'method', 8),
    path = metadata_json->>'path'
WHERE action = 'access.denied';

UPDATE audit_logs
SET category = 'SECURITY', actor_type = 'SYSTEM',
    before_json = metadata_json->'before', after_json = metadata_json->'after'
WHERE metadata_json->>'category' = 'SECURITY';

UPDATE audit_logs
SET category = 'SYSTEM', actor_type = 'SYSTEM'
WHERE action = 'ACCESS_CATALOG_SYNCED';

CREATE INDEX audit_logs_organization_id_created_at_idx ON audit_logs (organization_id, created_at DESC);
CREATE INDEX audit_logs_user_id_created_at_idx ON audit_logs (user_id, created_at DESC);
CREATE INDEX audit_logs_category_created_at_idx ON audit_logs (category, created_at DESC);
CREATE INDEX audit_logs_outcome_created_at_idx ON audit_logs (outcome, created_at DESC);
CREATE INDEX audit_logs_app_key_created_at_idx ON audit_logs (app_key, created_at DESC);

-- BEGIN ADOPTION SQL
CREATE UNIQUE INDEX IF NOT EXISTS roles_global_key_unique ON roles (scope, key) WHERE organization_id IS NULL;

CREATE OR REPLACE FUNCTION audit_logs_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('app.audit_retention', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_logs_append_only ON audit_logs;
CREATE TRIGGER audit_logs_append_only
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only();
-- END ADOPTION SQL
