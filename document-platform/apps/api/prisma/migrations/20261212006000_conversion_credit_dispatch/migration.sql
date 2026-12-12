ALTER TABLE public.conversion_jobs ADD COLUMN platform_credit_cost INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.conversion_jobs ADD COLUMN platform_credit_charged_at TIMESTAMP(3);
