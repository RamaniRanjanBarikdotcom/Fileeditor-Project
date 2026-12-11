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
