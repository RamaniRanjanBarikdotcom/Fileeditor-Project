# Database connections by schema

New repositories obtain a connection from `ProductDatabases.forSchema(schema)`
in the API or use `productDatabaseUrl(schema, env)` in another service.
Each optional `<SCHEMA>_DATABASE_URL` falls back to `DATABASE_URL`. A process
creates a pool on first use of each distinct explicit connection string.
Existing models in `public` still use the legacy connection. See the
[relocation plan](SCHEMA-MIGRATION-PLAN.md) for the coordinated cutover.

The migration creates `*_app` group roles without login. A role can read and
write its own tables and select the basic organization view in `platform`.
It receives neither schema creation privileges nor grants on legacy tables.
Repositories filter by tenant and exchange foreign identifiers through the SDK.
The administrator must run migrations using the same object-owning role across
releases so its default privileges apply to newly created tables.

Provision distinct logins outside Git. For example, the release operator can
use these commands in an approved SQL session and set the corresponding
connection string in the secret manager.

```sql
CREATE ROLE commerce_service LOGIN INHERIT;
GRANT commerce_app TO commerce_service;
```

```text
\password commerce_service
COMMERCE_DATABASE_URL=postgresql://commerce_service:<secret>@<host>/<database>?schema=commerce
```

Grant each login only its own group role. Confirm the migration identity has
permission to provision the group roles or have the database administrator
provision them first. Non-local migration rollout is a release-owner action.

## Tenant queries and pooling

Tenant-facing repositories take a verified organization ID. Use
`tenantWhere(organizationId, filter)` for public Prisma models, then issue the
read or mutation with the returned filter. Models created in a product schema
use the physical `org_id` column. Legacy columns mapped to `organization_id`
keep their spelling. Legacy child records carry an indexed `org_id` derived
from the parent so older writers and new tenant-scoped queries can coexist.
Anonymous conversions keep a null organization until claimed. The system
outbox and recovery workers scan the active work index by status and then
process records by their stored identity.

Use a `connection_limit` on each distinct direct Prisma datasource. Count
every active pool per process, including the legacy pool when a process also
uses a product connection. Keep the sum within Postgres capacity after
reserving connections for the operator, migrations and maintenance.

For example, with 100 database connections and a reserve of 20, two API
replicas with a legacy pool of 12 and a platform pool of 6 reserve 36
connections. Four workers with pools of 8 reserve 32 and two scraper workers
with pools of 4 reserve 8. The total is 76, leaving four within the application
budget. Recalculate when adding pools or scaling replicas.

If PgBouncer manages the database connection budget, put the pooler URL in
the application's datasource environment variable and use a direct operator
connection for Prisma migrations. Confirm transaction pooling compatibility
and measure wait time before tightening either pool limit.

For local query review, start a disposable Postgres instance with
`shared_preload_libraries=pg_stat_statements`, enable the extension there and
exercise representative endpoints with synthetic data. Sort by
`total_exec_time` to identify the largest aggregate cost and inspect both
`calls` and `mean_exec_time`. RLS is an optional follow-up. Pair caller-scoped
queries with transaction-local organization settings and verify worker and
admin roles before introducing policies.
