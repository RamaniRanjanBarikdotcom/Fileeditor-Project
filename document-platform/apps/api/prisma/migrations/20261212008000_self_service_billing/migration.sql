BEGIN;

ALTER TABLE platform.plans ADD COLUMN price_stripe_minor_units INTEGER;
ALTER TABLE platform.plans ADD COLUMN price_razorpay_minor_units INTEGER;

CREATE TABLE platform.checkout_sessions (
  org_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  reference TEXT NOT NULL,
  url TEXT NOT NULL,
  expires_at TIMESTAMP(3) NOT NULL,
  CONSTRAINT checkout_sessions_pkey PRIMARY KEY (org_id, request_id)
);
CREATE INDEX checkout_sessions_expires_at_idx ON platform.checkout_sessions (expires_at);

COMMIT;
