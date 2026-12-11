BEGIN;

-- Derive the organization from the parent even when an older writer omits it.
CREATE FUNCTION public.inherit_organization_id() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $trigger$
BEGIN
  EXECUTE format('SELECT organization_id FROM public.%I WHERE id = $1', TG_ARGV[0])
    INTO NEW.org_id USING to_jsonb(NEW)->>TG_ARGV[1];
  RETURN NEW;
END
$trigger$;

CREATE TRIGGER inherit_organization_id
  BEFORE INSERT OR UPDATE OF subscription_id, org_id ON public.subscription_events
  FOR EACH ROW EXECUTE FUNCTION public.inherit_organization_id('subscriptions', 'subscription_id');
UPDATE public.subscription_events AS child
SET org_id = parent.organization_id
FROM public.subscriptions AS parent
WHERE child.subscription_id = parent.id AND child.org_id IS DISTINCT FROM parent.organization_id;

CREATE TRIGGER inherit_organization_id
  BEFORE INSERT OR UPDATE OF destination_id, org_id ON public.blog_category_mappings
  FOR EACH ROW EXECUTE FUNCTION public.inherit_organization_id('blog_destinations', 'destination_id');
UPDATE public.blog_category_mappings AS child
SET org_id = parent.organization_id
FROM public.blog_destinations AS parent
WHERE child.destination_id = parent.id AND child.org_id IS DISTINCT FROM parent.organization_id;

CREATE TRIGGER inherit_organization_id
  BEFORE INSERT OR UPDATE OF schedule_id, org_id ON public.blog_schedule_runs
  FOR EACH ROW EXECUTE FUNCTION public.inherit_organization_id('blog_schedules', 'schedule_id');
UPDATE public.blog_schedule_runs AS child
SET org_id = parent.organization_id
FROM public.blog_schedules AS parent
WHERE child.schedule_id = parent.id AND child.org_id IS DISTINCT FROM parent.organization_id;

CREATE TRIGGER inherit_organization_id
  BEFORE INSERT OR UPDATE OF collection_id, org_id ON public.blog_products
  FOR EACH ROW EXECUTE FUNCTION public.inherit_organization_id('blog_product_collections', 'collection_id');
UPDATE public.blog_products AS child
SET org_id = parent.organization_id
FROM public.blog_product_collections AS parent
WHERE child.collection_id = parent.id AND child.org_id IS DISTINCT FROM parent.organization_id;

CREATE TRIGGER inherit_organization_id
  BEFORE INSERT OR UPDATE OF conversion_job_id, org_id ON public.conversion_events
  FOR EACH ROW EXECUTE FUNCTION public.inherit_organization_id('conversion_jobs', 'conversion_job_id');
UPDATE public.conversion_events AS child
SET org_id = parent.organization_id
FROM public.conversion_jobs AS parent
WHERE child.conversion_job_id = parent.id AND child.org_id IS DISTINCT FROM parent.organization_id;

CREATE TRIGGER inherit_organization_id
  BEFORE INSERT OR UPDATE OF document_id, org_id ON public.inv_document_lines
  FOR EACH ROW EXECUTE FUNCTION public.inherit_organization_id('inv_documents', 'document_id');
UPDATE public.inv_document_lines AS child
SET org_id = parent.organization_id
FROM public.inv_documents AS parent
WHERE child.document_id = parent.id AND child.org_id IS DISTINCT FROM parent.organization_id;

-- Outbox entries are operational records. An anonymous job or detached event
-- whose parent has already expired can have a null organization.
CREATE FUNCTION public.inherit_outbox_organization_id() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $trigger$
BEGIN
  CASE NEW.aggregate_type
    WHEN 'ConversionJob' THEN
      SELECT organization_id INTO NEW.org_id FROM public.conversion_jobs WHERE id = NEW.aggregate_id;
    WHEN 'BlogGenerationJob' THEN
      SELECT organization_id INTO NEW.org_id FROM public.blog_generation_jobs WHERE id = NEW.aggregate_id;
    ELSE
      NEW.org_id := NULL;
  END CASE;
  RETURN NEW;
END
$trigger$;
CREATE TRIGGER inherit_outbox_organization_id
  BEFORE INSERT OR UPDATE OF aggregate_type, aggregate_id, org_id ON public.outbox_events
  FOR EACH ROW EXECUTE FUNCTION public.inherit_outbox_organization_id();

UPDATE public.outbox_events AS event
SET org_id = job.organization_id
FROM public.conversion_jobs AS job
WHERE event.aggregate_type = 'ConversionJob' AND event.aggregate_id = job.id
  AND event.org_id IS DISTINCT FROM job.organization_id;
UPDATE public.outbox_events AS event
SET org_id = job.organization_id
FROM public.blog_generation_jobs AS job
WHERE event.aggregate_type = 'BlogGenerationJob' AND event.aggregate_id = job.id
  AND event.org_id IS DISTINCT FROM job.organization_id;

-- A conversion can acquire its first tenant when an anonymous session is claimed.
CREATE FUNCTION public.update_conversion_child_organization() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $trigger$
BEGIN
  UPDATE public.conversion_events SET org_id = NEW.organization_id WHERE conversion_job_id = NEW.id;
  UPDATE public.outbox_events SET org_id = NEW.organization_id
    WHERE aggregate_type = 'ConversionJob' AND aggregate_id = NEW.id;
  RETURN NEW;
END
$trigger$;

CREATE TRIGGER update_conversion_child_organization
  AFTER UPDATE OF organization_id ON public.conversion_jobs
  FOR EACH ROW WHEN (OLD.organization_id IS DISTINCT FROM NEW.organization_id)
  EXECUTE FUNCTION public.update_conversion_child_organization();

COMMIT;
