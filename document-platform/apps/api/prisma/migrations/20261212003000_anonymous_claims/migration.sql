ALTER TABLE public."conversion_jobs" ADD COLUMN "anonymous_owner_hash" TEXT;
ALTER TABLE public."conversion_jobs" ADD COLUMN "output_storage_prefix" TEXT;
CREATE INDEX "conversion_jobs_anonymous_owner_hash_expires_at_idx"
  ON public."conversion_jobs"("anonymous_owner_hash", "expires_at");
