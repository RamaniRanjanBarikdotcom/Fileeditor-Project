ALTER TABLE "tenant_apps" ADD COLUMN "processed_expiry" TIMESTAMP(3);

UPDATE tenant_apps app
SET processed_expiry = app.expires_at
WHERE app.expires_at IS NOT NULL AND EXISTS (
  SELECT 1 FROM audit_logs audit
  WHERE audit.action = 'tenant.app.expired' AND audit.resource_id = app.id
    AND audit.metadata_json->>'expiryRevision' = ((extract(epoch FROM app.expires_at) * 1000)::bigint)::text
);

-- BEGIN ADOPTION SQL
CREATE OR REPLACE FUNCTION delete_retained_audit_logs(activity_before timestamp, security_before timestamp, batch_size integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
SET app.audit_retention = 'on'
AS $$
DECLARE
  removed integer;
BEGIN
  IF activity_before IS NULL OR security_before IS NULL OR batch_size IS NULL
     OR activity_before > (now() AT TIME ZONE 'UTC') - interval '23 hours'
     OR security_before > (now() AT TIME ZONE 'UTC') - interval '23 hours'
     OR batch_size < 1 OR batch_size > 5000 THEN
    RAISE EXCEPTION 'invalid audit retention cutoff or batch size';
  END IF;

  WITH candidates AS (
    SELECT id FROM public.audit_logs
    WHERE (category IN ('ACCESS', 'SECURITY') AND created_at < security_before)
       OR (category NOT IN ('ACCESS', 'SECURITY') AND created_at < activity_before)
    ORDER BY created_at, id
    LIMIT batch_size
  )
  DELETE FROM public.audit_logs audit USING candidates WHERE audit.id = candidates.id;

  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$;
REVOKE ALL ON FUNCTION delete_retained_audit_logs(timestamp, timestamp, integer) FROM PUBLIC;
-- END ADOPTION SQL
