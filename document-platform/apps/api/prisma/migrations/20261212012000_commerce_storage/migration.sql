BEGIN;

CREATE TABLE commerce.store_connections (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  marketplace text NOT NULL,
  external_account_id text NOT NULL,
  region text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active',
  credentials_ref text,
  scopes text[] NOT NULL DEFAULT '{}',
  connected_at timestamptz NOT NULL DEFAULT now(),
  last_sync_at timestamptz,
  UNIQUE (org_id, id),
  UNIQUE (org_id, marketplace, external_account_id, region)
);
CREATE INDEX store_connections_org_connected_idx ON commerce.store_connections (org_id, connected_at DESC, id);

CREATE TABLE commerce.products (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  connection_id text NOT NULL,
  external_id text NOT NULL,
  sku text,
  title text NOT NULL,
  attributes_json jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, connection_id, external_id),
  FOREIGN KEY (org_id, connection_id) REFERENCES commerce.store_connections (org_id, id)
);
CREATE INDEX commerce_products_org_updated_idx ON commerce.products (org_id, updated_at DESC, id);

CREATE TABLE commerce.inventory_levels (
  org_id text NOT NULL,
  product_id text NOT NULL,
  location text NOT NULL,
  quantity integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, product_id, location),
  FOREIGN KEY (org_id, product_id) REFERENCES commerce.products (org_id, id)
);

CREATE TABLE commerce.inventory_snapshots (
  org_id text NOT NULL,
  product_id text NOT NULL,
  quantity integer NOT NULL,
  captured_at timestamptz NOT NULL,
  PRIMARY KEY (org_id, product_id, captured_at),
  FOREIGN KEY (org_id, product_id) REFERENCES commerce.products (org_id, id)
) PARTITION BY RANGE (captured_at);
CREATE INDEX inventory_snapshots_org_time_idx ON commerce.inventory_snapshots (org_id, captured_at, product_id);

CREATE TABLE commerce.orders (
  id text NOT NULL,
  org_id text NOT NULL,
  connection_id text NOT NULL,
  external_order_id text NOT NULL,
  status text NOT NULL,
  totals_json jsonb NOT NULL,
  ordered_at timestamptz NOT NULL,
  PRIMARY KEY (org_id, ordered_at, id),
  UNIQUE (org_id, connection_id, external_order_id, ordered_at),
  FOREIGN KEY (org_id, connection_id) REFERENCES commerce.store_connections (org_id, id)
) PARTITION BY RANGE (ordered_at);
CREATE INDEX commerce_orders_org_time_idx ON commerce.orders (org_id, ordered_at DESC, id);

CREATE TABLE commerce.order_items (
  order_id text NOT NULL,
  org_id text NOT NULL,
  order_date timestamptz NOT NULL,
  product_id text NOT NULL,
  qty integer NOT NULL CHECK (qty > 0),
  price numeric(20, 4) NOT NULL,
  fees_json jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (org_id, order_date, order_id, product_id),
  FOREIGN KEY (org_id, order_date, order_id) REFERENCES commerce.orders (org_id, ordered_at, id),
  FOREIGN KEY (org_id, product_id) REFERENCES commerce.products (org_id, id)
);

CREATE TABLE commerce.price_history (
  org_id text NOT NULL,
  product_id text NOT NULL,
  price numeric(20, 4) NOT NULL,
  currency char(3) NOT NULL,
  captured_at timestamptz NOT NULL,
  PRIMARY KEY (org_id, product_id, currency, captured_at),
  FOREIGN KEY (org_id, product_id) REFERENCES commerce.products (org_id, id)
) PARTITION BY RANGE (captured_at);
CREATE INDEX price_history_org_time_idx ON commerce.price_history (org_id, captured_at, product_id, currency);

CREATE TABLE commerce.sync_jobs (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  connection_id text NOT NULL,
  type text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  cursor text,
  started_at timestamptz,
  finished_at timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, connection_id) REFERENCES commerce.store_connections (org_id, id)
);
CREATE INDEX sync_jobs_org_recent_idx ON commerce.sync_jobs (org_id, created_at DESC, id);

CREATE TABLE commerce.sync_cursors (
  org_id text NOT NULL,
  connection_id text NOT NULL,
  resource text NOT NULL,
  cursor text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, connection_id, resource),
  FOREIGN KEY (org_id, connection_id) REFERENCES commerce.store_connections (org_id, id)
);

CREATE TABLE commerce.archive_exports (
  org_id text NOT NULL,
  resource text NOT NULL,
  month_start date NOT NULL,
  object_key text NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, resource, month_start)
);

CREATE VIEW platform.v_commerce_retention AS
SELECT org_id, LEAST(84, GREATEST(1, (value #>> '{}')::integer)) AS months
FROM platform.org_entitlements
WHERE entitlement_key = 'commerce.retention.months'
  AND jsonb_typeof(value) = 'number'
  AND (valid_until IS NULL OR valid_until > now());
GRANT SELECT ON platform.v_commerce_retention TO commerce_app;

CREATE FUNCTION commerce.rotate_partitions(anchor date DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $rotate$
DECLARE
  middle date := date_trunc('month', anchor)::date;
  current_month date := date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date;
  start_at date;
  following date;
  relation text;
  partition_name text;
  month_offset integer;
  created integer := 0;
BEGIN
  IF middle IS NULL OR middle < current_month - INTERVAL '12 months' OR middle > current_month + INTERVAL '12 months' THEN
    RAISE EXCEPTION 'Partition month is outside the supported maintenance window';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('commerce.partition-rotation', 0));
  FOREACH relation IN ARRAY ARRAY['orders', 'inventory_snapshots', 'price_history'] LOOP
    FOR month_offset IN -2..2 LOOP
      start_at := (middle + make_interval(months => month_offset))::date;
      following := (start_at + INTERVAL '1 month')::date;
      partition_name := relation || '_' || to_char(start_at, 'YYYYMM');
      IF to_regclass(format('commerce.%I', partition_name)) IS NULL THEN
        EXECUTE format('CREATE TABLE commerce.%I PARTITION OF commerce.%I FOR VALUES FROM (%L) TO (%L)',
          partition_name, relation,
          to_char(start_at, 'YYYY-MM-DD') || 'T00:00:00Z', to_char(following, 'YYYY-MM-DD') || 'T00:00:00Z');
        created := created + 1;
      END IF;
    END LOOP;
  END LOOP;
  RETURN created;
END
$rotate$;

REVOKE ALL ON FUNCTION commerce.rotate_partitions(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION commerce.rotate_partitions(date) TO commerce_app;
SELECT commerce.rotate_partitions();

COMMIT;
