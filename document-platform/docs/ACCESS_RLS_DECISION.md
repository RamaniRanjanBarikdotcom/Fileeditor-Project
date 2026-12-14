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

The full rollout uses the reviewed set of 53 tables with direct organization IDs and one audit exception. Audit rows remain globally queryable by authorized platform endpoints and are protected by database privileges and the append-only trigger. Global role templates are readable but the ordinary tenant policy cannot delete or change them.

Child tables without a direct organization ID, including `blog_category_mappings`, `blog_products`, `blog_schedule_runs`, `conversion_events`, `inv_document_lines`, `member_permission_overrides`, `member_roles`, `platform_role_assignments`, `role_permissions`, and `subscription_events`, rely on parent-resource checks in this rollout.

The targeted live pilot passed 51/51 using the restricted login, before installing M3 on that database. A later benchmark confirmed 0.266 ms p95 overhead while also asserting that each measured scoped query returned its actual fixture row. The full inventory passed 74 live contracts in the native loopback stack.
