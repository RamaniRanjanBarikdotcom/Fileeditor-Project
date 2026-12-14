# Multi-tenant access plan traceability

Requirements come from [the access plan](MULTI_TENANT_ACCESS_PLAN.md). The [execution ledger](PROJECT_EXECUTION_MEMORY.md) records gate results and decisions. A row becomes `VERIFIED` once its proving command passes.

| ID | Requirement | Plan section | Task | Files | Proving test or command | Status |
|---|---|---|---|---|---|---|
| ACC-001 | Move the CI workflow from `document-platform/.github/workflows/ci.yml` to the **repository root** `.github/workflows/ci.yml` (GitHub ignores the current location) with `defaults: run: working-directory: document-platform`. Remove the calls to the non-existent `test:blog-studio:e2e` and `test:desktop` scripts and the `\|\| echo` that hides failures. Move `check-blog-studio-upstream.yml` the same way. | 18 | ACC-001 | Root `.github/workflows/`, `docker-compose.ci.yml`, `scripts/test-migrations.mjs` | `actionlint`, [hosted PR gate](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49054448684) passed all checks | VERIFIED |
| ACC-002 | `tests/fixtures/pdf/encrypted-aes256.pdf` was never committed because `.gitignore` contains `*.pdf`. Add `!tests/fixtures/**/*.pdf`, regenerate the fixture (AES-256 encrypted PDF; use `tests/scripts/generate-fixtures.js` if it covers it, otherwise add it there), commit it. Web tests must pass 34/34 on a fresh clone. | 18 | ACC-002 | `.gitignore`, `tests/fixtures/pdf/`, `tests/scripts/generate-fixtures.js` | `corepack pnpm --filter web test` 34/34 from staged-tree export, full suite 157/157, AES-256 revision verified with Pikepdf, live integration 45/45 | VERIFIED |
| ACC-003 | `pnpm audit --prod` reports critical advisories in `next`, `mongodb` and `proxy-addr`. Upgrade `next` and the Express chain; remove `mongodb` from the root `dependencies` (only `scripts/migrate-mongo-to-postgres.mjs` uses it: move it to `devDependencies` or delete the script with owner approval). Target: no critical, high findings reviewed. | 18 | ACC-003 | API, web and root `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml` | `corepack pnpm audit --prod` zero findings, affected suites 89/89, full suite 157/157 | VERIFIED |
| ACC-004 | Remove committed generated files: root `.DS_Store`, root `.pnpm-store/`, `apps/worker/scripts/__pycache__/`. Add a root `.gitignore`. | 18 | ACC-004 | Root `.gitignore` and four generated paths | `git ls-files` empty for generated paths, `git check-ignore` matches, full suite 157/157 | VERIFIED |
| ACC-101 | Create `packages/app-registry` (section 5) with all manifests from section 5.3 and generated `tools.run.*` keys. Tests: unique keys, key format, every key in section 5.3 present, `PermissionKey` type compiles. | 18 | ACC-101 | `packages/app-registry/`, plan §5.3 | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check, full suite 162/162 | VERIFIED |
| ACC-102 | Prisma schema changes and migration M1 (section 6) including backfill SQL. Extend `scripts/test-migrations.mjs`. | 18 | ACC-102 | Prisma schema, `20261213021845_access_control_core/migration.sql`, `scripts/test-migrations.mjs` | Local `corepack pnpm test:migrations` 3 paths, full suite 162/162 | VERIFIED |
| ACC-103 | `CatalogSyncService` (section 5.4) and the startup `tenant_apps` backfill. | 18 | ACC-103 | API access module and `scripts/test-migrations.mjs` | Local `corepack pnpm test:migrations` concurrent sync, idempotence, backfill and authorization data checks, full suite 162/162 | VERIFIED |
| ACC-104 | `RequestContext` middleware and `X-Request-Id`. | 18 | ACC-104 | API `access/request-context.ts`, `main.ts` | `corepack pnpm --filter @docconv/api test` 59/59, request context 4/4, full suite 166/166 | VERIFIED |
| ACC-105 | `AccessService`, `CeilingService`, `AccessCacheService` (sections 7.1–7.4). | 18 | ACC-105 | API access, ceiling, and cache services | `corepack pnpm --filter @docconv/api test` 114/114, full suite 221/221, PostgreSQL evaluation via `test:migrations` | VERIFIED |
| ACC-106 | `GET /me/access`, `GET /me/tenants`. | 18 | ACC-106 | API `me/` and registration flow | `me-access.e2e.test.cjs` 6/6 on loopback stack, full suite 221/221 | VERIFIED |
| ACC-107 | `scripts/grant-super-admin.mjs`; seed sets `is_super_admin` for `SEED_ADMIN_EMAIL`. | 18 | ACC-107 | `scripts/grant-super-admin.mjs`, Prisma seed | `corepack pnpm test:migrations` grant/revoke/seed, full suite 221/221 | VERIFIED |
| ACC-201 | `AuthenticationGuard`, `TenantContextGuard`, `PermissionGuard` with `ACCESS_ENFORCEMENT` modes; env validation. Until migration M2, store DENIED events in the existing `audit_logs` columns (`action = 'access.denied'`, details in `metadata_json`). | 18 | ACC-201 | API access guards, auth validation, Compose and env | `access-guards.test.cjs` 8/8, loopback shadow HTTP 7/7, full suite 229/229 | VERIFIED |
| ACC-202 | Add an access decorator to all 209 routes (section 5.3); `ToolPermissionResolver`. | 18 | ACC-202 | 214 API handlers and tool permission resolver | `access-route-rules.test.cjs` 4/4, full suite 233/233, shadow HTTP 7/7 and logout/tool checks | VERIFIED |
| ACC-203 | Route coverage test and generated `docs/ACCESS_ROUTE_MAP.md` (section 9.6). | 18 | ACC-203 | API route coverage, `docs/ACCESS_ROUTE_MAP.md` | Route coverage tests 2/2, 214 handlers, loopback startup and me/access 7/7, full suite 235/235 | VERIFIED |
| ACC-204 | Run every unit and live suite with `ACCESS_ENFORCEMENT=shadow`. Every shadow denial must be explained: either a wrong decorator/default (fix it) or a real gap in the old checks (record it in the ledger, then fix). Target: zero unexplained denials. | 18 | ACC-204 | Root CI workflow, shadow audit report | [Hosted shadow gate](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49140964882), all suites passed and four explained denials | VERIFIED |
| ACC-205 | Replace the `platformRole === ADMIN` checks with `platform.limits.bypass`; decorate the two `@PlatformRoles` routes with platform permissions. | 18 | ACC-205 | Conversion, tools, and blog quota services | Tool bypass unit test, quota grant/revoke HTTP suite 8/8, full suite 236/236 | VERIFIED |
| ACC-206 | Default `ACCESS_ENFORCEMENT=enforce`. Remove the legacy role checks: `BlogStudioPermissionGuard` usage, `assertCanWrite`/`assertCanManage` calls in invoicing, role logic in `MemoryAccessService`. | 18 | ACC-206 | API guards and service authorization, Compose, CI | [Hosted enforce gate](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49186961000) passed the full gate, 237/237 unit and 60/60 integration | VERIFIED |
| ACC-301 | Migration M2 (audit v2 + append-only trigger); `AuditService`, `AuditInterceptor`, buffered writer, redaction; move existing auth audit calls. | 18 | ACC-301 | Audit module, M2 migration, auth and guard audit writers | Audit unit 6/6, loopback HTTP 27/27, migration and rollback checks, full suite 243/243 | VERIFIED |
| ACC-302 | `GrantService` with rules T1–T9 (section 8.2) and cascade (section 8.4). | 18 | ACC-302 | Tenant grant service, cascade rules and env validation | Grant rules 7/7, PostgreSQL grant integration 6/6 and 250/250 full tests | VERIFIED |
| ACC-303 | Tenant admin API (section 14.2) except invites. | 18 | ACC-303 | — | — | PLANNED |
| ACC-304 | Invites (section 10.2), including registration from an invite. | 18 | ACC-304 | — | — | PLANNED |
| ACC-305 | `TenantProvisioningService`; registration uses it; tenant switching and `active_organization_id`. | 18 | ACC-305 | — | — | PLANNED |
| ACC-306 | Background work rules (section 9.7); worker skips non-ACTIVE tenants; logging mixin. | 18 | ACC-306 | — | — | PLANNED |
| ACC-307 | Expiry job (section 10.6). | 18 | ACC-307 | — | — | PLANNED |
| ACC-401 | Platform tenant, tenant-app and override APIs; suspension and delete request. | 18 | ACC-401 | — | — | PLANNED |
| ACC-402 | Plan → `tenant_apps` sync (section 10.7). | 18 | ACC-402 | — | — | PLANNED |
| ACC-403 | Platform users (suspend, force sign-out with `tokens_valid_after`) and staff roles (P1–P2). | 18 | ACC-403 | — | — | PLANNED |
| ACC-404 | Audit explorer and export; system log endpoints. | 18 | ACC-404 | — | — | PLANNED |
| ACC-405 | Impersonation (section 11.3). | 18 | ACC-405 | — | — | PLANNED |
| ACC-501 | `AccessProvider`, `useCan`, `<Can>`, `X-Access-Version` handling, error-code messages. | 18 | ACC-501 | — | — | PLANNED |
| ACC-502 | Menus from manifests; tenant switcher. | 18 | ACC-502 | — | — | PLANNED |
| ACC-503 | Tenant admin screens (section 15.3) and the invite accept page. | 18 | ACC-503 | — | — | PLANNED |
| ACC-504 | Platform console (section 15.4) and banners. | 18 | ACC-504 | — | — | PLANNED |
| ACC-601 | Audit retention job. | 18 | ACC-601 | — | — | PLANNED |
| ACC-602 | RLS spike (section 13.3) and written decision. | 18 | ACC-602 | — | — | PLANNED |
| ACC-603 | RLS rollout per the decision; database roles; Compose, env and README updates. | 18 | ACC-603 | — | — | PLANNED |
| ACC-604 | Performance benchmark (section 7.5). | 18 | ACC-604 | — | — | PLANNED |
| ACC-701 | Remove the legacy items listed at the end of section 16, each with its own migration. | 18 | ACC-701 | — | — | PLANNED |
| ACC-702 | README, `.env.example`, ledger and route map updated. | 18 | ACC-702 | — | — | PLANNED |
| ACC-801 | Write `docs/ADDING_AN_APP.md` from section 17. | 18 | ACC-801 | — | — | PLANNED |
| ACC-802 | Build one small sub-application using only the checklist (the product owner picks it; if none is chosen, a minimal internal demo app behind a development-only flag). | 18 | ACC-802 | — | — | PLANNED |
| `platform.tenants.read` | Catalog entry — List and view all tenants | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.tenants.create` | Catalog entry — Create a tenant and invite its owner | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.tenants.update` | Catalog entry — Rename and edit tenant settings | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.tenants.suspend` | Catalog entry — Suspend or reactivate a tenant (HIGH) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.tenants.delete` | Catalog entry — Schedule tenant deletion (HIGH) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.tenant_apps.read` | Catalog entry — View a tenant's apps and ceiling | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.tenant_apps.manage` | Catalog entry — Enable/disable apps and tenant permission overrides (HIGH) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.tenant_members.read` | Catalog entry — View any tenant's members and their access | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.tenant_members.manage` | Catalog entry — Assign roles inside any tenant (HIGH) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.users.read` | Catalog entry — Search and view all users | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.users.manage` | Catalog entry — Suspend/reactivate users, force sign-out (HIGH) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.staff.read` | Catalog entry — View platform roles and staff | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.staff.manage` | Catalog entry — Create platform roles and assign them to staff (HIGH) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.role_templates.manage` | Catalog entry — Edit the system `member`/`viewer` templates | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.catalog.read` | Catalog entry — View apps and the permission catalog | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.audit.read` | Catalog entry — Read all audit logs across tenants | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.audit.export` | Catalog entry — Export audit logs (HIGH) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.system_logs.read` | Catalog entry — Conversion events, webhook events, outbox, queues, Blog Studio logs | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.impersonate` | Catalog entry — Act as a user (section 11.3) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.limits.bypass` | Catalog entry — Skip plan limits and quotas. Replaces `platformRole === ADMIN` in `conversions.service.ts`, `tools.service.ts`, `blog-usage.service.ts` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.store.manage` | Catalog entry — Products, prices, releases. Replaces `@PlatformRoles(ADMIN)` in `catalog/products.controller.ts` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.billing.read` | Catalog entry — View all subscriptions and orders | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.billing.manage` | Catalog entry — Refunds, manual plan changes (HIGH) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.feature_flags.read` | Catalog entry — View deployment flags | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `platform.blog.overview` | Catalog entry — Replaces `@PlatformRoles(ADMIN)` on `GET blog-studio/admin/overview` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.settings.read` | Catalog entry — View tenant name and settings | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.settings.update` | Catalog entry — Edit tenant name and settings | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.apps.read` | Catalog entry — See which apps the tenant has | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.members.read` | Catalog entry — See the member list | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.members.invite` | Catalog entry — Invite people | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.members.assign_roles` | Catalog entry — Change members' roles and overrides (HIGH) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.members.suspend` | Catalog entry — Suspend or reactivate members | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.members.remove` | Catalog entry — Remove members (HIGH, blocked during impersonation) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.roles.read` | Catalog entry — View roles and the permission matrix | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.roles.manage` | Catalog entry — Create, edit and delete custom roles (HIGH) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.audit.read` | Catalog entry — Read this tenant's audit log | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.audit.export` | Catalog entry — Export this tenant's audit log | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.billing.read` | Catalog entry — View plan, invoices and usage | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.billing.manage` | Catalog entry — Change plan, cancel, update payment (HIGH, blocked during impersonation) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.api_keys.manage` | Catalog entry — Create and revoke API keys (HIGH, blocked during impersonation; behind `FEATURE_API_KEYS`) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.ownership.transfer` | Catalog entry — Transfer ownership (owner only, blocked during impersonation) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tenant.delete` | Catalog entry — Request tenant deletion (owner only, blocked during impersonation) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.files.upload` | Catalog entry — `files.controller.ts` upload, paste | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.files.read` | Catalog entry — file list, get, download URL | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.files.delete` | Catalog entry — delete file | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.conversions.create` | Catalog entry — `conversions.controller.ts` create | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.conversions.read` | Catalog entry — status, list, download, events stream | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.conversions.cancel` | Catalog entry — cancel | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.<slug>` | Catalog entry — `POST /tools/:slug/execute` resolves the key from the slug | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.merge-pdf` | Generated permission for `merge-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.split-pdf` | Generated permission for `split-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.extract-pdf-pages` | Generated permission for `extract-pdf-pages` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.delete-pdf-pages` | Generated permission for `delete-pdf-pages` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.rotate-pdf` | Generated permission for `rotate-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.watermark-pdf` | Generated permission for `watermark-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.number-pdf-pages` | Generated permission for `number-pdf-pages` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.pdf-metadata` | Generated permission for `pdf-metadata` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.organize-pdf` | Generated permission for `organize-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.alternate-mix-pdf` | Generated permission for `alternate-mix-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.crop-pdf` | Generated permission for `crop-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.resize-pdf` | Generated permission for `resize-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.n-up-pdf` | Generated permission for `n-up-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.header-footer-pdf` | Generated permission for `header-footer-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.bates-numbering-pdf` | Generated permission for `bates-numbering-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.flatten-pdf-forms` | Generated permission for `flatten-pdf-forms` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.word-to-pdf` | Generated permission for `word-to-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.pdf-to-docx` | Generated permission for `pdf-to-docx` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.pdf-to-markdown` | Generated permission for `pdf-to-markdown` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.pdf-to-images` | Generated permission for `pdf-to-images` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.pdf-ocr` | Generated permission for `pdf-ocr` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.url-to-pdf` | Generated permission for `url-to-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.url-to-docx` | Generated permission for `url-to-docx` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.html-to-pdf` | Generated permission for `html-to-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.markdown-to-pdf` | Generated permission for `markdown-to-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.image-to-pdf` | Generated permission for `image-to-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.document-editor` | Generated permission for `document-editor` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.pdf-editor` | Generated permission for `pdf-editor` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.split-pdf-by-bookmarks` | Generated permission for `split-pdf-by-bookmarks` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.split-pdf-in-half` | Generated permission for `split-pdf-in-half` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.split-pdf-by-size` | Generated permission for `split-pdf-by-size` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.split-pdf-by-text` | Generated permission for `split-pdf-by-text` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.remove-pdf-annotations` | Generated permission for `remove-pdf-annotations` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.flip-pdf` | Generated permission for `flip-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.pdf-bookmarks` | Generated permission for `pdf-bookmarks` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.pdf-to-text` | Generated permission for `pdf-to-text` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.scan-to-pdf` | Generated permission for `scan-to-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.compress-pdf` | Generated permission for `compress-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.protect-pdf` | Generated permission for `protect-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.unlock-pdf` | Generated permission for `unlock-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.repair-pdf` | Generated permission for `repair-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.grayscale-pdf` | Generated permission for `grayscale-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.ocr-pdf` | Generated permission for `ocr-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.redact-pdf` | Generated permission for `redact-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.extract-images-from-pdf` | Generated permission for `extract-images-from-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.pdf-to-excel` | Generated permission for `pdf-to-excel` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.pdf-to-powerpoint` | Generated permission for `pdf-to-powerpoint` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.pdf-to-pdfa` | Generated permission for `pdf-to-pdfa` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.powerpoint-to-pdf` | Generated permission for `powerpoint-to-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `tools.run.excel-to-pdf` | Generated permission for `excel-to-pdf` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.generate` | Catalog entry — `POST generations`, `POST generations/:id/cancel`, `POST blogs/:id/regenerate` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.posts.read` | Catalog entry — `GET generations/:id`, `GET blogs`, `GET blogs/:id`, `GET exports/:id`, `GET publishing`, `GET images` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.posts.edit` | Catalog entry — `PATCH blogs/:id` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.posts.delete` | Catalog entry — `DELETE blogs/:id` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.posts.export` | Catalog entry — `POST blogs/:id/exports` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.images.generate` | Catalog entry — `POST blogs/:id/images` (also behind deployment flag `blogStudioImages`) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.images.manage` | Catalog entry — `POST blogs/:blogId/images/:imageId/featured`, `DELETE blogs/:blogId/images/:imageId` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.publish` | Catalog entry — `POST blogs/:id/publish` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.remote_posts.read` | Catalog entry — `GET remote-posts`, `GET remote-posts/:id` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.remote_posts.manage` | Catalog entry — `PATCH/DELETE remote-posts/:id` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.schedules.read` | Catalog entry — `GET schedules` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.schedules.manage` | Catalog entry — `POST schedules`, `POST schedules/import`, `POST schedules/:id/cancel`, `PATCH/DELETE schedules/:id` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.destinations.read` | Catalog entry — `GET destinations`, `GET destinations/:id/categories` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.destinations.manage` | Catalog entry — `POST/PATCH/DELETE destinations…`, `POST destinations/:id/test`, `POST destinations/:id/categories`, `POST destinations/:id/sync`, category mappings (HIGH) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.providers.read` | Catalog entry — `GET providers` (masked) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.providers.manage` | Catalog entry — `POST/PATCH/DELETE providers…`, `POST providers/:id/test` (HIGH) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.prompts.read` | Catalog entry — `GET prompts` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.prompts.manage` | Catalog entry — `POST prompts` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.products.read` | Catalog entry — `GET product-collections`, `GET product-collections/:id/products` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.products.manage` | Catalog entry — create/delete collections and products, `POST product-collections/:id/scrape` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.settings.read` | Catalog entry — `GET settings` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.settings.manage` | Catalog entry — `PATCH settings` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.usage.read` | Catalog entry — `GET usage` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.analytics.read` | Catalog entry — `GET analytics` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.logs.read` | Catalog entry — `GET logs` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.notifications.read` | Catalog entry — `GET notifications`, `POST notifications/:id/read` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.businesses.read` | Catalog entry — `GET businesses`, `GET businesses/:id`, `GET meta` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.businesses.manage` | Catalog entry — `POST/PATCH/DELETE businesses…`, logo, signature | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.contacts.read` | Catalog entry — `GET contacts`, `GET contacts/:id` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.contacts.manage` | Catalog entry — `POST/PATCH/DELETE contacts…` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.contacts.import_export` | Catalog entry — `POST contacts/import` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.items.read` | Catalog entry — `GET items`, `GET items/lookup`, `GET items/:id` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.items.manage` | Catalog entry — `POST/PATCH/DELETE items…` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.items.import_export` | Catalog entry — `POST items/import` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.documents.read` | Catalog entry — `GET documents`, `summary`, `:id`, `:id/html`, `:id/pdf`, `:id/original`, `:id/share-links` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.documents.create` | Catalog entry — `POST documents`, `POST preview`, `PUT :id`, `DELETE :id` (drafts), `POST :id/convert` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.documents.issue` | Catalog entry — `POST :id/issue` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.documents.void` | Catalog entry — `POST :id/void` (HIGH) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.purchases.manage` | Catalog entry — issue purchase documents after checking the purchasing entitlement | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.purchases.prepare` | Create, preview, edit or delete purchase drafts. | 5.3 | ACC-206 | Invoice manifest and DocumentsService | Enforce HTTP fixture confirms free draft creation and 402 on issue. | VERIFIED |
| `invoice.payments.record` | Catalog entry — `POST :id/payments` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.payments.delete` | Catalog entry — `DELETE :id/payments/:paymentId` (HIGH, owner/admin only) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.documents.share` | Catalog entry — `POST/DELETE :id/share-links…` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.documents.email` | Catalog entry — `POST :id/email` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.recurring.read` | Catalog entry — `GET recurring` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.recurring.manage` | Catalog entry — recurring profile management with an independent entitlement check on creation | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.reports.read` | Catalog entry — `GET reports/gstr1`, `reports/vat`, `reports/receivables` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.usage.read` | Catalog entry — `GET usage` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `inventory.warehouses.read` | Catalog entry — `GET warehouses` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `inventory.warehouses.manage` | Catalog entry — `POST/PATCH/DELETE warehouses…` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `inventory.stock.read` | Catalog entry — `GET levels`, `GET movements` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `inventory.stock.adjust` | Catalog entry — `POST adjustments` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `inventory.stock.transfer` | Catalog entry — `POST transfers` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `inventory.stock.reconcile` | Catalog entry — `GET reconcile` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `inventory.receipts.read` | Catalog entry — `GET receipts` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `inventory.receipts.manage` | Catalog entry — post receipts with the existing purchasing entitlement check | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `assistant.projects.read` | Catalog entry — `ai-projects.controller.ts` GETs | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `assistant.projects.manage` | Catalog entry — create/update/archive projects | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `assistant.chat.use` | Catalog entry — `conversations.controller.ts` (create, send message) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `assistant.memories.read` | Catalog entry — `memories.controller.ts` GETs | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `assistant.memories.manage` | Catalog entry — create/edit/pin/delete memories | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `assistant.memories.manage_others` | Catalog entry — Permits editing memories authored by another user | 5.3 | ACC-202 | `packages/app-registry/src/apps/assistant.ts` | `corepack pnpm --filter @docconv/app-registry test` and type contract | VERIFIED |
| `store.cart.use` | Catalog entry — `cart.controller.ts` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `store.orders.read` | Catalog entry — `orders.controller.ts` GETs; checkout POSTs also require `store.cart.use` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `store.licenses.read` | Catalog entry — `licenses.controller.ts` GETs | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `store.licenses.manage_devices` | Catalog entry — deactivate devices | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `store.downloads.use` | Catalog entry — `downloads.controller.ts` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `blog.billing.checkout` | Catalog entry — `POST blog-studio/subscription/checkout` (HIGH, blocked during impersonation) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.contacts.export` | Catalog entry — `GET contacts/export` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `invoice.items.export` | Catalog entry — `GET items/export` | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| `inventory.receipts.cancel` | Catalog entry — `POST receipts/:id/cancel` (HIGH, owner/admin only) | 5.3 | ACC-101 | `packages/app-registry/` | `corepack pnpm --filter @docconv/app-registry test` 5/5 and type-contract check | VERIFIED |
| API-1-01 | `GET /api/v1/me/access` — Authenticated | 14.1 | ACC-106 | API `me/` | `me-access.e2e.test.cjs` 6/6 on loopback stack | VERIFIED |
| API-1-02 | `GET /api/v1/me/tenants` — Authenticated | 14.1 | ACC-106 | API `me/` | `me-access.e2e.test.cjs` 6/6 on loopback stack | VERIFIED |
| API-1-03 | `GET /api/v1/me/activity` — Authenticated | 14.1 | ACC-301 | — | — | PLANNED |
| API-1-04 | `POST /api/v1/auth/switch-tenant` — Authenticated (blocked during impersonation) | 14.1 | ACC-305 | — | — | PLANNED |
| API-1-05 | `POST /api/v1/invites/:token/accept` — Authenticated | 14.1 | ACC-304 | — | — | PLANNED |
| API-1-06 | `GET /api/v1/invites/:token` — Public | 14.1 | ACC-304 | — | — | PLANNED |
| API-2-01 | `GET /api/v1/tenant` — `tenant.settings.read` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-02 | `PATCH /api/v1/tenant` — `tenant.settings.update` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-03 | `GET /api/v1/tenant/apps` — `tenant.apps.read` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-04 | `GET /api/v1/tenant/members` — `tenant.members.read` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-05 | `GET /api/v1/tenant/members/:membershipId` — `tenant.members.read` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-06 | `GET /api/v1/tenant/members/:membershipId/effective-permissions` — `tenant.members.read` (explanations need `tenant.roles.read`) | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-07 | `GET /api/v1/tenant/members/:membershipId/grants` — `tenant.members.assign_roles` (grants this member made) | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-08 | `PUT /api/v1/tenant/members/:membershipId/roles` — `tenant.members.assign_roles` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-09 | `PUT /api/v1/tenant/members/:membershipId/overrides` — `tenant.members.assign_roles` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-10 | `POST /api/v1/tenant/members/:membershipId/suspend` — `tenant.members.suspend` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-11 | `POST /api/v1/tenant/members/:membershipId/reactivate` — `tenant.members.suspend` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-12 | `DELETE /api/v1/tenant/members/:membershipId` — `tenant.members.remove` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-13 | `POST /api/v1/tenant/leave` — Authenticated | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-14 | `GET /api/v1/tenant/invites` — `tenant.members.read` | 14.2 | ACC-304 | — | — | PLANNED |
| API-2-15 | `POST /api/v1/tenant/invites` — `tenant.members.invite` | 14.2 | ACC-304 | — | — | PLANNED |
| API-2-16 | `DELETE /api/v1/tenant/invites/:id` — `tenant.members.invite` | 14.2 | ACC-304 | — | — | PLANNED |
| API-2-17 | `POST /api/v1/tenant/invites/:id/resend` — `tenant.members.invite` | 14.2 | ACC-304 | — | — | PLANNED |
| API-2-18 | `GET /api/v1/tenant/roles` — `tenant.roles.read` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-19 | `POST /api/v1/tenant/roles` — `tenant.roles.manage` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-20 | `PATCH /api/v1/tenant/roles/:id` — `tenant.roles.manage` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-21 | `DELETE /api/v1/tenant/roles/:id` — `tenant.roles.manage` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-22 | `GET /api/v1/tenant/permissions` — `tenant.roles.read` — catalog filtered to the ceiling, grouped by app, each with `canGrant` for the caller | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-23 | `GET /api/v1/tenant/audit-logs` — `tenant.audit.read` | 14.2 | ACC-404 | — | — | PLANNED |
| API-2-24 | `GET /api/v1/tenant/audit-logs/export` — `tenant.audit.export` | 14.2 | ACC-404 | — | — | PLANNED |
| API-2-25 | `POST /api/v1/tenant/ownership-transfer` — `tenant.ownership.transfer` | 14.2 | ACC-303 | — | — | PLANNED |
| API-2-26 | `POST /api/v1/tenant/delete-request` — `tenant.delete` | 14.2 | ACC-303 | — | — | PLANNED |
| API-3-01 | `GET /api/v1/platform/tenants` — `platform.tenants.read` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-02 | `POST /api/v1/platform/tenants` — `platform.tenants.create` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-03 | `GET /api/v1/platform/tenants/:id` — `platform.tenants.read` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-04 | `PATCH /api/v1/platform/tenants/:id` — `platform.tenants.update` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-05 | `POST /api/v1/platform/tenants/:id/suspend` — `platform.tenants.suspend` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-06 | `POST /api/v1/platform/tenants/:id/reactivate` — `platform.tenants.suspend` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-07 | `POST /api/v1/platform/tenants/:id/delete-request` — `platform.tenants.delete` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-08 | `GET /api/v1/platform/tenants/:id/apps` — `platform.tenant_apps.read` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-09 | `GET /api/v1/platform/tenants/:id/ceiling` — `platform.tenant_apps.read` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-10 | `PUT /api/v1/platform/tenants/:id/apps/:appKey` — `platform.tenant_apps.manage` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-11 | `PUT /api/v1/platform/tenants/:id/permission-overrides` — `platform.tenant_apps.manage` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-12 | `GET /api/v1/platform/tenants/:id/members` — `platform.tenant_members.read` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-13 | `PUT /api/v1/platform/tenants/:id/members/:membershipId/roles` — `platform.tenant_members.manage` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-14 | `GET /api/v1/platform/users` — `platform.users.read` | 14.3 | ACC-403 | — | — | PLANNED |
| API-3-15 | `GET /api/v1/platform/users/:id` — `platform.users.read` | 14.3 | ACC-403 | — | — | PLANNED |
| API-3-16 | `POST /api/v1/platform/users/:id/suspend` — `platform.users.manage` | 14.3 | ACC-403 | — | — | PLANNED |
| API-3-17 | `POST /api/v1/platform/users/:id/reactivate` — `platform.users.manage` | 14.3 | ACC-403 | — | — | PLANNED |
| API-3-18 | `POST /api/v1/platform/users/:id/sign-out` — `platform.users.manage` | 14.3 | ACC-403 | — | — | PLANNED |
| API-3-19 | `GET /api/v1/platform/roles` — `platform.staff.read` | 14.3 | ACC-403 | — | — | PLANNED |
| API-3-20 | `POST /api/v1/platform/roles` — `platform.staff.manage` | 14.3 | ACC-403 | — | — | PLANNED |
| API-3-21 | `PATCH /api/v1/platform/roles/:id` — `platform.staff.manage` | 14.3 | ACC-403 | — | — | PLANNED |
| API-3-22 | `DELETE /api/v1/platform/roles/:id` — `platform.staff.manage` | 14.3 | ACC-403 | — | — | PLANNED |
| API-3-23 | `PUT /api/v1/platform/staff/:userId/roles` — `platform.staff.manage` | 14.3 | ACC-403 | — | — | PLANNED |
| API-3-24 | `PATCH /api/v1/platform/role-templates/:key` — `platform.role_templates.manage` | 14.3 | ACC-403 | — | — | PLANNED |
| API-3-25 | `GET /api/v1/platform/apps` — `platform.catalog.read` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-26 | `GET /api/v1/platform/permissions` — `platform.catalog.read` | 14.3 | ACC-401 | — | — | PLANNED |
| API-3-27 | `GET /api/v1/platform/audit-logs` — `platform.audit.read` | 14.3 | ACC-404 | — | — | PLANNED |
| API-3-28 | `GET /api/v1/platform/audit-logs/export` — `platform.audit.export` | 14.3 | ACC-404 | — | — | PLANNED |
| API-3-29 | `GET /api/v1/platform/system/conversion-events` — `platform.system_logs.read` | 14.3 | ACC-404 | — | — | PLANNED |
| API-3-30 | `GET /api/v1/platform/system/webhook-events` — `platform.system_logs.read` | 14.3 | ACC-404 | — | — | PLANNED |
| API-3-31 | `GET /api/v1/platform/system/outbox` — `platform.system_logs.read` | 14.3 | ACC-404 | — | — | PLANNED |
| API-3-32 | `GET /api/v1/platform/system/queues` — `platform.system_logs.read` | 14.3 | ACC-404 | — | — | PLANNED |
| API-3-33 | `GET /api/v1/platform/system/blog-logs` — `platform.system_logs.read` | 14.3 | ACC-404 | — | — | PLANNED |
| API-3-34 | `GET /api/v1/platform/impersonations` — `platform.impersonate` | 14.3 | ACC-405 | — | — | PLANNED |
| API-3-35 | `POST /api/v1/platform/impersonations` — `platform.impersonate` | 14.3 | ACC-405 | — | — | PLANNED |
| API-3-36 | `POST /api/v1/platform/impersonations/:id/end` — `platform.impersonate` (or the session's own token) | 14.3 | ACC-405 | — | — | PLANNED |
| API-3-37 | `GET /api/v1/platform/feature-flags` — `platform.feature_flags.read` | 14.3 | ACC-401 | — | — | PLANNED |
| T1 | Create/edit a custom role with set P — `tenant.roles.manage` — All of P have scope TENANT, are grantable, are inside the ceiling, and `holds(actor, P)` — `PERMISSION_DELEGATION_EXCEEDED` (lists missing keys), `NOT_IN_TENANT_PLAN` | 8.2 | ACC-302 | Tenant grant rules and service | Grant rules 7/7 and PostgreSQL service integration 6/6 | VERIFIED |
| T2 | Edit or delete a system template — — — Never through tenant APIs — `SYSTEM_ROLE_READ_ONLY` | 8.2 | ACC-302 | Tenant grant rules and service | Grant rules 7/7 and PostgreSQL service integration 6/6 | VERIFIED |
| T3 | Assign role R to member M — `tenant.members.assign_roles` — `holds(actor, perms(R))`. `owner` can be assigned only by an owner or the super admin. `admin` only by an owner, the super admin, or an actor whose permissions include every grantable permission in the ceiling — `PERMISSION_DELEGATION_EXCEEDED` | 8.2 | ACC-302 | Tenant grant rules and service | Grant rules 7/7 and PostgreSQL service integration 6/6 | VERIFIED |
| T4 | Any change to your own roles/overrides — — — Forbidden (except super admin) — `SELF_ASSIGNMENT_FORBIDDEN` | 8.2 | ACC-302 | Tenant grant rules and service | Grant rules 7/7 and PostgreSQL service integration 6/6 | VERIFIED |
| T5 | Change roles, overrides or status of member M — as above — `M.tenantPermissions ⊆ actor.tenantPermissions`: you can only manage people whose access is within yours — `TARGET_OUTRANKS_ACTOR` | 8.2 | ACC-302 | Tenant grant rules and service | Grant rules 7/7 and PostgreSQL service integration 6/6 | VERIFIED |
| T6 | Add a member ALLOW override for key k — `tenant.members.assign_roles` — k grantable, in ceiling, `holds(actor, {k})` — `PERMISSION_DELEGATION_EXCEEDED` | 8.2 | ACC-302 | Tenant grant rules and service | Grant rules 7/7 and PostgreSQL service integration 6/6 | VERIFIED |
| T7 | Add a member DENY override — `tenant.members.assign_roles` — T5 applies — — | 8.2 | ACC-302 | Tenant grant rules and service | Grant rules 7/7 and PostgreSQL service integration 6/6 | VERIFIED |
| T8 | Remove or demote the last active owner — — — Never — `LAST_OWNER` (409) | 8.2 | ACC-302 | Tenant grant rules and service | Grant rules 7/7 and PostgreSQL service integration 6/6 | VERIFIED |
| T9 | Invite with roles — `tenant.members.invite` + T3 for each role — Checked when the invite is created **and again when it is accepted** (the inviter may have lost access) — same as T3 | 8.2 | ACC-302 | Tenant grant rules and service | Grant rules 7/7 and PostgreSQL service integration 6/6 | VERIFIED |
| P1 | Create/edit a platform role — `platform.staff.manage` — P all scope PLATFORM, grantable, `holds(actor, P)` | 8.3 | ACC-403 | — | — | PLANNED |
| P2 | Assign a platform role to a user — `platform.staff.manage` — `holds(actor, perms(R))`; not to yourself | 8.3 | ACC-403 | — | — | PLANNED |
| P3 | Set `is_super_admin` — — — Only `scripts/grant-super-admin.mjs` (requires DB access), writes a SECURITY audit event. No API. | 8.3 | ACC-107 | `scripts/grant-super-admin.mjs` and Prisma seed | `test:migrations` CLI confirmation, grant/revoke and audit, `me-access.e2e.test.cjs` rejects API flag writes | VERIFIED |
| P4 | Enable/disable an app or override for a tenant — `platform.tenant_apps.manage` — Bumps the tenant version; ACCESS audit event with before/after | 8.3 | ACC-401 | — | — | PLANNED |
| P5 | Assign roles inside any tenant — `platform.tenant_members.manage` — For T3–T7 the staff member is treated as holding every permission in that tenant's ceiling. T8 (last owner) still applies. Every change is an ACCESS audit event. | 8.3 | ACC-401 | — | — | PLANNED |
| E2E-01 | An admin without `invoice.documents.void` creates a role containing it → 403 `PERMISSION_DELEGATION_EXCEEDED` with `missing`. | 19.2 | ACC-302 | — | — | PLANNED |
| E2E-02 | A member assigns themselves `admin` → 403 `SELF_ASSIGNMENT_FORBIDDEN`. | 19.2 | ACC-302 | — | — | PLANNED |
| E2E-03 | An admin changes the owner's roles → 403 `TARGET_OUTRANKS_ACTOR`. | 19.2 | ACC-302 | — | — | PLANNED |
| E2E-04 | Removing the last owner → 409 `LAST_OWNER`. | 19.2 | ACC-302 | — | — | PLANNED |
| E2E-05 | A tenant A user reads a tenant B invoice, file, blog post and AI memory by id → 404 for each. | 19.2 | ACC-206 | `access-enforcement.e2e.test.cjs` | [Hosted enforce gate](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49186961000) verifies the named enforce-mode case | VERIFIED |
| E2E-06 | Switching to a tenant without membership → 403; the super admin switching → 200 plus an ACCESS audit row. | 19.2 | ACC-305 | — | — | PLANNED |
| E2E-07 | The super admin disables `invoice` for tenant A → the next request from a tenant A member gets `APP_DISABLED`; re-enabling restores the previous access with no role changes. | 19.2 | ACC-401 | — | — | PLANNED |
| E2E-08 | Removing `invoice.documents.issue` from an admin's custom role → users that admin granted it to lose it; cascade audit rows exist. | 19.2 | ACC-302 | — | — | PLANNED |
| E2E-09 | An invite created by an admin who loses a permission before the invite is accepted → the accepted membership does not get that permission. | 19.2 | ACC-304 | — | — | PLANNED |
| E2E-10 | Impersonation: the target's permissions apply; `tenant.billing.manage` and password change are blocked; every audit row has `impersonator_user_id`; the token stops working after expiry; there is no refresh. | 19.2 | ACC-405 | — | — | PLANNED |
| E2E-11 | A suspended tenant → 403 `TENANT_SUSPENDED` on tenant routes, billing still readable, recurring invoices do not run. | 19.2 | ACC-401 | — | — | PLANNED |
| E2E-12 | A user loses `invoice.documents.issue` → their auto-issuing recurring profile is paused with `CREATOR_LOST_ACCESS`. | 19.2 | ACC-306 | — | — | PLANNED |
| E2E-13 | Force sign-out → the old access token gets 401 `SESSION_REVOKED`. | 19.2 | ACC-403 | — | — | PLANNED |
| E2E-14 | `UPDATE audit_logs …` raises an error; DELETE outside the retention job raises an error. | 19.2 | ACC-301 | M2 trigger, migration harness | `corepack pnpm test:migrations` raises append-only errors for UPDATE and ordinary DELETE on fresh and adopted databases | VERIFIED |
| E2E-15 | A `tools.run.<slug>` permission removed from a member → that server tool returns 403; anonymous use of an anonymous-enabled tool still works. | 19.2 | ACC-206 | `access-enforcement.e2e.test.cjs` | [Hosted enforce gate](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49186961000) verifies the named enforce-mode case | VERIFIED |
| E2E-16 | Phase 6: with RLS on, a raw query without tenant context returns 0 rows from `inv_documents`. | 19.2 | ACC-603 | — | — | PLANNED |
| SEC-01 | Deny by default; the route coverage test runs in CI. | 20 | ACC-203 | API route coverage and permission guard | Startup and CI detect missing rules, enforce guard tests and 214-route map | VERIFIED |
| SEC-02 | The tenant comes only from the JWT; no header or body can change it. | 20 | ACC-201 | Authentication and tenant context guards | `access-guards.test.cjs` ignores injected tenant fields, me/access HTTP compares the signed tenant | VERIFIED |
| SEC-03 | Cross-tenant ids return 404. | 20 | ACC-206 | `access-enforcement.e2e.test.cjs` | [Hosted enforce gate](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49186961000) confirms invoice, file, blog and memory IDs return 404 across tenants. | VERIFIED |
| SEC-04 | Permissions are not in the JWT; versions are checked on every request. | 20 | ACC-105 | Access resolver, cache, JWT | HTTP confirms no permissions in claims and grant version changes on the original token | VERIFIED |
| SEC-05 | `is_super_admin` cannot be set through any API. | 20 | ACC-107 | — | — | PLANNED |
| SEC-06 | Every HIGH-risk permission route has an e2e test for allow and deny. | 20 | ACC-206 | `access-enforcement.e2e.test.cjs` | Phase 2 HTTP verifies invoice void allow and deny. The checklist remains open for the remaining existing and new HIGH-risk endpoints. | IMPLEMENTED |
| SEC-07 | Delegation rules T1–T9 and P1–P5 have tests for both outcomes. | 20 | ACC-302 / ACC-403 | — | — | PLANNED |
| SEC-08 | Impersonation is time-limited, needs a reason, has no refresh token, blocks sensitive actions and is visible in the tenant's audit log. | 20 | ACC-405 | — | — | PLANNED |
| SEC-09 | Audit logs are append-only and contain no secrets (redaction tests). | 20 | ACC-301 | Audit redaction, writer and M2 trigger | Redaction tests and PostgreSQL append-only tests passed. Database role isolation is covered by ACC-603. | VERIFIED |
| SEC-10 | Invite tokens are stored hashed, expire, are single-use and rate-limited. | 20 | ACC-304 | — | — | PLANNED |
| SEC-11 | Admin and invite endpoints are rate-limited (existing `ThrottlerModule`; add a stricter named throttler for `/tenant/invites` and `/platform/*` writes). | 20 | ACC-304 / ACC-401 | — | — | PLANNED |
| SEC-12 | Ownership transfer requires the current password. | 20 | ACC-303 | — | — | PLANNED |
| SEC-13 | **Release gate:** multi-factor authentication (TOTP) for super admin and platform staff accounts before the platform console is enabled in production. There is no MFA in the code today; track it as its own task (section 21, Q6). | 20 | release gate (Q6) | — | — | PLANNED |
| SEC-14 | `ACCESS_ENFORCEMENT=off` and `RLS_ENABLED=false` are rejected or flagged in production by `env.validator.ts` once those phases are complete. | 20 | ACC-201 / ACC-603 | — | — | PLANNED |
| SEC-15 | Database roles follow least privilege (Phase 6). | 20 | ACC-603 | — | — | PLANNED |
| `ACCESS_ENFORCEMENT` | Permission guard mode (section 9.2). Default `shadow` in development during Phase 2, then `enforce`; must be `enforce` in production. Document in `.env.example`; configure Compose API; validate at boot. | 22 | ACC-201 | `.env.example`, `docker-compose.yml`, `env.validator.ts` | Enforce default and production rejection of off and shadow proven in access-guards tests. | VERIFIED |
| `ACCESS_CACHE_TTL_SECONDS` | Access context cache lifetime. Default `300`. Document in `.env.example`; configure Compose API; validate at boot. | 22 | ACC-105 | `.env.example`, `docker-compose.yml`, `env.validator.ts` | `docker compose config --quiet` and boot TTL tests in `access-evaluation.test.cjs` | VERIFIED |
| `ACCESS_GRANT_CASCADE` | Cascade revocation (section 8.4). Default `true`. Document in `.env.example`; configure Compose API; validate at boot. | 22 | ACC-302 | Grant service, env example, validator, Compose | PostgreSQL integration proves both enabled and disabled cascade. | VERIFIED |
| `AUDIT_RETENTION_DAYS` | ACTIVITY/DENIED/SYSTEM retention. Default `365`. Document in `.env.example`; configure Compose API; validate at boot. | 22 | ACC-601 | — | — | PLANNED |
| `AUDIT_SECURITY_RETENTION_DAYS` | SECURITY/ACCESS retention. Default `730`. Document in `.env.example`; configure Compose API; validate at boot. | 22 | ACC-601 | — | — | PLANNED |
| `IMPERSONATION_MAX_MINUTES` | Maximum impersonation session. Default `60`. Document in `.env.example`; configure Compose API; validate at boot. | 22 | ACC-405 | — | — | PLANNED |
| `INVITE_EXPIRY_DAYS` | Invite lifetime. Default `7`. Document in `.env.example`; configure Compose API; validate at boot. | 22 | ACC-304 | — | — | PLANNED |
| `RLS_ENABLED` | Row-level security context setting. Default `false` until Phase 6. Document in `.env.example`; configure Compose API; validate at boot. | 22 | ACC-603 | — | — | PLANNED |
| `DATABASE_MIGRATION_URL` | Owner connection for migrations once RLS roles exist. Default unset (falls back to `DATABASE_URL`). Document in `.env.example`; configure Compose API; validate at boot. | 22 | ACC-603 | — | — | PLANNED |
| DOD-01 | Every API route has an access rule, and the route map is committed and current. | 23 | Final verification | — | — | PLANNED |
| DOD-02 | Super admin, tenant admin and user flows work end to end in the browser, including invites, custom roles, tenant switching, app enable/disable, suspension, impersonation and audit viewing. | 23 | Final verification | — | — | PLANNED |
| DOD-03 | Delegation and cascade rules are proven by tests. | 23 | Final verification | — | — | PLANNED |
| DOD-04 | No legacy role checks remain. | 23 | Final verification | — | — | PLANNED |
| DOD-05 | All existing and new test suites pass in CI from the root workflow. | 23 | Final verification | — | — | PLANNED |
| DOD-06 | `docs/PROJECT_EXECUTION_MEMORY.md` lists every ACC task as `VERIFIED` with evidence; README and `.env.example` are updated. | 23 | Final verification | — | — | PLANNED |
| DOD-07 | A new sub-application can be added by following `docs/ADDING_AN_APP.md` without changing the access core. | 23 | Final verification | — | — | PLANNED |
