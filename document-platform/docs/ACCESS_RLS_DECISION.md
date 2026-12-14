# Tenant row-level security decision

The pilot used PostgreSQL 16.16 on the local loopback fixture and Prisma 6.19.3. Native PostgreSQL was available while the local Docker daemon was unavailable.

| Query | p95 |
|---|---:|
| Baseline indexed invoice read | 0.203 ms |
| The same read with RLS and transaction-local scope | 0.493 ms |
| Measured overhead | 0.290 ms |
| Plan allowance | 2 ms |

Each measurement represents 100 sequential reads of a tenant fixture. The RLS measurement includes setting the restricted pilot role, workspace and bypass state in the same transaction as the query. The test also alternates tenants across concurrent queries, checks a pooled connection after the prior scope has ended, and verifies that an out-of-tenant insert is rejected.

The pilot validates the three actual application tables `inv_documents`, `stored_files`, and `blog_provider_credentials`. It exercises single Prisma operations, raw queries, interactive transactions and Prisma batch transactions. The rollout uses the same transaction-local approach. Run the live fixture stack under the pilot policies first, then apply the reviewed full table inventory using the least-privilege credentials.

Run `corepack pnpm test:rls:spike` with `DATABASE_URL` set to the disposable, migrated PostgreSQL fixture as its owner. The test temporarily enables the policies on the pilot tables and restores their previous unprotected state on completion. Use the production RLS integration suite after rollout.

Reference documentation

- [PostgreSQL row security policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html)
- [Prisma 6 query extensions and batch transactions](https://www.prisma.io/docs/orm/v6/prisma-client/client-extensions/query)
