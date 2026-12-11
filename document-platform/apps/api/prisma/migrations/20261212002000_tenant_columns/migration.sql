BEGIN;

ALTER TABLE public."subscription_events" ADD COLUMN "org_id" TEXT;
CREATE INDEX "subscription_events_org_id_created_at_idx" ON public."subscription_events"("org_id", "created_at");
ALTER TABLE public."blog_category_mappings" ADD COLUMN "org_id" TEXT;
CREATE INDEX "blog_category_mappings_org_id_created_at_idx" ON public."blog_category_mappings"("org_id", "created_at");
ALTER TABLE public."blog_schedule_runs" ADD COLUMN "org_id" TEXT;
CREATE INDEX "blog_schedule_runs_org_id_created_at_idx" ON public."blog_schedule_runs"("org_id", "created_at");
ALTER TABLE public."blog_products" ADD COLUMN "org_id" TEXT;
CREATE INDEX "blog_products_org_id_created_at_idx" ON public."blog_products"("org_id", "created_at");
ALTER TABLE public."conversion_events" ADD COLUMN "org_id" TEXT;
CREATE INDEX "conversion_events_org_id_created_at_idx" ON public."conversion_events"("org_id", "created_at");
ALTER TABLE public."inv_document_lines" ADD COLUMN "org_id" TEXT;
CREATE INDEX "inv_document_lines_org_id_position_idx" ON public."inv_document_lines"("org_id", "position");
ALTER TABLE public."outbox_events" ADD COLUMN "org_id" TEXT;
CREATE INDEX "outbox_events_org_id_created_at_idx" ON public."outbox_events"("org_id", "created_at");
CREATE INDEX "blog_revisions_organization_id_created_at_idx" ON public."blog_revisions"("organization_id", "created_at");
CREATE INDEX "templates_organization_id_created_at_idx" ON public."templates"("organization_id", "created_at");
CREATE INDEX "conversion_presets_organization_id_created_at_idx" ON public."conversion_presets"("organization_id", "created_at");
CREATE INDEX "api_keys_organization_id_created_at_idx" ON public."api_keys"("organization_id", "created_at");

COMMIT;
