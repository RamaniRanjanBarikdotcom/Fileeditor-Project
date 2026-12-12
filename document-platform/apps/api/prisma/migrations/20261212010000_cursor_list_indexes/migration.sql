CREATE INDEX conversion_jobs_org_user_cursor_idx ON public.conversion_jobs (organization_id, user_id, created_at DESC, id DESC);
CREATE INDEX stored_files_org_user_cursor_idx ON public.stored_files (organization_id, user_id, deleted_at, created_at DESC, id DESC);
CREATE INDEX blog_documents_org_cursor_idx ON public.blog_documents (organization_id, updated_at DESC, id DESC);
CREATE INDEX blog_products_org_collection_cursor_idx ON public.blog_products (org_id, collection_id, created_at DESC, id DESC);
CREATE INDEX inv_documents_org_cursor_idx ON public.inv_documents (organization_id, issue_date DESC, created_at DESC, id DESC);
