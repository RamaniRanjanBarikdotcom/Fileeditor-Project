-- BEGIN ADOPTION SQL
DO $tenant_policies$
DECLARE
  tenant_table text;
  scope_check text := 'organization_id = current_setting(''app.tenant_id'', true) OR current_setting(''app.bypass_rls'', true) = ''on''';
BEGIN
  -- Reviewed against information_schema.columns for the organization_id inventory.
  FOREACH tenant_table IN ARRAY ARRAY[
    'ai_conversations','ai_memories','ai_messages','ai_projects','ai_session_summaries','api_keys',
    'blog_csv_imports','blog_destinations','blog_documents','blog_exports','blog_generation_jobs','blog_images',
    'blog_notifications','blog_product_collections','blog_prompt_templates','blog_provider_credentials',
    'blog_publications','blog_remote_posts','blog_revisions','blog_schedules','blog_sources',
    'blog_studio_permissions','blog_studio_settings','conversion_jobs','conversion_presets','impersonation_sessions',
    'inv_businesses','inv_contacts','inv_documents','inv_goods_receipts','inv_items','inv_payments',
    'inv_recurring_profiles','inv_series','inv_share_links','inv_stock_levels','inv_stock_movements','inv_warehouses',
    'organization_invites','organization_members','quota_reservations','roles','saas_subscriptions',
    'saas_usage_counters','saas_usage_records','saas_usage_reservations','saas_usage_windows','stored_files',
    'subscriptions','templates','tenant_apps','tenant_permission_overrides','usage_records'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', tenant_table);
    IF tenant_table = 'roles' THEN
      DROP POLICY IF EXISTS tenant_system_role_read ON public.roles;
      CREATE POLICY tenant_system_role_read ON public.roles FOR SELECT USING (organization_id IS NULL);
    END IF;
    EXECUTE format('CREATE POLICY tenant_isolation ON public.%I USING (%s) WITH CHECK (%s)',
      tenant_table, scope_check, scope_check);
  END LOOP;
END;
$tenant_policies$;
-- END ADOPTION SQL
