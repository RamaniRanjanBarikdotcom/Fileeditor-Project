# Commerce storage and maintenance

Seller records live in the additive commerce schema. Organization IDs form
part of tenant-owned foreign keys, queries and indexes. Services with a
dedicated COMMERCE_DATABASE_URL use the commerce_app role. Existing platform
licensing and marketplace sales tables retain their current schema.

Orders, price history and inventory snapshots route to UTC monthly
partitions. The SQL migration creates recent and future months. The
maintenance command extends the window two months ahead and copies eligible
tenant-month slices into private R2 objects. Plan entitlement
`commerce.retention.months` sets the retention window for an organization.
The deployment's COMMERCE_RETENTION_MONTHS supplies the default. Schedule the
following command for the first day of each UTC month using the configured
worker environment.

```sh
FEATURE_COMMERCE=true node apps/worker/dist/commerce/maintenance.js
```

Daily reruns can process a backlog in batches of 25 tenant-month slices.
A successful upload creates a durable archive marker. Storage keys take the
form `commerce-archive/{org}/{YYYY-MM}/{resource}.ndjson`. Raw sync responses,
after enforcing the connector privacy contract, live at
`commerce-raw/{org}/{connection}/{date}/{resource}/{sha256}.json` in the
configured private COMMERCE_RAW_BUCKET.

## NEEDS HUMAN

The maintenance command copies data. Approval is required to detach, drop or
delete existing partitions. List the archive markers and compare the objects
to the entire partition before preparing any maintenance operation.

```sh
psql "$REVIEWED_DATABASE_URL" -c 'SELECT org_id, resource, month_start, object_key FROM commerce.archive_exports ORDER BY month_start, resource;'
psql "$REVIEWED_DATABASE_URL" -c "SELECT parent.relname AS parent, child.relname AS partition FROM pg_inherits JOIN pg_class parent ON parent.oid = inhparent JOIN pg_class child ON child.oid = inhrelid JOIN pg_namespace ns ON ns.oid = child.relnamespace WHERE ns.nspname = 'commerce' ORDER BY 1, 2;"
```
