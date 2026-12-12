ALTER TABLE public.subscription_plans ADD COLUMN entitlements_json JSONB NOT NULL DEFAULT '{}';
ALTER TABLE public.tools ADD COLUMN required_entitlement TEXT NOT NULL DEFAULT 'docs.access';
