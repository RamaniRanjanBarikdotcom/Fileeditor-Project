UPDATE public.subscription_plans
SET entitlements_json = jsonb_build_object(
  'docs.access', true,
  'docs.tools.advanced', tier IN ('PRO', 'BUSINESS'),
  'docs.tools.enterprise', tier = 'BUSINESS',
  'docs.upload.expanded', tier IN ('PRO', 'BUSINESS'),
  'blog.generations.monthly', CASE tier WHEN 'BUSINESS' THEN 15 WHEN 'PRO' THEN 5 ELSE 1 END,
  'blog.credits.monthly', CASE tier WHEN 'BUSINESS' THEN 300 WHEN 'PRO' THEN 100 ELSE 25 END
)
WHERE entitlements_json = '{}';

UPDATE public.tools
SET required_entitlement = CASE minimum_plan
  WHEN 'BUSINESS' THEN 'docs.tools.enterprise'
  WHEN 'PRO' THEN 'docs.tools.advanced'
  ELSE 'docs.access'
END
WHERE required_entitlement = 'docs.access' AND minimum_plan <> 'FREE';

INSERT INTO platform.plan_entitlements (plan_id, entitlement_key, value_int, value_bool)
SELECT id, grants.key, grants.value_int, grants.value_bool
FROM platform.plans
CROSS JOIN (VALUES
  ('docs.upload.expanded', NULL::integer, false),
  ('blog.generations.monthly', 1, NULL::boolean),
  ('blog.credits.monthly', 25, NULL)
) AS grants(key, value_int, value_bool)
WHERE plans.key = 'free'
ON CONFLICT DO NOTHING;

INSERT INTO platform.org_entitlements (org_id, entitlement_key, value, source)
SELECT org.id, grants.entitlement_key, grants.value, 'free'
FROM public.organizations org CROSS JOIN platform.v_free_entitlements grants
ON CONFLICT DO NOTHING;
