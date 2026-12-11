BEGIN;

DO $roles$
DECLARE
  namespace text;
  app_role text;
BEGIN
  FOREACH namespace IN ARRAY ARRAY['platform', 'docs', 'blog', 'invoice', 'memory', 'scraper', 'commerce']
  LOOP
    app_role := namespace || '_app';
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = app_role) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', app_role);
    END IF;

    EXECUTE format('REVOKE ALL ON SCHEMA %I FROM PUBLIC', namespace);
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I', namespace, app_role);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO %I',
      namespace, app_role);
    EXECUTE format('GRANT USAGE ON ALL SEQUENCES IN SCHEMA %I TO %I', namespace, app_role);
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I',
      namespace, app_role);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT USAGE ON SEQUENCES TO %I',
      namespace, app_role);
  END LOOP;
END
$roles$;

CREATE VIEW platform.v_org_basic AS
SELECT id, slug, name
FROM public.organizations;

GRANT USAGE ON SCHEMA platform
  TO docs_app, blog_app, invoice_app, memory_app, scraper_app, commerce_app;
GRANT SELECT ON platform.v_org_basic
  TO docs_app, blog_app, invoice_app, memory_app, scraper_app, commerce_app;
REVOKE INSERT, UPDATE, DELETE ON platform.v_org_basic FROM platform_app;

COMMIT;
