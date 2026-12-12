BEGIN;

-- CreateTable
CREATE TABLE "platform"."products" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "flag_key" TEXT NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."plans" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "product_id" TEXT,
    "name" TEXT NOT NULL,
    "interval" TEXT NOT NULL,
    "price_ref_stripe" TEXT,
    "price_ref_razorpay" TEXT,
    "is_public" BOOLEAN NOT NULL DEFAULT false,
    "trial_days" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."plan_entitlements" (
    "plan_id" TEXT NOT NULL,
    "entitlement_key" TEXT NOT NULL,
    "value_int" INTEGER,
    "value_bool" BOOLEAN,

    CONSTRAINT "plan_entitlements_pkey" PRIMARY KEY ("plan_id","entitlement_key")
);

-- CreateTable
CREATE TABLE "platform"."subscriptions" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "plan_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_sub_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "current_period_start" TIMESTAMP(3) NOT NULL,
    "current_period_end" TIMESTAMP(3) NOT NULL,
    "cancel_at" TIMESTAMP(3),

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."org_entitlement_overrides" (
    "org_id" TEXT NOT NULL,
    "entitlement_key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3),

    CONSTRAINT "org_entitlement_overrides_pkey" PRIMARY KEY ("org_id","entitlement_key")
);

-- CreateTable
CREATE TABLE "platform"."org_entitlements" (
    "org_id" TEXT NOT NULL,
    "entitlement_key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "source" TEXT NOT NULL,
    "valid_until" TIMESTAMP(3),

    CONSTRAINT "org_entitlements_pkey" PRIMARY KEY ("org_id","entitlement_key")
);

-- CreateTable
CREATE TABLE "platform"."usage_counters" (
    "org_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "used" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "usage_counters_pkey" PRIMARY KEY ("org_id","key","period_start")
);

-- CreateTable
CREATE TABLE "platform"."usage_events" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."credit_ledger" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "products_key_key" ON "platform"."products"("key");

-- CreateIndex
CREATE UNIQUE INDEX "plans_key_key" ON "platform"."plans"("key");

-- CreateIndex
CREATE UNIQUE INDEX "plans_price_ref_stripe_key" ON "platform"."plans"("price_ref_stripe");

-- CreateIndex
CREATE UNIQUE INDEX "plans_price_ref_razorpay_key" ON "platform"."plans"("price_ref_razorpay");

-- CreateIndex
CREATE INDEX "plans_product_id_idx" ON "platform"."plans"("product_id");

-- CreateIndex
CREATE INDEX "subscriptions_org_id_status_current_period_end_idx" ON "platform"."subscriptions"("org_id", "status", "current_period_end");

-- CreateIndex
CREATE INDEX "subscriptions_plan_id_idx" ON "platform"."subscriptions"("plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_provider_provider_sub_id_key" ON "platform"."subscriptions"("provider", "provider_sub_id");

-- CreateIndex
CREATE UNIQUE INDEX "usage_events_idempotency_key_key" ON "platform"."usage_events"("idempotency_key");

-- CreateIndex
CREATE INDEX "usage_events_org_id_key_created_at_idx" ON "platform"."usage_events"("org_id", "key", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "credit_ledger_idempotency_key_key" ON "platform"."credit_ledger"("idempotency_key");

-- CreateIndex
CREATE INDEX "credit_ledger_org_id_created_at_idx" ON "platform"."credit_ledger"("org_id", "created_at");

-- AddForeignKey
ALTER TABLE "platform"."plans" ADD CONSTRAINT "plans_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "platform"."products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform"."plan_entitlements" ADD CONSTRAINT "plan_entitlements_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "platform"."plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform"."subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "platform"."plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
