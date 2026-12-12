BEGIN;

-- AlterTable
ALTER TABLE "platform"."subscriptions" ADD COLUMN     "grace_until" TIMESTAMP(3),
ADD COLUMN     "provider_event_id" TEXT,
ADD COLUMN     "provider_updated_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "platform"."billing_events" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_event_id" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "projection" JSONB NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),
    "notified_at" TIMESTAMP(3),

    CONSTRAINT "billing_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform"."billing_audit" (
    "event_id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "subscription_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "plan_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_audit_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE INDEX "billing_events_processed_at_received_at_idx" ON "platform"."billing_events"("processed_at", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "billing_events_provider_provider_event_id_key" ON "platform"."billing_events"("provider", "provider_event_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_events_provider_digest_key" ON "platform"."billing_events"("provider", "digest");

-- CreateIndex
CREATE INDEX "billing_audit_org_id_created_at_idx" ON "platform"."billing_audit"("org_id", "created_at");

-- AddForeignKey
ALTER TABLE "platform"."billing_audit" ADD CONSTRAINT "billing_audit_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "platform"."billing_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
