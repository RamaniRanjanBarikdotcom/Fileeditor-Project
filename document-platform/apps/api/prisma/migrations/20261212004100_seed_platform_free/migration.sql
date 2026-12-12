BEGIN;

ALTER TABLE platform.plan_entitlements ADD CONSTRAINT plan_entitlement_variant
  CHECK (num_nonnulls(value_int, value_bool) = 1 AND (value_int IS NULL OR value_int >= -1));
ALTER TABLE platform.plans ADD CONSTRAINT plan_interval_valid CHECK (interval IN ('month', 'year'));
ALTER TABLE platform.subscriptions ADD CONSTRAINT subscription_period_valid
  CHECK (current_period_end > current_period_start);
ALTER TABLE platform.usage_counters ADD CONSTRAINT usage_counter_nonnegative CHECK (used >= 0);
ALTER TABLE platform.usage_events ADD CONSTRAINT usage_event_positive CHECK (amount > 0);
ALTER TABLE platform.credit_ledger ADD CONSTRAINT credit_ledger_valid CHECK (delta <> 0 AND balance_after >= 0);

INSERT INTO platform.products (id, key, name, status, flag_key) VALUES
  ('platform-docs', 'docs', 'Free Tools', 'active', 'FEATURE_DOCS'),
  ('platform-blog', 'blog', 'Blog Studio', 'active', 'FEATURE_BLOG_STUDIO'),
  ('platform-invoice', 'invoice', 'Invoice Studio', 'active', 'FEATURE_INVOICING'),
  ('platform-memory', 'memory', 'Memory', 'active', 'MEMORY_ENABLED'),
  ('platform-scraper', 'scraper', 'Scraper', 'draft', 'FEATURE_SCRAPER'),
  ('platform-commerce', 'commerce', 'Commerce Seller Tools', 'draft', 'FEATURE_COMMERCE')
ON CONFLICT (key) DO NOTHING;

INSERT INTO platform.plans (id, key, name, interval, is_public)
VALUES ('platform-free', 'free', 'Free', 'month', true)
ON CONFLICT (key) DO NOTHING;

INSERT INTO platform.plan_entitlements (plan_id, entitlement_key, value_int, value_bool)
SELECT plan.id, grants.entitlement_key, grants.value_int, grants.value_bool
FROM platform.plans plan
CROSS JOIN (VALUES
  ('docs.access', NULL::integer, true),
  ('docs.conversions.monthly', 300, NULL::boolean),
  ('docs.max_file_mb', 25, NULL),
  ('blog.access', NULL, false),
  ('invoice.access', NULL, true),
  ('invoice.invoices.monthly', 20, NULL),
  ('invoice.businesses.max', 1, NULL),
  ('invoice.items.max', 100, NULL),
  ('invoice.warehouses.max', 1, NULL),
  ('invoice.seats.max', 1, NULL),
  ('memory.access', NULL, false),
  ('scraper.access', NULL, false),
  ('commerce.access', NULL, false)
) AS grants(entitlement_key, value_int, value_bool)
WHERE plan.key = 'free'
ON CONFLICT (plan_id, entitlement_key) DO NOTHING;

CREATE VIEW platform.v_free_entitlements AS
SELECT ent.entitlement_key,
  CASE
    WHEN ent.value_bool IS NOT NULL THEN to_jsonb(ent.value_bool)
    WHEN ent.value_int = -1 THEN to_jsonb('unlimited'::text)
    ELSE to_jsonb(ent.value_int)
  END AS value
FROM platform.plans plan JOIN platform.plan_entitlements ent ON ent.plan_id = plan.id
WHERE plan.key = 'free';

INSERT INTO platform.org_entitlements (org_id, entitlement_key, value, source)
SELECT org.id, ent.entitlement_key, ent.value, 'free'
FROM public.organizations org CROSS JOIN platform.v_free_entitlements ent
ON CONFLICT (org_id, entitlement_key) DO NOTHING;

CREATE FUNCTION public.seed_platform_free_entitlements() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $seed$
BEGIN
  INSERT INTO platform.org_entitlements (org_id, entitlement_key, value, source)
  SELECT NEW.id, entitlement_key, value, 'free'
  FROM platform.v_free_entitlements
  ON CONFLICT (org_id, entitlement_key) DO NOTHING;
  RETURN NEW;
END
$seed$;

REVOKE ALL ON FUNCTION public.seed_platform_free_entitlements() FROM PUBLIC;
CREATE TRIGGER seed_platform_free_entitlements
AFTER INSERT ON public.organizations
FOR EACH ROW EXECUTE FUNCTION public.seed_platform_free_entitlements();

COMMIT;
