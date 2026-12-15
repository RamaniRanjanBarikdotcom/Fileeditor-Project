-- Team Notes proof app (ACC-802, plan §17). Forward-only.
CREATE TABLE "notes" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "created_by_user_id" TEXT NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "notes_organization_id_updated_at_idx" ON "notes"("organization_id", "updated_at" DESC);

ALTER TABLE "notes" ADD CONSTRAINT "notes_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tenant row-level security (plan §13.2), identical to the reviewed tenant policy.
-- BEGIN ADOPTION SQL
ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.notes;
CREATE POLICY tenant_isolation ON public.notes
  USING (organization_id = current_setting('app.tenant_id', true) OR current_setting('app.bypass_rls', true) = 'on')
  WITH CHECK (organization_id = current_setting('app.tenant_id', true) OR current_setting('app.bypass_rls', true) = 'on');
-- END ADOPTION SQL
