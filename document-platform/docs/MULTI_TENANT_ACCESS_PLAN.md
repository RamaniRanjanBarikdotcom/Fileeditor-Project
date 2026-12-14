# AppToolkitLab — Multi-tenant access control and sub-application platform

**Implementation plan for an AI coding agent**

| | |
|---|---|
| Repository | `RamaniRanjanBarikdotcom/Fileeditor-Project`, application root `document-platform/` |
| Stack | Next.js 16 (App Router) · NestJS 11 · Prisma 6 · PostgreSQL 16 · Redis 7 + BullMQ · MinIO/S3 |
| Plan version | 1.0 — 2026-12-13 |
| Status | `PLANNED` (record progress in `docs/PROJECT_EXECUTION_MEMORY.md`) |

---

## 0. Rules for the coding agent

Read this section before writing any code.

1. **Work phase by phase** (section 18). Do not start a phase until the previous phase's acceptance criteria pass. One pull request per phase or sub-phase.
2. **Follow the existing repository conventions:**
   - Run commands from `document-platform/` with `corepack pnpm …`.
   - Database changes are **forward-only Prisma migrations** in `apps/api/prisma/migrations/<YYYYMMDDHHMMSS>_<name>/migration.sql`. Never edit an existing migration. Never use `prisma db push`.
   - Seeds (`apps/api/prisma/seed.ts`) must stay idempotent.
   - API unit tests are `node --test` files named `apps/api/test/*.test.cjs` and run against compiled `dist/`. Live end-to-end tests are named `*.e2e.test.cjs`. Add new test files to the matching script in `apps/api/package.json`.
   - Shared, framework-free logic goes in `packages/*` (see `packages/tool-registry` for the pattern).
   - Feature flags fail closed in production (`apps/api/src/feature-flags/feature-flags.service.ts`).
3. **Update the ledger.** Every task start, status change and completion is recorded in `docs/PROJECT_EXECUTION_MEMORY.md`, using its status values (`PLANNED → IN_PROGRESS → IMPLEMENTED → VERIFIED`). Only mark a task `VERIFIED` with test evidence.
4. **Do not break behaviour during migration.** Until Phase 2 switches to `enforce` mode, the existing checks stay in place and the new permission system only runs in shadow mode.
5. **Security defaults:** deny by default, return 404 (not 403) for resources that belong to another tenant, never log secrets, never put the permission list inside the JWT.
6. **Do not invent scope.** If something in this plan is unclear or conflicts with the code, stop and record the question in the ledger instead of guessing. Section 21 lists open questions with the default this plan uses.
7. Keep `corepack pnpm lint`, `typecheck`, `build`, `test` and the existing live suites green at the end of every phase.

---

## 1. Goal and scope

### 1.1 Goal

Turn AppToolkitLab into a **multi-tenant platform** with three levels of access, where **every function is a permission**:

| Level | Who | What they can do |
|---|---|---|
| **Super admin** | Platform owner (Gonexel) | Everything: all tenants, all apps, all users, all logs. Can grant anything. |
| **Admin** | A tenant administrator (owner/admin of a customer organization), and optionally platform staff | Only the permissions the super admin made available to them. Can grant only what they hold. |
| **User** | Members of a tenant | Only the permissions an admin or the super admin granted to them. |

New **sub-applications** (like Blog Studio and Invoice Studio today) are added as plug-in modules. Each one declares its permissions, and the same rules apply to it automatically.

### 1.2 The one core rule

> **Nobody can grant a permission they do not hold, and nobody inside a tenant can hold a permission outside that tenant's ceiling.**
>
> The super admin decides each tenant's ceiling (which apps and permissions it has). Removing something at a higher level removes it for everyone below.

### 1.3 In scope

- Permission catalog, app registry and app manifests
- Tenant ceiling (apps per tenant, plan-linked and manual)
- Custom roles per tenant, system role templates, per-user overrides
- Delegation rules ("can't grant more than you have") and cascade revocation
- Global deny-by-default permission guard on all 209 API routes
- Tenant lifecycle: invites, member management, tenant switching, suspension
- Super admin console APIs, platform staff roles, impersonation ("act as user")
- Audit logging for every access change and every mutating request; log viewers
- PostgreSQL row-level security as a second isolation layer
- Frontend permission context, menus from manifests, tenant admin and super admin screens
- Migration of every existing ad-hoc role check

### 1.4 Out of scope (for this plan)

- Separate databases or schemas per tenant (we use one shared database with `organization_id`)
- Custom domains or white-labelling per tenant
- SSO/SAML/SCIM (keep the design compatible; do not build)
- Building a log storage system for operational logs (pino stdout); only link to an external log tool
- Building new sub-applications (Phase 8 only proves the framework with one small app)

---

## 2. Decisions and assumptions

The product owner has not answered every question yet. This plan uses the defaults below. Each one is isolated so it can be changed later without redesign.

| # | Decision | Default used in this plan |
|---|---|---|
| D1 | What "tenant" means | The existing `organizations` table **is** the tenant. Do not rename the table. |
| D2 | Who "admin" is | Both: **tenant admins** (roles inside a tenant) and **platform staff** (platform-scope roles). Same role mechanism, two scopes. |
| D3 | Super admin | A boolean `users.is_super_admin`. It can only be set by a CLI script or the seed, **never through the API**. |
| D4 | Users in several tenants | Allowed (already supported by `organization_members`). One **active tenant** per access token. |
| D5 | How tenants get apps | Both: automatically from an active SaaS plan subscription **and** manually by the super admin. Manual settings win over plan settings. |
| D6 | Default apps for existing and new tenants | All current apps are enabled for existing tenants (no behaviour change). New tenants get the apps marked `defaultEnabled` in their manifests. |
| D7 | Cascade when an admin loses a permission | **Yes.** Grants that admin made that now exceed their permissions are revoked automatically (section 8.4). Exception: when an admin is *removed* from the tenant, grants they made stay (the tenant still owns them). |
| D8 | Ceiling changes | Removing an app or permission from a tenant takes effect immediately for everyone (checked on every request). Role data is kept, so re-enabling the app restores the previous access. |
| D9 | Platform admin bypasses plan limits | Kept, but as a permission: `platform.limits.bypass` (super admin has it implicitly). Replaces the `platformRole === ADMIN` checks. |
| D10 | Tenant isolation | Application-level `organization_id` filtering (already present) **plus** PostgreSQL row-level security added in Phase 6. |

---

## 3. Current state (what exists today)

The agent must read these files before starting. Line numbers are from commit `b915b54`.

### 3.1 Roles and access checks

| Item | Location | Problem |
|---|---|---|
| `enum PlatformRole { CUSTOMER SUPPORT ADMIN }` on `users.platform_role` | `apps/api/prisma/schema.prisma` | Fixed list; no custom roles or permissions |
| `enum OrgRole { OWNER ADMIN MEMBER VIEWER }` on `organization_members.role` | same | Fixed list |
| `PlatformRolesGuard` + `@PlatformRoles()` | `apps/api/src/common/guards/platform-roles.guard.ts`, `common/decorators/platform-roles.decorator.ts` | Used by only 2 routes (`catalog/products.controller.ts:28`, `blog-studio/blog-studio.controller.ts:651`) |
| Hard-coded admin bypass `platformRole === PlatformRole.ADMIN` | `conversions/conversions.service.ts:233, 396`, `tools/tools.service.ts:105, 116`, `blog-studio/blog-usage.service.ts:63, 270`, `blog-studio/blog-permissions.service.ts:26` | Scattered; not auditable |
| `BlogStudioPermission` table (`blog_studio_permissions`) | schema | **Never read.** `BlogStudioPermissionGuard` guesses the action from URL text and allows any member everything except settings writes |
| Invoicing role helpers `assertCanWrite` / `assertCanManage` | `apps/api/src/invoicing/invoicing.common.ts:70-98` | OWNER/ADMIN manage and void; MEMBER creates, issues and manages stock; VIEWER reads |
| AI memory membership checks | `apps/api/src/ai-memory/memory-access.service.ts` | Membership only |
| Feature flags | `apps/api/src/feature-flags/feature-flags.service.ts` | Environment variables: global for the whole deployment, not per tenant |
| SaaS plan entitlements | `apps/api/src/saas-plans/saas-entitlements.service.ts` | Limits and features per organization and product (`saas_plans.limits_json`, `features_json`). Keep it; it handles **quotas**, not permissions |
| Organizations module | `apps/api/src/organizations/organizations.module.ts` | **Empty.** No invites, no member management |
| Audit log | `audit_logs` table; 16 write call sites | Not written for most actions; has foreign keys that would block or lose rows on deletion |

### 3.2 Authentication

- JWT payload (`apps/api/src/auth/auth.service.ts:96`): `{ sub, email, platformRole, orgId? }`.
- `validateUser` (`auth.service.ts:496`) loads the user on every request and returns `{ userId, email, platformRole, orgId }`.
- Registration creates an organization and an `OWNER` membership (`auth.service.ts:~145`).
- Login/refresh picks the **oldest membership** as the active organization (`auth.service.ts:~191`). There is no tenant switch endpoint.
- Access token: short-lived bearer token (stored in `sessionStorage` by `apps/web/src/lib/api.ts`). Refresh token: rotating HttpOnly cookie with family revocation (`refresh_sessions`).

### 3.3 Guards today (`apps/api/src/app.module.ts`)

Global guard order: `ThrottlerGuard → FeatureFlagsGuard → CsrfOriginGuard → PlatformRolesGuard`. Authentication is per controller with `@UseGuards(JwtAuthGuard)`. `tools.controller.ts` uses `OptionalJwtAuthGuard` for anonymous tools.

### 3.4 Routes

22 controller files, **209 routes**. The largest are `blog-studio.controller.ts` (58), `invoicing.controller.ts` (53, three controllers in one file), `inventory.controller.ts` (12) and `tools.controller.ts` (8).

### 3.5 Background work that runs without a request

- BullMQ processors: `blog-studio/blog-studio.processor.ts`, `ai-memory/memory.processor.ts`, and the separate `apps/worker`
- Interval loops: `conversions/conversion-outbox.service.ts`, `blog-studio/blog-outbox.service.ts`, `files/temp-file-cleanup.service.ts`, `invoicing/automation.service.ts`
- Scheduled user actions: recurring invoices (`inv_recurring_profiles`) and blog schedules (`blog_schedules`) act on behalf of the user who created them

---

## 4. Target architecture

### 4.1 Glossary

| Term | Meaning |
|---|---|
| **Tenant** | A row in `organizations`. All tenant data carries `organization_id`. |
| **App** (sub-application) | A product module such as `invoice` or `blog`. Declared by an **app manifest** in code. |
| **Permission** | A string key `app.resource.action`, for example `invoice.documents.issue`. Declared in the app's manifest. |
| **Scope** | `PLATFORM` (cross-tenant actions, held by super admin/staff) or `TENANT` (actions inside one tenant). |
| **Catalog** | All permissions of all apps, synced from manifests into the `permissions` table at startup. |
| **Tenant ceiling** | The set of tenant-scope permissions a tenant may use at all: permissions of its enabled apps, filtered by plan features, plus/minus super admin overrides. |
| **Role** | A named set of permissions. Platform roles (no tenant) or tenant roles. System templates (`owner`, `admin`, `member`, `viewer`) are shared and read-only. |
| **Grant** | A role assignment (`member_roles`) or a per-user override (`member_permission_overrides`). Records who granted it. |
| **Effective permissions** | What a user can actually do in a tenant right now: `(roles ∪ allow overrides) ∩ ceiling − deny overrides`. |
| **Access context** | The resolved user + tenant + effective permissions for one request, stored in request-scoped context. |

### 4.2 Four gates on every request

A tenant action is allowed only if **all four** gates pass:

```
1. Deployment gate   env feature flag for the app is on            (existing FeatureFlagsService — global kill switch)
2. Tenant gate       tenant is ACTIVE and the app is enabled for it (tenant_apps → ceiling)
3. Permission gate   user's effective permissions contain the key  (roles + overrides ∩ ceiling)
4. Quota gate        plan limits / metered usage allow it           (existing SaasEntitlementsService — unchanged)
```

Gates 1–3 are answered by the new `AccessService`. Gate 4 stays in the services that already enforce quotas. The super admin skips gates 2–4 but not gate 1.

### 4.3 Request lifecycle

```
HTTP request
  │
  ├─ RequestContextMiddleware      creates AsyncLocalStorage context (requestId, ip, userAgent)
  ├─ ThrottlerGuard                (existing)
  ├─ AuthenticationGuard           NEW global: verifies JWT unless route is @Public(); optional auth for @Public({ optionalAuth: true })
  ├─ TenantContextGuard            NEW: resolves AccessContext (user, tenant, membership, effective permissions) into the context
  ├─ FeatureFlagsGuard             (existing, unchanged)
  ├─ CsrfOriginGuard               (existing, unchanged)
  ├─ PermissionGuard               NEW: reads @RequirePermission metadata; deny by default; records DENIED audit events
  ├─ AuditInterceptor              NEW: records ACTIVITY events for mutating requests after the handler finishes
  └─ Controller → Service          services filter by organizationId (existing) and call access.assert() for resource-level checks
```

`PlatformRolesGuard` is removed in Phase 7.

### 4.4 New code layout

```
packages/
  app-registry/                    NEW framework-free package (used by API and web)
    src/
      types.ts                     AppManifest, PermissionDefinition, NavItem types
      apps/
        platform.ts                platform-scope permissions (super admin console)
        core.ts                    tenant administration (members, roles, billing, audit)
        tools.ts                   document tools (+ generated per-tool permissions)
        blog.ts                    Blog Studio
        invoice.ts                 Invoice Studio
        inventory.ts               Inventory
        assistant.ts               AI assistant + memory
        store.ts                   Software store, orders, licenses
      index.ts                     APP_MANIFESTS, PERMISSION_KEYS, getPermission(), PermissionKey type
    test/app-registry.test.cjs     unique keys, naming rules, every app has ≥1 permission
apps/api/src/
  access/                          NEW module: AccessModule (global)
    access.module.ts
    request-context.ts             AsyncLocalStorage store + middleware
    access-context.ts              AccessContext type
    access.service.ts              resolve(), can(), assert(), forSystem(), isSuperAdmin()
    access-cache.service.ts        Redis cache with in-process LRU fallback (REDIS_ENABLED=false)
    ceiling.service.ts             computes tenant ceiling
    grant.service.ts               delegation checks, role/override writes, cascade
    catalog-sync.service.ts        syncs manifests → access_apps, permissions, system role templates
    tenant-apps.service.ts         enable/disable apps; plan → app sync
    decorators.ts                  @Public, @AuthenticatedOnly, @RequirePermission, @RequireAnyPermission, @PermissionFrom, @Audit
    guards/authentication.guard.ts
    guards/tenant-context.guard.ts
    guards/permission.guard.ts
    errors.ts                      typed error codes (section 14.4)
  audit/                           NEW module
    audit.service.ts               record() transactional + buffered writer
    audit.interceptor.ts
    audit-retention.service.ts
    redact.ts
  tenancy/                         NEW (fills the empty organizations module; keep OrganizationsModule name or replace it)
    tenant-admin.controller.ts     /api/v1/tenant/*
    members.service.ts
    roles.service.ts
    invites.service.ts
    tenant-provisioning.service.ts used by registration and super admin tenant creation
  platform/                        NEW
    platform-tenants.controller.ts /api/v1/platform/tenants*
    platform-users.controller.ts
    platform-staff.controller.ts
    platform-audit.controller.ts
    platform-system.controller.ts  system logs: conversion events, webhook events, outbox, queues, blog logs
    impersonation.service.ts
  me/
    me.controller.ts               /api/v1/me/access, /me/tenants, /me/activity
scripts/
  grant-super-admin.mjs            CLI: set or remove is_super_admin (audited)
```

---

## 5. Permission catalog and app manifests

### 5.1 Permission key rules

- Format: `<app>.<resource>.<action>`, lower case, `snake_case` parts, matching `^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$`.
  Generated `tools.run.<tool_slug>` keys may contain `-` in the slug. The catalog explicitly retains the two-part keys `tenant.delete`, `blog.generate`, `blog.publish` and `platform.impersonate`.
- `read` = list and view. `manage` = create + update + delete when no finer split is needed. Split out any action that is risky on its own (`void`, `issue`, `publish`, `delete`, `export`).
- **Keys are permanent.** Never rename or delete a key; mark it `deprecated` and add a new one. Role data references keys.
- Every key has a human-readable `description`. It is shown in the role editor.

### 5.2 Manifest types (`packages/app-registry/src/types.ts`)

```ts
export type PermissionScope = 'PLATFORM' | 'TENANT';
export type TemplateRole = 'member' | 'viewer';          // owner/admin get permissions through role bundles

export interface PermissionDefinition {
  key: string;                       // 'invoice.documents.issue'
  description: string;               // 'Issue a draft invoice (assigns the final number)'
  scope?: PermissionScope;           // default 'TENANT'
  risk?: 'LOW' | 'HIGH';             // HIGH: warning in UI, before/after captured in audit
  grantable?: boolean;               // default true. false: tenant → owner only; platform → super admin only
  planFeature?: string;              // in ceiling only if the tenant's active plan lists this feature
  defaultFor?: TemplateRole[];       // added to the system 'member' / 'viewer' templates
  blockedDuringImpersonation?: boolean;
  deprecated?: boolean;
}

export interface NavItem {
  label: string;
  href: string;                      // web route
  icon?: string;                     // lucide-react icon name
  permission: string;                // shown only if the user holds it
  area: 'app' | 'tenant-admin' | 'platform';
}

export interface AppManifest {
  key: string;                       // 'invoice' — permanent
  name: string;                      // 'Invoice Studio'
  description: string;
  status: 'ACTIVE' | 'BETA' | 'RETIRED';
  isCore?: boolean;                  // always enabled for every tenant; cannot be disabled
  defaultEnabled: boolean;           // enabled automatically for new tenants
  deploymentFlag?: string;           // FeatureFlags key that acts as a global kill switch, e.g. 'invoicing'
  saasProductSlug?: string;          // an ACTIVE subscription to this product enables the app (source PLAN)
  permissions: PermissionDefinition[];
  nav?: NavItem[];
}
```

`packages/app-registry/src/index.ts` exports:

- `APP_MANIFESTS: readonly AppManifest[]`
- `ALL_PERMISSIONS: ReadonlyMap<string, PermissionDefinition & { appKey: string }>`
- `getPermission(key)` (throws on an unknown key)
- `type PermissionKey`: a string-literal union built from the manifests (`as const satisfies AppManifest`), with `` `tools.run.${string}` `` for the generated family, so a typo in `@RequirePermission('…')` fails to compile
- `MANIFEST_HASH`: SHA-256 of the canonical JSON of all manifests. Used in cache keys and to skip catalog sync when nothing changed.

The package must not import NestJS, Prisma or React.

### 5.3 Initial catalog

Notation for **Default**: `M` = in the `member` template, `V` = in the `viewer` template. The `admin` template gets every grantable permission in the ceiling and the `owner` template gets everything in the ceiling (section 6.3), so they are not listed.

> **Behaviour must not change.** The defaults below reproduce today's checks (invoicing: OWNER/ADMIN manage and void, MEMBER creates/issues/manages stock, VIEWER reads; Blog Studio: members can do everything except write settings, providers, destinations and prompts). Before Phase 2, compare each route's current check with this table. **If the current code and this table disagree, the current code wins**; correct the table and note it in the ledger.

#### App `platform` — scope PLATFORM, `isCore: true`

| Key | Grantable | Description / replaces |
|---|---|---|
| `platform.tenants.read` | yes | List and view all tenants |
| `platform.tenants.create` | yes | Create a tenant and invite its owner |
| `platform.tenants.update` | yes | Rename and edit tenant settings |
| `platform.tenants.suspend` | yes | Suspend or reactivate a tenant (HIGH) |
| `platform.tenants.delete` | **no** | Schedule tenant deletion (HIGH) |
| `platform.tenant_apps.read` | yes | View a tenant's apps and ceiling |
| `platform.tenant_apps.manage` | yes | Enable/disable apps and tenant permission overrides (HIGH) |
| `platform.tenant_members.read` | yes | View any tenant's members and their access |
| `platform.tenant_members.manage` | yes | Assign roles inside any tenant (HIGH) |
| `platform.users.read` | yes | Search and view all users |
| `platform.users.manage` | yes | Suspend/reactivate users, force sign-out (HIGH) |
| `platform.staff.read` | yes | View platform roles and staff |
| `platform.staff.manage` | yes | Create platform roles and assign them to staff (HIGH) |
| `platform.role_templates.manage` | **no** | Edit the system `member`/`viewer` templates |
| `platform.catalog.read` | yes | View apps and the permission catalog |
| `platform.audit.read` | yes | Read all audit logs across tenants |
| `platform.audit.export` | yes | Export audit logs (HIGH) |
| `platform.system_logs.read` | yes | Conversion events, webhook events, outbox, queues, Blog Studio logs |
| `platform.impersonate` | **no** | Act as a user (section 11.3) |
| `platform.limits.bypass` | yes | Skip plan limits and quotas. Replaces `platformRole === ADMIN` in `conversions.service.ts`, `tools.service.ts`, `blog-usage.service.ts` |
| `platform.store.manage` | yes | Products, prices, releases. Replaces `@PlatformRoles(ADMIN)` in `catalog/products.controller.ts` |
| `platform.billing.read` | yes | View all subscriptions and orders |
| `platform.billing.manage` | yes | Refunds, manual plan changes (HIGH) |
| `platform.feature_flags.read` | yes | View deployment flags |
| `platform.blog.overview` | yes | Replaces `@PlatformRoles(ADMIN)` on `GET blog-studio/admin/overview` |

#### App `core` — tenant administration, `isCore: true`

| Key | Default | Grantable | Description |
|---|---|---|---|
| `tenant.settings.read` | M V | yes | View tenant name and settings |
| `tenant.settings.update` | | yes | Edit tenant name and settings |
| `tenant.apps.read` | M V | yes | See which apps the tenant has |
| `tenant.members.read` | M | yes | See the member list |
| `tenant.members.invite` | | yes | Invite people |
| `tenant.members.assign_roles` | | yes | Change members' roles and overrides (HIGH) |
| `tenant.members.suspend` | | yes | Suspend or reactivate members |
| `tenant.members.remove` | | yes | Remove members (HIGH, blocked during impersonation) |
| `tenant.roles.read` | | yes | View roles and the permission matrix |
| `tenant.roles.manage` | | yes | Create, edit and delete custom roles (HIGH) |
| `tenant.audit.read` | | yes | Read this tenant's audit log |
| `tenant.audit.export` | | yes | Export this tenant's audit log |
| `tenant.billing.read` | M V | yes | View plan, invoices and usage |
| `tenant.billing.manage` | | yes | Change plan, cancel, update payment (HIGH, blocked during impersonation) |
| `tenant.api_keys.manage` | | yes | Create and revoke API keys (HIGH, blocked during impersonation; behind `FEATURE_API_KEYS`) |
| `tenant.ownership.transfer` | | **no** | Transfer ownership (owner only, blocked during impersonation) |
| `tenant.delete` | | **no** | Request tenant deletion (owner only, blocked during impersonation) |

#### App `tools` — `defaultEnabled: true`, `deploymentFlag: 'publicTools'`

| Key | Default | Routes |
|---|---|---|
| `tools.files.upload` | M V | `files.controller.ts` upload, paste |
| `tools.files.read` | M V | file list, get, download URL |
| `tools.files.delete` | M V | delete file |
| `tools.conversions.create` | M V | `conversions.controller.ts` create |
| `tools.conversions.read` | M V | status, list, download, events stream |
| `tools.conversions.cancel` | M V | cancel |
| `tools.run.<slug>` (generated, 50) | M V | `POST /tools/:slug/execute` resolves the key from the slug |

Generate the `tools.run.*` permissions from `TOOL_REGISTRY` in `packages/tool-registry` (one per tool, description = tool title). The registry currently defines 26 browser-only tools. These tools never call the server, so their permission is enforced **only in the UI**; document this in the manifest. Anonymous use of tools keeps today's rules (`tool.anonymousEnabled`, anonymous quota); the permission system applies only to signed-in requests.

#### App `blog` — `defaultEnabled: true`, `deploymentFlag: 'blogStudio'`, `saasProductSlug: 'blog-studio-addon'` (see `BLOG_STUDIO_PRODUCT_SLUG` in `blog-usage.service.ts`)

| Key | Default | Routes in `blog-studio.controller.ts` |
|---|---|---|
| `blog.generate` | M V | `POST generations`, `POST generations/:id/cancel`, `POST blogs/:id/regenerate` |
| `blog.posts.read` | M V | `GET generations/:id`, `GET blogs`, `GET blogs/:id`, `GET exports/:id`, `GET publishing`, `GET images` |
| `blog.posts.edit` | M V | `PATCH blogs/:id` |
| `blog.posts.delete` | M V | `DELETE blogs/:id` |
| `blog.posts.export` | M V | `POST blogs/:id/exports` |
| `blog.images.generate` | M V | `POST blogs/:id/images` (also behind deployment flag `blogStudioImages`) |
| `blog.images.manage` | M V | `POST blogs/:blogId/images/:imageId/featured`, `DELETE blogs/:blogId/images/:imageId` |
| `blog.publish` | M V | `POST blogs/:id/publish` |
| `blog.remote_posts.read` | M V | `GET remote-posts`, `GET remote-posts/:id` |
| `blog.remote_posts.manage` | M V | `PATCH/DELETE remote-posts/:id` |
| `blog.schedules.read` | M V | `GET schedules` |
| `blog.schedules.manage` | M V | `POST schedules`, `POST schedules/import`, `POST schedules/:id/cancel`, `PATCH/DELETE schedules/:id` |
| `blog.destinations.read` | M V | `GET destinations`, `GET destinations/:id/categories` |
| `blog.destinations.manage` | | `POST/PATCH/DELETE destinations…`, `POST destinations/:id/test`, `POST destinations/:id/categories`, `POST destinations/:id/sync`, category mappings (HIGH) |
| `blog.providers.read` | M V | `GET providers` (masked) |
| `blog.providers.manage` | | `POST/PATCH/DELETE providers…`, `POST providers/:id/test` (HIGH) |
| `blog.prompts.read` | M V | `GET prompts` |
| `blog.prompts.manage` | | `POST prompts` |
| `blog.products.read` | M V | `GET product-collections`, `GET product-collections/:id/products` |
| `blog.products.manage` | M V | create/delete collections and products, `POST product-collections/:id/scrape` |
| `blog.settings.read` | M V | `GET settings` |
| `blog.settings.manage` | | `PATCH settings` |
| `blog.usage.read` | M V | `GET usage` |
| `blog.analytics.read` | M V | `GET analytics` |
| `blog.logs.read` | M V | `GET logs` |
| `blog.notifications.read` | M V | `GET notifications`, `POST notifications/:id/read` |
| `blog.billing.checkout` | M V | `POST blog-studio/subscription/checkout` (HIGH, blocked during impersonation) |

#### App `invoice` — `defaultEnabled: true`, `deploymentFlag: 'invoicing'`, `saasProductSlug: 'invoice-studio'`

| Key | Default | Routes (`invoicing.controller.ts`) |
|---|---|---|
| `invoice.businesses.read` | M V | `GET businesses`, `GET businesses/:id`, `GET meta` |
| `invoice.businesses.manage` | | `POST/PATCH/DELETE businesses…`, logo, signature |
| `invoice.contacts.read` | M V | `GET contacts`, `GET contacts/:id` |
| `invoice.contacts.manage` | M | `POST/PATCH/DELETE contacts…` |
| `invoice.contacts.import_export` | M | `POST contacts/import` |
| `invoice.contacts.export` | M V | `GET contacts/export` |
| `invoice.items.read` | M V | `GET items`, `GET items/lookup`, `GET items/:id` |
| `invoice.items.manage` | M | `POST/PATCH/DELETE items…` |
| `invoice.items.import_export` | M | `POST items/import` |
| `invoice.items.export` | M V | `GET items/export` |
| `invoice.documents.read` | M V | `GET documents`, `summary`, `:id`, `:id/html`, `:id/pdf`, `:id/original`, `:id/share-links` |
| `invoice.documents.create` | M | `POST documents`, `POST preview`, `PUT :id`, `DELETE :id` (drafts), `POST :id/convert` |
| `invoice.documents.issue` | M | `POST :id/issue` |
| `invoice.documents.void` | | `POST :id/void` (HIGH) |
| `invoice.purchases.manage` | M | Issue a purchase document after the existing purchasing entitlement check. `planFeature: 'purchasing'`. |
| `invoice.purchases.prepare` | M | Create, preview, edit or delete purchase drafts. The existing free plan can prepare a draft. |
| `invoice.payments.record` | M | `POST :id/payments` |
| `invoice.payments.delete` | | `DELETE :id/payments/:paymentId` (HIGH, owner/admin only) |
| `invoice.documents.share` | M | `POST/DELETE :id/share-links…` |
| `invoice.documents.email` | M | `POST :id/email` |
| `invoice.recurring.read` | M V | `GET recurring` |
| `invoice.recurring.manage` | M | `POST/PATCH/DELETE recurring…`, `POST recurring/:id/run`. Creating a profile retains the existing recurring plan check and HTTP 402. Existing profiles can be managed after a downgrade. |
| `invoice.reports.read` | M V | `GET reports/gstr1`, `reports/vat`, `reports/receivables` |
| `invoice.usage.read` | M V | `GET usage` |

`public/invoices/:token` routes are `@Public()` (share-link token authorization stays as it is), but must return 404 when the tenant is suspended or the `invoice` app is disabled for it.

#### App `inventory` — `defaultEnabled: true`, `deploymentFlag: 'inventory'`, `saasProductSlug: 'invoice-studio'`

> `defaultEnabled: true` on every current app keeps today's behaviour for new sign-ups (decision D6). The super admin can switch any app off per tenant, or change the default later.

| Key | Default | Routes (`inventory.controller.ts`) |
|---|---|---|
| `inventory.warehouses.read` | M V | `GET warehouses` |
| `inventory.warehouses.manage` | | `POST/PATCH/DELETE warehouses…` |
| `inventory.stock.read` | M V | `GET levels`, `GET movements` |
| `inventory.stock.adjust` | M | `POST adjustments` |
| `inventory.stock.transfer` | M | `POST transfers` |
| `inventory.stock.reconcile` | | `GET reconcile` |
| `inventory.receipts.read` | M V | `GET receipts` |
| `inventory.receipts.manage` | M | `POST receipts`. The existing purchasing entitlement check returns HTTP 402. |
| `inventory.receipts.cancel` | | `POST receipts/:id/cancel` (HIGH, owner/admin only) |

#### App `assistant` — `defaultEnabled: true`, `deploymentFlag`: none (uses `MEMORY_ENABLED`)

| Key | Default | Routes |
|---|---|---|
| `assistant.projects.read` | M V | `ai-projects.controller.ts` GETs |
| `assistant.projects.manage` | M | create/update/archive projects |
| `assistant.chat.use` | M V | `conversations.controller.ts` (create, send message) |
| `assistant.memories.read` | M V | `memories.controller.ts` GETs |
| `assistant.memories.manage` | M | create/edit/pin/delete memories |
| `assistant.memories.manage_others` | | Resource check for memories authored by another user. Preserves the owner/admin gate. |

Keep `MemoryAccessService` checks that a conversation belongs to the requesting user (resource ownership); remove only its role logic.

#### App `store` — `defaultEnabled: true`

| Key | Default | Routes |
|---|---|---|
| `store.cart.use` | M V | `cart.controller.ts` |
| `store.orders.read` | M V | `orders.controller.ts` GETs; checkout POSTs also require `store.cart.use` |
| `store.licenses.read` | M V | `licenses.controller.ts` GETs |
| `store.licenses.manage_devices` | M V | deactivate devices |
| `store.downloads.use` | M V | `downloads.controller.ts` |

`POST licenses/activate` and `POST licenses/validate` (desktop app, license-key authenticated) stay `@Public()`.

#### Routes that need no permission

| Decorator | Routes |
|---|---|
| `@Public()` | `health/*`, `capabilities`, `feature-flags`, `webhooks/*`, `auth/register`, `auth/login`, `auth/refresh`, password reset, email verification, public plan listing in `saas-plans.controller.ts`, `public/invoices/:token*`, `licenses/activate`, `licenses/validate` |
| `@Public({ optionalAuth: true })` | `tools.controller.ts` (anonymous allowed; signed-in tool executions also need `tools.run.<slug>`. Job reads and cancellation use the corresponding conversion permission) |
| `@AuthenticatedOnly()` | `auth/logout` (also accepts a valid refresh cookie), `users/profile` GET/PATCH, `/me/*`, `auth/switch-tenant`, `POST /invites/:token/accept` |

### 5.4 Catalog sync (`catalog-sync.service.ts`)

Runs in `onModuleInit` of the API only (not the worker), inside `pg_advisory_lock(hashtext('access-catalog-sync'))` so several API instances do not race.

1. If `MANIFEST_HASH` equals the stored hash in `access_apps` for every app, stop.
2. Upsert `access_apps` and `permissions` from `APP_MANIFESTS`.
3. Keys that exist in the database but no longer in any manifest: set `deprecated_at = now()`. **Never delete.**
4. Rebuild the permissions of the system templates `member` and `viewer` from `defaultFor` (only for templates, never for custom roles).
5. Increment every tenant's `access_version` (one `UPDATE organizations SET access_version = access_version + 1`) so caches refresh.
6. Write one `ACCESS_CATALOG_SYNCED` audit event with the added/deprecated keys.

At boot, after routes are registered, the `PermissionGuard` startup check (section 9.6) fails startup if any decorator references a key that is not in the catalog.

---

## 6. Data model

### 6.1 New enums

```prisma
enum PermissionScope   { PLATFORM TENANT }
enum PermissionRisk    { LOW HIGH }
enum AccessAppStatus   { ACTIVE BETA RETIRED }
enum TenantStatus      { ACTIVE SUSPENDED PENDING_DELETION }
enum TenantAppStatus   { ENABLED DISABLED }
enum TenantAppSource   { DEFAULT PLAN MANUAL }
enum GrantEffect       { ALLOW DENY }
enum RoleBundle        { NONE ALL_IN_CEILING ALL_GRANTABLE_IN_CEILING }
enum MemberStatus      { INVITED ACTIVE SUSPENDED }
enum AuditCategory     { SECURITY ACCESS ACTIVITY DENIED SYSTEM }
enum AuditActorType    { ANONYMOUS USER PLATFORM_STAFF SUPER_ADMIN SYSTEM API_KEY }
enum AuditOutcome      { ALLOWED DENIED FAILED }
```

### 6.2 New models

```prisma
model AccessApp {
  key            String          @id @db.VarChar(40)
  name           String
  description    String?
  status         AccessAppStatus @default(ACTIVE)
  isCore         Boolean         @default(false) @map("is_core")
  defaultEnabled Boolean         @default(false) @map("default_enabled")
  manifestHash   String          @map("manifest_hash") @db.VarChar(64)
  createdAt      DateTime        @default(now()) @map("created_at")
  updatedAt      DateTime        @updatedAt @map("updated_at")

  permissions Permission[]
  tenantApps  TenantApp[]

  @@map("access_apps")
}

model Permission {
  key                        String          @id @db.VarChar(120)
  appKey                     String          @map("app_key") @db.VarChar(40)
  scope                      PermissionScope
  description                String
  risk                       PermissionRisk  @default(LOW)
  grantable                  Boolean         @default(true)
  planFeature                String?         @map("plan_feature") @db.VarChar(60)
  blockedDuringImpersonation Boolean         @default(false) @map("blocked_during_impersonation")
  deprecatedAt               DateTime?       @map("deprecated_at")
  createdAt                  DateTime        @default(now()) @map("created_at")
  updatedAt                  DateTime        @updatedAt @map("updated_at")

  app                 AccessApp                  @relation(fields: [appKey], references: [key], onDelete: Restrict)
  rolePermissions     RolePermission[]
  memberOverrides     MemberPermissionOverride[]
  tenantOverrides     TenantPermissionOverride[]

  @@index([appKey])
  @@map("permissions")
}

model TenantApp {
  id                 String          @id @default(uuid())
  organizationId     String          @map("organization_id")
  appKey             String          @map("app_key") @db.VarChar(40)
  status             TenantAppStatus @default(ENABLED)
  source             TenantAppSource
  saasSubscriptionId String?         @map("saas_subscription_id")
  expiresAt          DateTime?       @map("expires_at")
  changedByUserId    String?         @map("changed_by_user_id")
  reason             String?
  createdAt          DateTime        @default(now()) @map("created_at")
  updatedAt          DateTime        @updatedAt @map("updated_at")

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  app          AccessApp    @relation(fields: [appKey], references: [key], onDelete: Restrict)

  @@unique([organizationId, appKey])
  @@index([appKey, status])
  @@map("tenant_apps")
}

/// Super admin adjustments to one tenant's ceiling (ALLOW adds a permission, DENY removes one).
model TenantPermissionOverride {
  id              String      @id @default(uuid())
  organizationId  String      @map("organization_id")
  permissionKey   String      @map("permission_key") @db.VarChar(120)
  effect          GrantEffect
  reason          String
  createdByUserId String      @map("created_by_user_id")
  createdAt       DateTime    @default(now()) @map("created_at")

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  permission   Permission   @relation(fields: [permissionKey], references: [key], onDelete: Restrict)

  @@unique([organizationId, permissionKey])
  @@map("tenant_permission_overrides")
}

model Role {
  id              String          @id @default(uuid())
  organizationId  String?         @map("organization_id") // NULL = platform role or system template
  scope           PermissionScope
  key             String          @db.VarChar(60)
  name            String          @db.VarChar(80)
  description     String?
  isSystem        Boolean         @default(false) @map("is_system")
  bundle          RoleBundle      @default(NONE)
  createdByUserId String?         @map("created_by_user_id")
  createdAt       DateTime        @default(now()) @map("created_at")
  updatedAt       DateTime        @updatedAt @map("updated_at")
  deletedAt       DateTime?       @map("deleted_at")

  organization        Organization?            @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  permissions         RolePermission[]
  memberRoles         MemberRole[]
  platformAssignments PlatformRoleAssignment[]

  @@unique([organizationId, key])
  @@index([organizationId, deletedAt])
  @@map("roles")
}
// Raw SQL in the migration (NULLs are distinct in a normal unique index):
// CREATE UNIQUE INDEX roles_global_key_unique ON roles (scope, key) WHERE organization_id IS NULL;

model RolePermission {
  roleId        String @map("role_id")
  permissionKey String @map("permission_key") @db.VarChar(120)

  role       Role       @relation(fields: [roleId], references: [id], onDelete: Cascade)
  permission Permission @relation(fields: [permissionKey], references: [key], onDelete: Restrict)

  @@id([roleId, permissionKey])
  @@index([permissionKey])
  @@map("role_permissions")
}

model MemberRole {
  id              String    @id @default(uuid())
  membershipId    String    @map("membership_id")
  roleId          String    @map("role_id")
  grantedByUserId String?   @map("granted_by_user_id") // NULL = system/backfill/super admin via CLI
  expiresAt       DateTime? @map("expires_at")
  createdAt       DateTime  @default(now()) @map("created_at")

  membership OrganizationMember @relation(fields: [membershipId], references: [id], onDelete: Cascade)
  role       Role               @relation(fields: [roleId], references: [id], onDelete: Cascade)

  @@unique([membershipId, roleId])
  @@index([roleId])
  @@index([grantedByUserId])
  @@map("member_roles")
}

model MemberPermissionOverride {
  id              String      @id @default(uuid())
  membershipId    String      @map("membership_id")
  permissionKey   String      @map("permission_key") @db.VarChar(120)
  effect          GrantEffect
  grantedByUserId String?     @map("granted_by_user_id")
  reason          String?
  expiresAt       DateTime?   @map("expires_at")
  createdAt       DateTime    @default(now()) @map("created_at")

  membership OrganizationMember @relation(fields: [membershipId], references: [id], onDelete: Cascade)
  permission Permission         @relation(fields: [permissionKey], references: [key], onDelete: Restrict)

  @@unique([membershipId, permissionKey])
  @@index([grantedByUserId])
  @@map("member_permission_overrides")
}

model PlatformRoleAssignment {
  id              String    @id @default(uuid())
  userId          String    @map("user_id")
  roleId          String    @map("role_id")
  grantedByUserId String?   @map("granted_by_user_id")
  expiresAt       DateTime? @map("expires_at")
  createdAt       DateTime  @default(now()) @map("created_at")

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)
  role Role @relation(fields: [roleId], references: [id], onDelete: Cascade)

  @@unique([userId, roleId])
  @@index([grantedByUserId])
  @@map("platform_role_assignments")
}

model OrganizationInvite {
  id               String    @id @default(uuid())
  organizationId   String    @map("organization_id")
  email            String    // store lower-cased
  roleIds          String[]  @map("role_ids")
  tokenHash        String    @unique @map("token_hash") // sha256 of the random token
  invitedByUserId  String    @map("invited_by_user_id")
  expiresAt        DateTime  @map("expires_at")
  acceptedAt       DateTime? @map("accepted_at")
  acceptedByUserId String?   @map("accepted_by_user_id")
  revokedAt        DateTime? @map("revoked_at")
  createdAt        DateTime  @default(now()) @map("created_at")

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@index([organizationId, email])
  @@map("organization_invites")
}

model ImpersonationSession {
  id               String    @id @default(uuid())
  actorUserId      String    @map("actor_user_id")   // the super admin
  targetUserId     String    @map("target_user_id")
  organizationId   String    @map("organization_id")
  reason           String
  startedAt        DateTime  @default(now()) @map("started_at")
  expiresAt        DateTime  @map("expires_at")
  endedAt          DateTime? @map("ended_at")
  ipAddress        String?   @map("ip_address")
  userAgent        String?   @map("user_agent")

  @@index([actorUserId, startedAt])
  @@index([targetUserId, startedAt])
  @@index([organizationId, startedAt])
  @@map("impersonation_sessions")
}
```

### 6.3 System role templates

Created by the migration (fixed `key`, `organization_id NULL`, `is_system = true`). Tenants cannot edit them. Only `member` and `viewer` have rows in `role_permissions`, rebuilt from manifests by the catalog sync.

| key | scope | bundle | Meaning |
|---|---|---|---|
| `owner` | TENANT | `ALL_IN_CEILING` | Everything in the tenant ceiling, including non-grantable keys. At least one per tenant. |
| `admin` | TENANT | `ALL_GRANTABLE_IN_CEILING` | Every grantable permission in the ceiling. |
| `member` | TENANT | `NONE` | Permissions with `defaultFor: ['member']` |
| `viewer` | TENANT | `NONE` | Permissions with `defaultFor: ['viewer']` |
| `support` | PLATFORM | `NONE` | `platform.tenants.read`, `platform.tenant_apps.read`, `platform.tenant_members.read`, `platform.users.read`, `platform.audit.read`, `platform.system_logs.read`, `platform.catalog.read` |

Bundles are evaluated at check time, so when the super admin enables a new app for a tenant, owners and admins get it immediately with no data change.

Tenants may also create **custom roles** (`organization_id = <tenant>`, `is_system = false`, `bundle = NONE`). The super admin may create **custom platform roles** (`scope = PLATFORM`, `organization_id NULL`).

### 6.4 Changes to existing models

```prisma
model User {
  // …existing fields…
  isSuperAdmin      Boolean   @default(false) @map("is_super_admin")
  accessVersion     Int       @default(1) @map("access_version")
  tokensValidAfter  DateTime? @map("tokens_valid_after") // access tokens issued before this are rejected (force sign-out)
  platformRoleAssignments PlatformRoleAssignment[]
  // platformRole stays until Phase 7 (read by nothing after Phase 2)
}

model Organization {
  // …existing fields…
  status          TenantStatus @default(ACTIVE)
  suspendedAt     DateTime?    @map("suspended_at")
  suspendedReason String?      @map("suspended_reason")
  accessVersion   Int          @default(1) @map("access_version")
  tenantApps          TenantApp[]
  tenantOverrides     TenantPermissionOverride[]
  roles               Role[]
  invites             OrganizationInvite[]
}

model OrganizationMember {
  // …existing fields…
  status          MemberStatus @default(ACTIVE)
  invitedByUserId String?      @map("invited_by_user_id")
  updatedAt       DateTime     @default(now()) @updatedAt @map("updated_at")
  memberRoles     MemberRole[]
  overrides       MemberPermissionOverride[]
  // role (OrgRole) stays until Phase 7 (read by nothing after Phase 2)
}

model RefreshSession {
  // …existing fields…
  activeOrganizationId String? @map("active_organization_id") // remembers the selected tenant across refreshes
}

model AuditLog {
  id                  String          @id @default(uuid())
  category            AuditCategory   @default(ACTIVITY)
  action              String          // 'invoice.documents.issue', 'access.role.assigned', 'auth.login.failed'
  outcome             AuditOutcome    @default(ALLOWED)
  organizationId      String?         @map("organization_id")   // no FK: logs outlive tenants
  userId              String?         @map("user_id")           // no FK: logs outlive users
  actorType           AuditActorType  @default(USER) @map("actor_type")
  impersonatorUserId  String?         @map("impersonator_user_id")
  permissionKey       String?         @map("permission_key") @db.VarChar(120)
  appKey              String?         @map("app_key") @db.VarChar(40)
  resourceType        String?         @map("resource_type")
  resourceId          String?         @map("resource_id")
  requestId           String?         @map("request_id")
  httpMethod          String?         @map("http_method") @db.VarChar(8)
  path                String?
  statusCode          Int?            @map("status_code")
  ipAddress           String?         @map("ip_address")
  userAgent           String?         @map("user_agent")
  beforeJson          Json?           @map("before_json")
  afterJson           Json?           @map("after_json")
  metadataJson        Json?           @map("metadata_json")
  createdAt           DateTime        @default(now()) @map("created_at")

  @@index([organizationId, createdAt(sort: Desc)])
  @@index([userId, createdAt(sort: Desc)])
  @@index([category, createdAt(sort: Desc)])
  @@index([outcome, createdAt(sort: Desc)])
  @@index([appKey, createdAt(sort: Desc)])
  @@map("audit_logs")
}
```

Removing the `AuditLog` relations means removing `auditLogs` from `User` and `Organization` and dropping the two foreign-key constraints in SQL. Update any code that used `include: { user: … }` on audit logs to join manually.

### 6.5 Migrations

Create these forward-only migrations (names are suggestions; use the real timestamp):

**M1 `…_access_control_core`** (Phase 1)

1. Create the enums and tables above; add the new columns.
2. `CREATE UNIQUE INDEX roles_global_key_unique ON roles (scope, key) WHERE organization_id IS NULL;`
3. Insert the five system templates (`gen_random_uuid()::text` for ids).
4. Backfill:

```sql
-- Super admins
UPDATE users SET is_super_admin = true WHERE platform_role = 'ADMIN';

-- Support staff → platform 'support' role
INSERT INTO platform_role_assignments (id, user_id, role_id, created_at)
SELECT gen_random_uuid()::text, u.id, r.id, now()
FROM users u
JOIN roles r ON r.organization_id IS NULL AND r.scope = 'PLATFORM' AND r.key = 'support'
WHERE u.platform_role = 'SUPPORT'
ON CONFLICT (user_id, role_id) DO NOTHING;

-- Existing org roles → system templates
INSERT INTO member_roles (id, membership_id, role_id, created_at)
SELECT gen_random_uuid()::text, m.id, r.id, now()
FROM organization_members m
JOIN roles r ON r.organization_id IS NULL AND r.scope = 'TENANT' AND r.key = lower(m.role::text)
ON CONFLICT (membership_id, role_id) DO NOTHING;
```

5. `access_apps` and `permissions` rows are created by the catalog sync at startup, **not** by the migration. `tenant_apps` backfill therefore runs in the seed/startup step below, after the first sync.

**Startup backfill (idempotent, in `catalog-sync.service.ts`, guarded by the same advisory lock)**: for every organization without `tenant_apps` rows, insert every non-core app as `ENABLED`, `source = DEFAULT` (decision D6: no behaviour change).

**M2 `…_audit_log_v2`** (Phase 3): alter `audit_logs` (new columns, drop FKs, new indexes, immutability trigger from section 12.5).

**M3 `…_row_level_security`** (Phase 6): section 13.

Add all three to `scripts/test-migrations.mjs` coverage (fresh and adopted databases).

---

## 7. Permission evaluation

### 7.1 Access context

```ts
// apps/api/src/access/access-context.ts
export interface AccessContext {
  userId: string;
  organizationId: string | null;
  isSuperAdmin: boolean;                 // false while impersonating
  impersonation?: { sessionId: string; actorUserId: string };
  tenantStatus?: TenantStatus;
  membershipId?: string;
  memberStatus?: MemberStatus;
  roleKeys: string[];                    // for display and audit
  apps: ReadonlySet<string>;             // enabled app keys after deployment flags
  ceiling: ReadonlySet<string>;          // tenant-scope keys the tenant may use
  tenantPermissions: ReadonlySet<string>;// effective tenant-scope keys for this user
  platformPermissions: ReadonlySet<string>;
  versions: { user: number; tenant: number; manifest: string };
}
```

### 7.2 Resolution algorithm (`AccessService.resolve(userId, organizationId)`)

```text
1. user = users[userId]  (status ACTIVE required; isSuperAdmin, accessVersion)
2. platformPermissions =
     isSuperAdmin ? ALL PLATFORM keys
                  : ∪ permissions of roles in platform_role_assignments (not expired, role not deleted),
                    filtered to scope PLATFORM, minus deprecated
3. if organizationId is null → return (no tenant permissions)
4. org = organizations[organizationId]; membership = organization_members[(org, user)]
     - super admin without membership is allowed (tenant switch, section 10.4)
     - otherwise membership must exist; status SUSPENDED/INVITED → MEMBERSHIP_SUSPENDED
     - org.status != ACTIVE → TENANT_SUSPENDED (super admin may still read)
5. apps = { a ∈ tenant_apps(org) : status ENABLED ∧ (expiresAt null ∨ > now) ∧ deploymentFlagOn(a) }
          ∪ { core apps }
6. planFeatures(app) = SaasEntitlementsService.activePlan(org, app.saasProductSlug).features  (only for apps with saasProductSlug)
7. ceiling = { p : p.scope = TENANT ∧ p.app ∈ apps ∧ ¬p.deprecated ∧ (p.planFeature null ∨ p.planFeature ∈ planFeatures(p.app)) }
             ∪ tenant ALLOW overrides  − tenant DENY overrides
8. grants =
     isSuperAdmin                      → ceiling
     any role with bundle ALL_IN_CEILING → ceiling
     any role with bundle ALL_GRANTABLE_IN_CEILING → { p ∈ ceiling : p.grantable }
     ∪ permissions of other assigned roles (not expired)
     ∪ member ALLOW overrides (not expired)
9. tenantPermissions = (grants ∩ ceiling) − member DENY overrides (not expired)
10. if impersonating: isSuperAdmin = false and steps 2–9 use the *target* user
```

### 7.3 Checks

```ts
can(ctx, key): boolean
  const p = getPermission(key)                         // unknown key → throw (programming error)
  if (p.scope === 'PLATFORM') return ctx.isSuperAdmin || ctx.platformPermissions.has(key)
  if (!ctx.organizationId) return false
  if (ctx.impersonation && p.blockedDuringImpersonation) return false
  if (ctx.isSuperAdmin) return ctx.apps.has(p.appKey)   // super admin still respects deployment flags
  return ctx.tenantPermissions.has(key)

assert(ctx, key)  → throws ForbiddenAccessError(code, key) with the precise reason:
  APP_DISABLED (app not in ctx.apps), NOT_IN_TENANT_PLAN (in app but outside ceiling),
  IMPERSONATION_BLOCKED, PERMISSION_DENIED
```

`AccessService` methods read the current context from `RequestContext` by default (`access.can('invoice.documents.void')`) and accept an explicit context for background jobs (`access.forUser(userId, orgId)`, `access.forSystem(orgId)`).

`forSystem(orgId)` returns a context with `actorType = SYSTEM` that passes tenant-scope checks only if the tenant is ACTIVE and the app is enabled. Use it only for platform-initiated work (cleanup, retention), never for work done on behalf of a user (section 9.7).

### 7.4 Caching and invalidation

- Cache key: `access:v1:{userId}:{orgId|-}:{userVersion}:{tenantVersion}:{MANIFEST_HASH}:{flagsHash}`. `flagsHash` is a hash of the deployment flags, so a config change refreshes caches.
- Value: the serialized `AccessContext` sets (arrays) plus `nextExpiry` (earliest `expiresAt` of any grant, tenant app or impersonation).
- TTL: `min(ACCESS_CACHE_TTL_SECONDS (default 300), nextExpiry − now)`.
- Store: Redis when `REDIS_ENABLED !== 'false'`; otherwise an in-process LRU (max 5,000 entries). Managed Node mode runs a single API instance, so this is correct there.
- The versions come from the database on every request with one cheap query (extend the existing user lookup in `JwtStrategy.validate`, plus one indexed join for the organization and membership). This way a change is visible on the **next request** in every API instance, with or without Redis.

**Version bumps** (inside the same transaction as the change):

| Change | Bump |
|---|---|
| member role/override added, removed or expired; member status; invite accepted | `organizations.access_version` |
| custom role permissions edited or role deleted | `organizations.access_version` |
| tenant app enabled/disabled, tenant override, plan subscription change, tenant status | `organizations.access_version` |
| platform role assignment, platform role edited, `is_super_admin` changed, user suspended | `users.access_version` (for platform role edits: every user holding the role) |
| catalog sync changed something | all tenants (section 5.4) |

Every API response includes `X-Access-Version: <user>.<tenant>` so the web app knows when to refetch `/me/access`.

### 7.5 Performance targets

- Permission check with a warm cache: < 1 ms (set lookup).
- Cold resolve: < 25 ms at p95 (about 6 indexed queries; run them in one `Promise.all` where independent).
- Add a micro-benchmark test with 200 roles × 300 permissions to catch regressions.

---

## 8. Delegation rules

All writes that change access go through `GrantService`. Controllers never write `member_roles`, `role_permissions`, overrides, `tenant_apps` or `platform_role_assignments` directly.

### 8.1 Definitions

- `actor` = the AccessContext of the person making the change.
- `perms(role)` = the role's permission set, with bundles expanded against the tenant ceiling.
- `holds(actor, S)` = `S ⊆ actor.tenantPermissions` (tenant) or `S ⊆ actor.platformPermissions` (platform). Always true for the super admin.

### 8.2 Tenant rules (checked in this order; first failure wins)

| # | Action | Required permission | Extra rule | Error |
|---|---|---|---|---|
| T1 | Create/edit a custom role with set P | `tenant.roles.manage` | All of P have scope TENANT, are grantable, are inside the ceiling, and `holds(actor, P)` | `PERMISSION_DELEGATION_EXCEEDED` (lists missing keys), `NOT_IN_TENANT_PLAN` |
| T2 | Edit or delete a system template | — | Never through tenant APIs | `SYSTEM_ROLE_READ_ONLY` |
| T3 | Assign role R to member M | `tenant.members.assign_roles` | `holds(actor, perms(R))`. `owner` can be assigned only by an owner or the super admin. `admin` only by an owner, the super admin, or an actor whose permissions include every grantable permission in the ceiling | `PERMISSION_DELEGATION_EXCEEDED` |
| T4 | Any change to your own roles/overrides | — | Forbidden (except super admin) | `SELF_ASSIGNMENT_FORBIDDEN` |
| T5 | Change roles, overrides or status of member M | as above | `M.tenantPermissions ⊆ actor.tenantPermissions`: you can only manage people whose access is within yours | `TARGET_OUTRANKS_ACTOR` |
| T6 | Add a member ALLOW override for key k | `tenant.members.assign_roles` | k grantable, in ceiling, `holds(actor, {k})` | `PERMISSION_DELEGATION_EXCEEDED` |
| T7 | Add a member DENY override | `tenant.members.assign_roles` | T5 applies | — |
| T8 | Remove or demote the last active owner | — | Never | `LAST_OWNER` (409) |
| T9 | Invite with roles | `tenant.members.invite` + T3 for each role | Checked when the invite is created **and again when it is accepted** (the inviter may have lost access) | same as T3 |

### 8.3 Platform rules

| # | Action | Required permission | Extra rule |
|---|---|---|---|
| P1 | Create/edit a platform role | `platform.staff.manage` | P all scope PLATFORM, grantable, `holds(actor, P)` |
| P2 | Assign a platform role to a user | `platform.staff.manage` | `holds(actor, perms(R))`; not to yourself |
| P3 | Set `is_super_admin` | — | Only `scripts/grant-super-admin.mjs` (requires DB access), writes a SECURITY audit event. No API. |
| P4 | Enable/disable an app or override for a tenant | `platform.tenant_apps.manage` | Bumps the tenant version; ACCESS audit event with before/after |
| P5 | Assign roles inside any tenant | `platform.tenant_members.manage` | For T3–T7 the staff member is treated as holding every permission in that tenant's ceiling. T8 (last owner) still applies. Every change is an ACCESS audit event. |

### 8.4 Cascade revocation (decision D7)

When an actor's effective permissions **shrink**, grants that actor made that now exceed their permissions are revoked. This runs inside the same database transaction as the change that caused it.

Triggers:

- a role is removed from a member, or a member's role expires (expiry is handled by a periodic job, section 10.6)
- permissions are removed from a custom role (cascade for every member holding that role)
- a DENY override is added to a member
- a platform role loses permissions or is unassigned (platform cascade for `platform_role_assignments.granted_by_user_id`)

Not triggers:

- ceiling shrink (app disabled, plan downgraded). This is already handled at check time by `∩ ceiling`; keep the data so access returns when the app is re-enabled (D8).
- a member is **removed** or **suspended**. Their grants stay, because the tenant still owns those permissions. Their past grants remain visible with `granted_by_user_id` for history.

Algorithm (`GrantService.cascadeFrom(orgId, userId, tx)`):

```text
queue = [userId]; seen = {}
while queue not empty:
  g = queue.pop(); if g in seen: continue; seen.add(g)
  if g is no longer an ACTIVE member of org: continue          # removed/suspended → no cascade
  eff = resolveUncached(g, org, tx).tenantPermissions
  for mr in member_roles where granted_by_user_id = g and membership.organization_id = org:
      if perms(mr.role) ⊄ eff:
          delete mr
          audit ACCESS 'access.role.revoked_by_cascade' {membershipId, roleId, cause: g}
          queue.push(mr.membership.userId)
  for ov in member_permission_overrides where granted_by_user_id = g and effect = ALLOW and membership.org = org:
      if ov.permissionKey ∉ eff:
          delete ov; audit …; queue.push(ov.membership.userId)
bump organizations.access_version
safety: abort the transaction with CASCADE_TOO_LARGE if more than 10,000 grants or depth > 20
```

Controlled by `ACCESS_GRANT_CASCADE=true|false` (default `true`). When `false`, nothing is revoked, but a `GET /tenant/members/:id/grants` report shows grants that exceed the grantor's current permissions.

---

## 9. Enforcement in NestJS

### 9.1 Decorators (`apps/api/src/access/decorators.ts`)

```ts
export const ACCESS_RULE = 'access:rule';

export type AccessRule =
  | { kind: 'public'; optionalAuth?: boolean }
  | { kind: 'authenticated'; allowDuringImpersonation?: boolean }
  | { kind: 'permission'; mode: 'all' | 'any'; keys: PermissionKey[] }
  | { kind: 'dynamic'; resolver: Type<PermissionResolver> };   // key depends on the request (tools slug)

export const Public = (o: { optionalAuth?: boolean } = {}) => SetMetadata(ACCESS_RULE, { kind: 'public', ...o });
export const AuthenticatedOnly = (o: { allowDuringImpersonation?: boolean } = {}) =>
  SetMetadata(ACCESS_RULE, { kind: 'authenticated', allowDuringImpersonation: o.allowDuringImpersonation ?? true });
export const RequirePermission = (...keys: PermissionKey[]) => SetMetadata(ACCESS_RULE, { kind: 'permission', mode: 'all', keys });
export const RequireAnyPermission = (...keys: PermissionKey[]) => SetMetadata(ACCESS_RULE, { kind: 'permission', mode: 'any', keys });
export const PermissionFrom = (resolver: Type<PermissionResolver>) => SetMetadata(ACCESS_RULE, { kind: 'dynamic', resolver });

export interface PermissionResolver {
  resolve(req: Request): PermissionKey | null;  // null = no permission needed (e.g. anonymous tool)
}

/** Marks a route for an explicit ACTIVITY audit event with chosen fields (section 12.3). */
export const Audit = (o: { action: string; resourceType?: string; resourceParam?: string; capture?: string[] }) =>
  SetMetadata('access:audit', o);
```

Rules:

- Put the decorator on the **handler**. A class-level decorator is allowed only when every handler in the class needs the same rule.
- Use the most specific key. Do not put `blog.settings.manage` on a read route.
- `ToolPermissionResolver` maps `POST /tools/:slug/execute` to `tools.run.<slug>` (unknown slug → 404 before the check).

### 9.2 Guards

Register as `APP_GUARD` providers in `app.module.ts`, in this order (NestJS runs global guards in registration order):

```ts
providers: [
  { provide: APP_GUARD, useClass: ThrottlerGuard },          // existing
  { provide: APP_GUARD, useClass: AuthenticationGuard },     // new
  { provide: APP_GUARD, useClass: TenantContextGuard },      // new
  { provide: APP_GUARD, useClass: FeatureFlagsGuard },       // existing
  { provide: APP_GUARD, useClass: CsrfOriginGuard },         // existing
  { provide: APP_GUARD, useClass: PermissionGuard },         // new
  { provide: APP_GUARD, useClass: PlatformRolesGuard },      // existing, removed in Phase 7
]
```

**`AuthenticationGuard`**

- Reads `ACCESS_RULE`. For `public` without `optionalAuth`, skip authentication. For `public` with `optionalAuth`, authenticate if credentials are supplied, and reject invalid credentials. Genuinely anonymous requests remain allowed (the existing `OptionalJwtAuthGuard` behavior). Otherwise require a valid JWT (today's `JwtAuthGuard`, which uses `JwtStrategy.validate`).
- Reject tokens with `iat < users.tokens_valid_after` (401 `SESSION_REVOKED`).
- Accept impersonation tokens (section 11.3) and put the impersonation data on the request.

**`TenantContextGuard`**

- If the request is authenticated, call `AccessService.resolve(userId, orgIdFromJwt)` and store the `AccessContext` in `RequestContext`.
- The tenant comes **only** from the JWT `orgId` claim. Never from a header, query parameter or body.
- Raise `TENANT_SUSPENDED` / `MEMBERSHIP_SUSPENDED` here, except for routes whose rule allows them: `/me/*`, `auth/*`, `tenant.billing.read`, `tenant.billing.manage`.

**`PermissionGuard`**

```ts
canActivate(context) {
  const rule = this.reflector.getAllAndOverride<AccessRule>(ACCESS_RULE, [context.getHandler(), context.getClass()]);
  if (!rule) return this.deny(context, 'ROUTE_HAS_NO_ACCESS_RULE');            // deny by default
  if (rule.kind === 'public') return true;
  const ctx = this.requestContext.access();                                    // set by TenantContextGuard
  if (!ctx) throw new UnauthorizedException({ code: 'AUTH_REQUIRED' });
  if (rule.kind === 'authenticated') {
    if (ctx.impersonation && !rule.allowDuringImpersonation) return this.deny(context, 'IMPERSONATION_BLOCKED');
    return true;
  }
  const keys = rule.kind === 'dynamic' ? [this.resolve(rule, context)].filter(Boolean) : rule.keys;
  const tenantKeys = keys.filter((k) => getPermission(k).scope === 'TENANT');
  if (tenantKeys.length && !ctx.organizationId) throw new BadRequestException({ code: 'TENANT_REQUIRED' });
  const ok = rule.kind === 'permission' && rule.mode === 'any'
    ? keys.some((k) => this.access.can(ctx, k))
    : keys.every((k) => this.access.can(ctx, k));
  return ok ? true : this.deny(context, this.access.reasonFor(ctx, keys));
}
```

`deny()` writes a DENIED audit event (buffered) and then follows `ACCESS_ENFORCEMENT`:

| Mode | Behaviour |
|---|---|
| `enforce` | Throw `ForbiddenException({ code, permission })`. Default in production after Phase 2. |
| `shadow` | Do not throw. The audit event gets `metadataJson.shadow = true`. Legacy checks still protect the route. Used during rollout. |
| `off` | Skip the guard entirely in development. Production requires `enforce`. |

### 9.3 Request context (`request-context.ts`)

Use Node's `AsyncLocalStorage` (no new dependency). A middleware registered in `main.ts` (`app.use(...)`) creates the store with `requestId` (incoming `X-Request-Id` if it is a valid UUID, else a new one), `ip` (Express `req.ip`, which respects the existing `trust proxy` setting) and `userAgent`. Guards add `access`. Provide:

```ts
RequestContext.get(): Store | undefined
RequestContext.access(): AccessContext | undefined
RequestContext.runAsSystem<T>(orgId: string | null, fn: () => Promise<T>): Promise<T>   // for jobs; sets actorType SYSTEM
```

Return `X-Request-Id` on every response.

### 9.4 Resource-level checks in services

The guard answers "may this user do this kind of action in this tenant?". Services must still:

1. **Always** scope queries by tenant: `where: { id, organizationId: ctx.organizationId }`. If no row is found, return **404**, even if the row exists in another tenant.
2. Check permissions that depend on the data, with `this.access.assert(key)`. Examples:
   - `DocumentsService`: require `invoice.purchases.prepare` for a purchase draft and `invoice.purchases.manage` to issue it. Issue retains the existing HTTP 402 purchasing entitlement check.
   - `BlogStudioService`: image generation also checks the deployment flag `blogStudioImages`.
3. Optional "own vs any" pattern for future apps: define `x.posts.edit_own` and `x.posts.edit_any`; the service allows the action if `can('…_any') || (row.userId === ctx.userId && can('…_own'))`. Put `@RequireAnyPermission('…_own', '…_any')` on the route.

### 9.5 Services API

```ts
@Injectable() export class AccessService {
  resolve(userId: string, orgId: string | null): Promise<AccessContext>;
  can(key: PermissionKey, ctx = RequestContext.access()): boolean;
  assert(key: PermissionKey, ctx = RequestContext.access()): void;           // throws typed errors
  reasonFor(ctx: AccessContext, keys: PermissionKey[]): AccessErrorCode;
  forUser(userId: string, orgId: string): Promise<AccessContext>;            // background work on behalf of a user
  forSystem(orgId: string | null): AccessContext;                            // platform-initiated work
  isSuperAdmin(ctx = RequestContext.access()): boolean;
  explain(userId: string, orgId: string): Promise<PermissionExplanation[]>; // "allowed because role X" — for the admin UI
}
```

### 9.6 Startup checks and the route coverage test

At application bootstrap (after `app.init()`), and as a unit test `apps/api/test/access-route-coverage.test.cjs`:

1. Enumerate every controller handler with an HTTP method (use `DiscoveryService` and `MetadataScanner` from `@nestjs/core`).
2. Fail if a handler has no `ACCESS_RULE`.
3. Fail if a referenced key is not in `ALL_PERMISSIONS` or is deprecated.
4. Fail if a `public` route sits under `/api/v1/tenant/*` or `/api/v1/platform/*`.
5. Fail if a manifest `deploymentFlag` is not a key of `FeatureFlags`.
6. Generate `docs/ACCESS_ROUTE_MAP.md` (method, path, rule, keys). The test fails if the committed file differs from the generated one, so every access change is visible in code review.

At bootstrap, a failure stops the API with a clear message listing the offending routes.

### 9.7 Background work

| Work | Context | Rule |
|---|---|---|
| Conversion worker (`apps/worker`) | System | Authorized when the job was created. Before processing, skip (and delay) jobs whose tenant is not ACTIVE. |
| Outbox publishers, temp-file cleanup, audit retention, grant expiry | System (`RequestContext.runAsSystem(null, …)`) | No user permission checks. Bypass RLS (section 13). |
| Recurring invoices (`invoicing/automation.service.ts`) | **On behalf of** `profile.createdByUserId` | At run time: `forUser(creator, org)`; require `invoice.documents.create`, plus `invoice.documents.issue` if `autoIssue` and `invoice.documents.email` if `emailTo`. If denied: set the profile inactive with reason `CREATOR_LOST_ACCESS`, write a DENIED SYSTEM audit event and notify tenant admins (users with `tenant.members.assign_roles`). |
| Blog schedules (`blog-scheduler.service.ts`, `blog-studio.processor.ts`) | On behalf of the schedule creator | Require `blog.generate` (and `blog.publish` if it publishes). Same failure handling. |
| Blog generation jobs | On behalf of the requester | Checked at request time; re-check `blog.generate` only when a job is retried after more than 1 hour. |
| AI memory jobs | On behalf of the conversation owner | Skip if the membership is gone. |

Every job payload must carry `organizationId` and, for user-initiated work, `actorUserId`. Add them where they are missing.

---

## 10. Tenant lifecycle

### 10.1 Provisioning (`TenantProvisioningService.provision(tx, { name, ownerUserId, apps? })`)

Used by registration and by the super admin "create tenant" API. In one transaction:

1. Create the organization (move the existing code from `auth.service.ts` register flow, ~line 145).
2. Create the membership (`status ACTIVE`) and assign the system `owner` role.
3. Create `tenant_apps` rows (`source DEFAULT`) for apps with `defaultEnabled`, or the `apps` list given by the super admin (`source MANUAL`).
4. Write ACCESS audit `tenant.created`.

The internal anonymous-tools organization (`slug = 'internal-anonymous-tools'`, created in `prisma/seed.ts`) is a **system tenant**: hide it from tenant lists, never allow switching or impersonating into it, and make sure its internal user (`anonymous@internal.toolsuite.local`) cannot sign in.

### 10.2 Invites

- **Create** (`tenant.members.invite` + T3/T9): 32 random bytes as a base64url token, store only the SHA-256, expire after 7 days, email the link through the existing `TransactionalEmailService`. Limit 50 invites per tenant per day.
- **Accept** (`@AuthenticatedOnly`): the signed-in user's **verified** email must equal the invite email. Re-check T9 against the inviter's current permissions; drop roles the inviter can no longer grant and report them. Create or reactivate the membership and its roles. Bump the tenant version. Audit.
- **Revoke / resend:** resend issues a new token and invalidates the old one.
- If the email has no account yet, the link opens registration first; registration must then **not** create a personal tenant when it was started from an invite (pass the invite token through registration).

### 10.3 Members

- List with roles, status, last activity (from audit logs) and "invited by".
- Suspend/reactivate (`tenant.members.suspend`, T5). Suspended members get `MEMBERSHIP_SUSPENDED` on every tenant route.
- Remove (`tenant.members.remove`, T5, T8). Deleting the membership cascades its `member_roles` and overrides. Grants this member made stay (section 8.4).
- Leave a tenant (`@AuthenticatedOnly`): allowed unless you are the last owner.

### 10.4 Tenant switching

- `GET /me/tenants`: active memberships with tenant status. The super admin also gets a searchable list through the platform API.
- `POST /auth/switch-tenant { organizationId }`: check membership (ACTIVE) or super admin, issue a new access token with that `orgId`, store `refresh_sessions.active_organization_id`, and return `/me/access`.
- Refresh keeps `active_organization_id` if the membership is still valid; otherwise it falls back to today's rule (oldest membership).
- A super admin entering a tenant without membership writes ACCESS audit `platform.tenant.entered`. The UI shows a banner.

### 10.5 Suspension and deletion

- Suspend (`platform.tenants.suspend`): `status = SUSPENDED`, reason required, version bump. Tenant routes return `TENANT_SUSPENDED` except billing and `/me/*`. Background jobs and public invoice links for the tenant stop. Data is kept.
- Delete request (`tenant.delete` by owner or `platform.tenants.delete`): `status = PENDING_DELETION`, same blocking as suspension. **The actual data deletion is out of scope** until the retention rules for invoices are decided (section 21, Q5).

### 10.6 Expiry job

Every 5 minutes (BullMQ repeatable job when Redis is enabled; otherwise an interval loop with `pg_try_advisory_lock`): delete expired `member_roles`, `member_permission_overrides` and `platform_role_assignments`, run the cascade for affected grantors, end expired impersonation sessions, and bump versions. Expired `tenant_apps` need only a version bump.

### 10.7 Plan → app synchronisation

In `apps/api/src/payments/saas-subscriptions.service.ts`, wherever a `SaasSubscription` changes status (checkout completion and webhooks):

- becomes ACTIVE → upsert `tenant_apps` for each app whose manifest `saasProductSlug` matches the product, with `status ENABLED, source PLAN, saasSubscriptionId`. **Exception:** if a row exists with `source MANUAL` and `status DISABLED`, leave it (manual wins).
- becomes CANCELED/EXPIRED/PAST_DUE beyond grace → set `DISABLED` only where `source = PLAN`. Apps with a free plan keep their `DEFAULT` row.
- bump the tenant version; write ACCESS audit `tenant.app.synced_from_plan`.

Plan features (`saas_plans.features_json`, for example `purchasing`, `recurring`, `remove_branding`) keep working as today through `SaasEntitlementsService`. Permissions with a `planFeature` are added to the ceiling only when the active plan lists that feature.

### 10.8 Ownership transfer

`POST /tenant/ownership-transfer { membershipId }` (`tenant.ownership.transfer`, owner only, blocked during impersonation). Requires the current password in the request body (step-up check). The target must be an ACTIVE member. The target gets `owner`; the previous owner keeps `admin`. Audit with before/after.

---

## 11. Super admin and platform staff

### 11.1 Super admin

- `users.is_super_admin = true`. Set only by `node scripts/grant-super-admin.mjs --email <e> [--revoke]`, which needs direct database access, asks for confirmation, and writes a SECURITY audit event.
- `prisma/seed.ts`: the existing `SEED_ADMIN_EMAIL` user gets `is_super_admin = true` (keep `platformRole = ADMIN` until Phase 7).
- The super admin holds every PLATFORM permission and every permission in any tenant's ceiling. Deployment flags still apply.
- Every action is audited with `actorType = SUPER_ADMIN`.

### 11.2 Platform console capabilities (backend)

| Area | Capabilities |
|---|---|
| Tenants | Search and filter (status, app, plan, created date); detail with members, roles, apps, overrides, plan, usage and recent audit; create; rename; suspend/reactivate; schedule deletion |
| Tenant apps | Enable/disable apps (with optional expiry and a required reason); tenant ALLOW/DENY overrides; view the computed ceiling |
| Tenant members | View members and effective permissions with explanations; assign roles (P5) |
| Users | Search by email/name; detail with memberships, platform roles, recent sessions; suspend/reactivate; force sign-out (section 11.4) |
| Staff | Platform roles CRUD; assign/unassign to users |
| Catalog | Read apps and permissions, including deprecated ones and which roles use them |
| Audit | Cross-tenant audit explorer with filters and export (section 12.6) |
| System logs | Read-only views of `conversion_events`, `webhook_events`, failed `outbox_events`, BullMQ queue counts and failed jobs, Blog Studio logs |
| Impersonation | Start/end sessions; list active and past sessions |

### 11.3 Impersonation ("act as user")

- `POST /platform/impersonations { targetUserId, organizationId, reason, minutes }` requires `platform.impersonate` (not grantable, so super admin only by default). `minutes ≤ IMPERSONATION_MAX_MINUTES` (default 60). The target may not be a super admin or hold any platform role.
- Creates `impersonation_sessions` and returns a **separate access token** with claims `{ sub: targetUserId, orgId, imp: { sid, act: actorUserId } }`, expiring at the session end. **No refresh token.**
- While impersonating, the access context is the **target's** (`isSuperAdmin = false`). Permissions marked `blockedDuringImpersonation` are refused, as are `@AuthenticatedOnly({ allowDuringImpersonation: false })` routes (password, email, profile security settings, switch tenant).
- Every audit event in the session has `userId = target`, `impersonatorUserId = actor`. Tenant admins see these events in their own audit log, so impersonation is never hidden from the tenant.
- `POST /platform/impersonations/:id/end` or token expiry ends the session.

### 11.4 Force sign-out

`POST /platform/users/:id/sign-out`: revoke all refresh sessions, set `users.tokens_valid_after = now()` (the authentication guard rejects older access tokens), bump `users.access_version`. Also used automatically when a user is suspended.

---

## 12. Audit logging

### 12.1 Categories

| Category | Examples | How it is written |
|---|---|---|
| `SECURITY` | login success/failure, lockout, password reset, refresh-token replay, super admin flag change | Synchronously; move the existing auth audit calls to `AuditService` |
| `ACCESS` | role created/edited, role assigned/removed, override, cascade revocation, invite, member suspended, tenant app change, tenant suspended, impersonation start/end, tenant entered by super admin | **In the same database transaction** as the change, with `beforeJson`/`afterJson` |
| `ACTIVITY` | every successful POST/PUT/PATCH/DELETE; explicit `@Audit` reads (exports, PDF downloads of invoices, audit-log views) | Buffered writer (section 12.3) |
| `DENIED` | every denied permission check (including shadow mode) | Buffered writer |
| `SYSTEM` | catalog sync, plan sync, job skipped because the creator lost access, retention runs | Synchronously |

### 12.2 `AuditService`

```ts
record(event: AuditEventInput, tx?: Prisma.TransactionClient): Promise<void>  // synchronous, in tx if given
enqueue(event: AuditEventInput): void                                         // buffered
```

The service fills `organizationId`, `userId`, `actorType`, `impersonatorUserId`, `requestId`, `ip`, `userAgent` from `RequestContext` when they are not given.

### 12.3 Buffered writer and interceptor

- `AuditInterceptor` (global): after a mutating handler completes or throws, enqueue an ACTIVITY event with `action` = the route's first permission key (or the `@Audit` action), `outcome` (`ALLOWED`, or `FAILED` with the HTTP status), `resourceType`/`resourceId` (from `@Audit` or the `:id` route parameter), method, path **template** (not the raw URL) and status code.
- **Never store request or response bodies by default.** `@Audit({ capture: ['status', 'reason'] })` copies only the listed top-level body fields.
- `redact.ts` removes any key matching `/pass|secret|token|key|authorization|cookie|signature|iban|card/i` anywhere in captured JSON.
- The buffer flushes with `createMany` every 1 second or every 200 events, and on shutdown (`app.enableShutdownHooks()` in `main.ts`, flush in `onApplicationShutdown`). If the database write fails, retry with backoff; after 3 failures write the events to the pino log at `error` level so they are not silently lost.

### 12.4 What must never be logged

Passwords, tokens, API keys, provider credentials, license keys, payment card data, file contents, AI prompts/outputs, invoice line contents. IDs and permission keys are fine.

### 12.5 Immutability and retention (in migration M2)

```sql
CREATE OR REPLACE FUNCTION audit_logs_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('app.audit_retention', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_append_only
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only();
```

`AuditRetentionService` (daily, advisory-locked) deletes rows older than `AUDIT_RETENTION_DAYS` (default 365; ACCESS and SECURITY categories use `AUDIT_SECURITY_RETENTION_DAYS`, default 730) in batches of 5,000 inside transactions that run `SET LOCAL app.audit_retention = 'on'`.

When the table passes roughly 50 million rows, convert it to monthly range partitions on `created_at` (not needed now; leave a note in the ledger).

### 12.6 Viewing logs

| Who | Endpoint | Scope |
|---|---|---|
| Super admin / staff with `platform.audit.read` | `GET /platform/audit-logs` | All tenants |
| Tenant admin with `tenant.audit.read` | `GET /tenant/audit-logs` | Own tenant only (`organization_id = ctx.organizationId`) |
| Any user | `GET /me/activity` | Own events in the active tenant |

Filters: date range, tenant (platform only), user, category, outcome, app, action prefix, resource type/id, impersonation only. Use **keyset pagination** on `(created_at, id)` (no `OFFSET`). Export (`…/export`, needs the `.export` permission) streams CSV and writes its own ACTIVITY event. Viewing the audit log is itself audited (`@Audit`).

### 12.7 Operational logs

Application logs (pino to stdout) are not stored in the database. Recommend shipping them to a log service (for example Grafana Loki or an ELK stack) and linking to it from the platform console. Building that is out of scope. All log lines must include `requestId`, `organizationId` and `userId` from `RequestContext` (update `packages/logging` with a mixin).

---

## 13. PostgreSQL row-level security (Phase 6)

RLS is a second wall: if a service forgets an `organizationId` filter, the database still returns nothing from other tenants.

### 13.1 Database roles

| Role | Used by | Rights |
|---|---|---|
| `docconv_owner` | migrations and seed (`DATABASE_MIGRATION_URL`) | Owns all tables |
| `docconv_app` | API (`DATABASE_URL`) | DML on all tables; `NOBYPASSRLS`; not the owner |
| `docconv_worker` | conversion worker | DML on the tables it uses; `BYPASSRLS` (trusted, multi-tenant job processor) |

Update `docker-compose.yml`, `.env.example`, `scripts/native-doctor.mjs` and the README for the new URLs. Update `db:migrate`/`db:seed` scripts to use `DATABASE_MIGRATION_URL` when it is set.

### 13.2 Policies (migration M3)

Apply to every table that has an `organization_id` column (generate the list from `information_schema.columns`; review it by hand):

```sql
ALTER TABLE inv_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE inv_documents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inv_documents
  USING      (organization_id = current_setting('app.tenant_id', true)
              OR current_setting('app.bypass_rls', true) = 'on')
  WITH CHECK (organization_id = current_setting('app.tenant_id', true)
              OR current_setting('app.bypass_rls', true) = 'on');
```

Special cases:

- `roles`: `USING (organization_id IS NULL OR organization_id = current_setting('app.tenant_id', true) OR bypass)`; `WITH CHECK` must not allow writing `organization_id IS NULL` unless bypass.
- Tables with a nullable `organization_id` (for example `quota_reservations`): rows with NULL are visible only with bypass.
- `audit_logs`: no RLS (platform needs all rows; tenant endpoints filter in code), but `docconv_app` has only `INSERT` and `SELECT` on it.
- Child tables without `organization_id` (for example `inv_document_lines`) are reachable only through their parent's id and are not covered in this phase. List them in the ledger.
- Anonymous tool requests set `app.tenant_id` to the internal anonymous organization's id.

### 13.3 Prisma integration (do a spike first)

`set_config(..., true)` is transaction-local, so every query must run inside a transaction that sets it first.

1. **Interactive transactions:** override `$transaction` in `PrismaService` so that, when called with a function, it runs `SELECT set_config('app.tenant_id', $1, true), set_config('app.bypass_rls', $2, true)` as the first statement, using values from `RequestContext` (`bypass = 'on'` for system context and for platform routes running as super admin/staff).
2. **Single queries:** a Prisma client extension (`$extends({ query: { $allModels: { $allOperations } } })`) that wraps each operation in a batch transaction `[$executeRaw(set_config…), query]`.
3. Provide the extended client through the existing `PrismaService` injection token so services do not change.

**Spike acceptance (before rolling out):**

- Overhead at p95 ≤ 2 ms per query on the local Docker stack (measure with the existing live suites).
- A test proves a query without tenant context returns 0 rows from a tenant table, and a write with the wrong `organization_id` fails.
- All existing unit and live suites pass with RLS enabled on 3 pilot tables (`inv_documents`, `stored_files`, `blog_provider_credentials`).

**Fallback if overhead is too high:** keep RLS only on the most sensitive tables (`inv_documents`, `inv_payments`, `inv_contacts`, `stored_files`, `blog_provider_credentials`, `blog_destinations`, `ai_memories`, `ai_messages`) and enforce the rest with a Prisma extension that **throws** when a tenant-table query has no `organizationId` in its `where`. Record the decision in the ledger.

Controlled by `RLS_ENABLED` (default `false` until the spike passes).

---

## 14. API reference

All paths are under `/api/v1`. "Rule" is the access decorator.

### 14.1 Me and authentication

| Method | Path | Rule | Notes |
|---|---|---|---|
| GET | `/me/access` | Authenticated | `{ user, isSuperAdmin, impersonation, tenant: {id,name,status}, roles, apps: [{key,name}], permissions: string[], platformPermissions: string[], versions }` |
| GET | `/me/tenants` | Authenticated | Active memberships |
| GET | `/me/activity` | Authenticated | Own audit events |
| POST | `/auth/switch-tenant` | Authenticated (blocked during impersonation) | Section 10.4 |
| POST | `/invites/:token/accept` | Authenticated (blocked during impersonation) | Section 10.2 |
| GET | `/invites/:token` | Public | Shows tenant name and inviter for the accept page; 404 if invalid or expired |

### 14.2 Tenant administration (active tenant from the JWT)

| Method | Path | Permission |
|---|---|---|
| GET / PATCH | `/tenant` | `tenant.settings.read` / `tenant.settings.update` |
| GET | `/tenant/apps` | `tenant.apps.read` |
| GET | `/tenant/members` | `tenant.members.read` |
| GET | `/tenant/members/:membershipId` | `tenant.members.read` |
| GET | `/tenant/members/:membershipId/effective-permissions` | `tenant.members.read` (explanations need `tenant.roles.read`) |
| GET | `/tenant/members/:membershipId/grants` | `tenant.members.assign_roles` (grants this member made) |
| PUT | `/tenant/members/:membershipId/roles` `{ roleIds, expiresAt? }` | `tenant.members.assign_roles` |
| PUT | `/tenant/members/:membershipId/overrides` `{ items: [{ permissionKey, effect, expiresAt?, reason? }] }` | `tenant.members.assign_roles` |
| POST | `/tenant/members/:membershipId/suspend` · `/reactivate` | `tenant.members.suspend` |
| DELETE | `/tenant/members/:membershipId` | `tenant.members.remove` |
| POST | `/tenant/leave` | Authenticated (blocked during impersonation) |
| GET / POST | `/tenant/invites` | `tenant.members.read` / `tenant.members.invite` |
| DELETE | `/tenant/invites/:id` · POST `/tenant/invites/:id/resend` | `tenant.members.invite` |
| GET | `/tenant/roles` | `tenant.roles.read` |
| POST / PATCH / DELETE | `/tenant/roles[/:id]` `{ name, description, permissionKeys }` | `tenant.roles.manage` |
| GET | `/tenant/permissions` | `tenant.roles.read` — catalog filtered to the ceiling, grouped by app, each with `canGrant` for the caller |
| GET | `/tenant/audit-logs` · `/tenant/audit-logs/export` | `tenant.audit.read` / `tenant.audit.export` |
| POST | `/tenant/ownership-transfer` | `tenant.ownership.transfer` |
| POST | `/tenant/delete-request` | `tenant.delete` |

### 14.3 Platform (super admin and staff)

| Method | Path | Permission |
|---|---|---|
| GET / POST | `/platform/tenants` | `platform.tenants.read` / `platform.tenants.create` |
| GET / PATCH | `/platform/tenants/:id` | `platform.tenants.read` / `platform.tenants.update` |
| POST | `/platform/tenants/:id/suspend` · `/reactivate` | `platform.tenants.suspend` |
| POST | `/platform/tenants/:id/delete-request` | `platform.tenants.delete` |
| GET | `/platform/tenants/:id/apps` · `/ceiling` | `platform.tenant_apps.read` |
| PUT | `/platform/tenants/:id/apps/:appKey` `{ status, expiresAt?, reason }` | `platform.tenant_apps.manage` |
| PUT | `/platform/tenants/:id/permission-overrides` | `platform.tenant_apps.manage` |
| GET | `/platform/tenants/:id/members` | `platform.tenant_members.read` |
| PUT | `/platform/tenants/:id/members/:membershipId/roles` | `platform.tenant_members.manage` |
| GET | `/platform/users` · `/platform/users/:id` | `platform.users.read` |
| POST | `/platform/users/:id/suspend` · `/reactivate` · `/sign-out` | `platform.users.manage` |
| GET / POST / PATCH / DELETE | `/platform/roles[/:id]` | `platform.staff.read` / `platform.staff.manage` |
| PUT | `/platform/staff/:userId/roles` | `platform.staff.manage` |
| PATCH | `/platform/role-templates/:key` | `platform.role_templates.manage` |
| GET | `/platform/apps` · `/platform/permissions` | `platform.catalog.read` |
| GET | `/platform/audit-logs` · `/platform/audit-logs/export` | `platform.audit.read` / `platform.audit.export` |
| GET | `/platform/system/conversion-events` · `/webhook-events` · `/outbox` · `/queues` · `/blog-logs` | `platform.system_logs.read` |
| GET / POST | `/platform/impersonations` | `platform.impersonate` |
| POST | `/platform/impersonations/:id/end` | `platform.impersonate` (or the session's own token) |
| GET | `/platform/feature-flags` | `platform.feature_flags.read` |

### 14.4 Error format and codes

All access errors use one JSON shape:

```json
{ "statusCode": 403, "code": "PERMISSION_DENIED", "message": "You do not have permission to void invoices.", "permission": "invoice.documents.void" }
```

| HTTP | Code | When |
|---|---|---|
| 401 | `AUTH_REQUIRED` | No or invalid token |
| 401 | `SESSION_REVOKED` | Token issued before `tokens_valid_after` |
| 400 | `TENANT_REQUIRED` | Tenant route without an active tenant |
| 403 | `PERMISSION_DENIED` | Missing permission |
| 403 | `APP_DISABLED` | App not enabled for the tenant or disabled by deployment flag |
| 422 | `NOT_IN_TENANT_PLAN` | Permission needs a plan feature the tenant lacks |
| 403 | `TENANT_SUSPENDED` / `MEMBERSHIP_SUSPENDED` | Status checks |
| 403 | `IMPERSONATION_BLOCKED` | Action not allowed while impersonating |
| 403 | `PERMISSION_DELEGATION_EXCEEDED` | Granting more than you hold (`missing: string[]`) |
| 403 | `SELF_ASSIGNMENT_FORBIDDEN` / `TARGET_OUTRANKS_ACTOR` / `SYSTEM_ROLE_READ_ONLY` | Delegation rules |
| 409 | `LAST_OWNER` | Removing/demoting the last owner |
| 409 | `CASCADE_TOO_LARGE` | Cascade safety limit |
| 404 | (normal) | Resource in another tenant, or does not exist |
| 402 | (existing) | Plan limits from `SaasEntitlementsService` (unchanged) |

Messages must be readable by end users; the web app maps codes to translated text.

---

## 15. Frontend (apps/web)

### 15.1 Access state

- `apps/web/src/lib/access.tsx`: `AccessProvider` loads `GET /me/access` after sign-in and on tenant switch. Exposes `useAccess()`, `useCan(key)`, `useCanAny(keys)` and `<Can permission="…" fallback={…}>`.
- In `apps/web/src/lib/api.ts`, read `X-Access-Version` from every response; if it differs from the loaded version, refetch `/me/access`.
- Map error codes (section 14.4) to messages. `APP_DISABLED` → "Your organization doesn't have this app. Ask your administrator." `NOT_IN_TENANT_PLAN` → upgrade prompt (only if checkout flags are on).
- **UI hiding is for convenience only.** The server is the source of truth.

### 15.2 Navigation from manifests

Build workspace, tenant-admin and platform menus from `APP_MANIFESTS[].nav` filtered by `useCan(item.permission)` and by enabled apps. Replace the hard-coded menu in `apps/web/src/app/app/layout.tsx`. Keep `use-feature-flags.ts` for deployment flags.

### 15.3 Tenant admin screens (`/app/settings/…`)

| Route | Content |
|---|---|
| `/app/settings/team` | Members table (roles, status, invited by, last active), invite dialog with role picker, suspend/remove, pending invites |
| `/app/settings/team/[membershipId]` | Roles and overrides editor; effective permissions with "why" (role X / override / owner); grants made by this member |
| `/app/settings/roles` | System templates (read-only) and custom roles |
| `/app/settings/roles/[id]` | Permission matrix grouped by app. Checkboxes the caller cannot grant are disabled with the tooltip "You can't grant this because you don't have it." HIGH-risk badge. Lock icon for plan features. |
| `/app/settings/audit` | Filterable audit table with export |
| `/invite/[token]` | Accept page (sign in or register first) |

Add a tenant switcher to the workspace header when the user has more than one tenant.

### 15.4 Platform console (`/platform/…`)

Move the existing `apps/web/src/app/admin/*` pages under `/platform` (redirect `/admin` → `/platform`). Pages: tenants (list, detail tabs: overview, apps, members, roles, overrides, audit), users, staff and platform roles, catalog, audit explorer, system logs, impersonation. While a super admin is inside a tenant or impersonating, show a fixed banner ("Viewing *Tenant* as super admin" / "Acting as *user* — ends in 42 min · End now").

---

## 16. Changes to existing code (file by file)

| File | Change | Phase |
|---|---|---|
| `apps/api/src/app.module.ts` | Import `AccessModule`, `AuditModule`, `TenancyModule`, `PlatformModule`, `MeModule`; register guards in section 9.2 order | 1–2 |
| `apps/api/src/main.ts` | RequestContext middleware, `X-Request-Id`, `enableShutdownHooks()` | 1 |
| `apps/api/src/common/env.validator.ts` | Validate new env vars; reject `ACCESS_ENFORCEMENT=off` in production | 1 |
| `apps/api/src/auth/auth.service.ts` | `JwtPayload` gains `imp?`; `validateUser` selects `isSuperAdmin`, `accessVersion`, `tokensValidAfter`; registration uses `TenantProvisioningService`; login/refresh use `active_organization_id`; new `switchTenant` | 1–3 |
| `apps/api/src/auth/jwt-auth.guard.ts`, `optional-jwt-auth.guard.ts` | Logic moves into the global `AuthenticationGuard`; remove per-controller `@UseGuards(JwtAuthGuard)` after enforce mode | 2, 7 |
| All 22 controller files | Add an access decorator to each of the 209 routes (section 5.3 tables) | 2 |
| `apps/api/src/blog-studio/blog-permissions.service.ts` | Stop using `BlogStudioPermissionGuard` once enforce mode is on; delete in Phase 7 | 2, 7 |
| `apps/api/src/invoicing/invoicing.common.ts` | Remove `assertCanWrite`/`assertCanManage` calls once decorators enforce the same rules | 2 |
| `apps/api/src/ai-memory/memory-access.service.ts` | Remove role logic; keep ownership checks | 2 |
| `conversions/conversions.service.ts:233, 396`, `tools/tools.service.ts:105, 116`, `blog-studio/blog-usage.service.ts:63, 270` | Replace `platformRole === ADMIN` with `access.can('platform.limits.bypass')` (keep plan-tier logic) | 2 |
| `catalog/products.controller.ts:28`, `blog-studio/blog-studio.controller.ts:651` | `@RequirePermission('platform.store.manage')` / `('platform.blog.overview')` | 2 |
| `apps/api/src/organizations/organizations.module.ts` | Replace with `TenancyModule` (or fill it) | 3 |
| `apps/api/src/payments/saas-subscriptions.service.ts` | Plan → `tenant_apps` sync (section 10.7) | 4 |
| `apps/api/src/invoicing/automation.service.ts`, `blog-studio/blog-scheduler.service.ts`, `blog-studio/blog-studio.processor.ts` | Run-time creator permission checks (section 9.7) | 3 |
| `apps/worker/src/index.ts` | Skip jobs of non-ACTIVE tenants | 3 |
| `apps/api/prisma/seed.ts` | Seed admin → `is_super_admin`; keep idempotent | 1 |
| `packages/logging` | Mixin adding `requestId`, `organizationId`, `userId` | 3 |
| `apps/web/src/lib/api.ts` | `X-Access-Version` handling, error-code mapping | 5 |
| `apps/web/src/app/app/layout.tsx` | Menus from manifests, tenant switcher | 5 |
| `apps/web/src/app/admin/*` | Move to `/platform` | 5 |
| `README.md`, `.env.example`, `docker-compose.yml` | New env vars, roles, DB URLs | each phase |

**Phase 7 removals:** `PlatformRole` enum and `users.platform_role` (after confirming nothing reads them), `OrgRole` and `organization_members.role`, `blog_studio_permissions` table, `PlatformRolesGuard` and `@PlatformRoles`, `platformRole` claim in the JWT, per-controller `JwtAuthGuard` usage. Each removal is its own forward-only migration.

---

## 17. Adding a new sub-application

Checklist (this is the developer guide; copy it to `docs/ADDING_AN_APP.md` in Phase 8):

1. Create `packages/app-registry/src/apps/<key>.ts` with the manifest. Choose permanent keys (section 5.1). Set `defaultEnabled`, `deploymentFlag`, `saasProductSlug`, `nav`, and `defaultFor` for member/viewer.
2. Add the deployment flag to `FeatureFlagsService` (fail closed in production) and `.env.example`.
3. Create the NestJS module under `apps/api/src/<key>/`. Every table has `organization_id` + an index starting with it. Every route has an access decorator. Every query is tenant-scoped.
4. If the app is sold: create the product and `saas_plans` rows in the seed; set `saasProductSlug`; use `SaasEntitlementsService` for limits and `planFeature` for plan-gated permissions.
5. Add web pages under `apps/web/src/app/app/<key>/`; menu items come from the manifest.
6. Tests: route coverage passes automatically; add a tenant-isolation e2e test (tenant A cannot read tenant B's rows) and a permission test per HIGH-risk key.
7. If Phase 6 RLS is on, add the policy for the new tables in the app's migration.
8. Update the ledger and `docs/ACCESS_ROUTE_MAP.md`.

Example manifest:

```ts
export const crmApp = {
  key: 'crm',
  name: 'CRM',
  description: 'Contacts, deals and pipelines',
  status: 'BETA',
  defaultEnabled: false,
  deploymentFlag: 'crm',
  saasProductSlug: 'crm',
  permissions: [
    { key: 'crm.deals.read',   description: 'View deals',             defaultFor: ['member', 'viewer'] },
    { key: 'crm.deals.manage', description: 'Create and edit deals',  defaultFor: ['member'] },
    { key: 'crm.deals.delete', description: 'Delete deals',           risk: 'HIGH' },
    { key: 'crm.pipelines.manage', description: 'Configure pipelines' },
    { key: 'crm.reports.read', description: 'Pipeline reports', planFeature: 'crm_reports', defaultFor: ['member'] },
  ],
  nav: [{ label: 'CRM', href: '/app/crm', icon: 'Handshake', permission: 'crm.deals.read', area: 'app' }],
} as const satisfies AppManifest;
```

---

## 18. Implementation phases

Each task gets an entry in `docs/PROJECT_EXECUTION_MEMORY.md` with the ID below. A phase is complete only when every task is `VERIFIED`.

### Phase 0 — Foundations (fix before any access work)

| ID | Task |
|---|---|
| ACC-001 | Move the CI workflow from `document-platform/.github/workflows/ci.yml` to the **repository root** `.github/workflows/ci.yml` (GitHub ignores the current location) with `defaults: run: working-directory: document-platform`. Remove the calls to the non-existent `test:blog-studio:e2e` and `test:desktop` scripts and the `|| echo` that hides failures. Move `check-blog-studio-upstream.yml` the same way. |
| ACC-002 | `tests/fixtures/pdf/encrypted-aes256.pdf` was never committed because `.gitignore` contains `*.pdf`. Add `!tests/fixtures/**/*.pdf`, regenerate the fixture (AES-256 encrypted PDF; use `tests/scripts/generate-fixtures.js` if it covers it, otherwise add it there), commit it. Web tests must pass 34/34 on a fresh clone. |
| ACC-003 | `pnpm audit --prod` reports critical advisories in `next`, `mongodb` and `proxy-addr`. Upgrade `next` and the Express chain; remove `mongodb` from the root `dependencies` (only `scripts/migrate-mongo-to-postgres.mjs` uses it: move it to `devDependencies` or delete the script with owner approval). Target: no critical, high findings reviewed. |
| ACC-004 | Remove committed generated files: root `.DS_Store`, root `.pnpm-store/`, `apps/worker/scripts/__pycache__/`. Add a root `.gitignore`. |

**Acceptance:** CI runs on a pull request from the root workflow and passes: lint, typecheck, build, unit tests, visual tests, audit, migrations and live suites.

### Phase 1 — Catalog, data model and AccessService (no behaviour change)

| ID | Task |
|---|---|
| ACC-101 | Create `packages/app-registry` (section 5) with all manifests from section 5.3 and generated `tools.run.*` keys. Tests: unique keys, key format, every key in section 5.3 present, `PermissionKey` type compiles. |
| ACC-102 | Prisma schema changes and migration M1 (section 6) including backfill SQL. Extend `scripts/test-migrations.mjs`. |
| ACC-103 | `CatalogSyncService` (section 5.4) and the startup `tenant_apps` backfill. |
| ACC-104 | `RequestContext` middleware and `X-Request-Id`. |
| ACC-105 | `AccessService`, `CeilingService`, `AccessCacheService` (sections 7.1–7.4). |
| ACC-106 | `GET /me/access`, `GET /me/tenants`. |
| ACC-107 | `scripts/grant-super-admin.mjs`; seed sets `is_super_admin` for `SEED_ADMIN_EMAIL`. |

**Acceptance:** all existing suites pass unchanged. ≥ 40 evaluator unit tests pass. In a test tenant with an owner, admin, member and viewer, `/me/access` returns exactly the capabilities each has today (compare against the current checks listed in section 3.1).

### Phase 2 — Enforcement (shadow, then enforce)

| ID | Task |
|---|---|
| ACC-201 | `AuthenticationGuard`, `TenantContextGuard`, `PermissionGuard` with `ACCESS_ENFORCEMENT` modes; env validation. Until migration M2, store DENIED events in the existing `audit_logs` columns (`action = 'access.denied'`, details in `metadata_json`). |
| ACC-202 | Add an access decorator to all 209 routes (section 5.3); `ToolPermissionResolver`. |
| ACC-203 | Route coverage test and generated `docs/ACCESS_ROUTE_MAP.md` (section 9.6). |
| ACC-204 | Run every unit and live suite with `ACCESS_ENFORCEMENT=shadow`. Every shadow denial must be explained: either a wrong decorator/default (fix it) or a real gap in the old checks (record it in the ledger, then fix). Target: zero unexplained denials. |
| ACC-205 | Replace the `platformRole === ADMIN` checks with `platform.limits.bypass`; decorate the two `@PlatformRoles` routes with platform permissions. |
| ACC-206 | Default `ACCESS_ENFORCEMENT=enforce`. Remove the legacy role checks: `BlogStudioPermissionGuard` usage, `assertCanWrite`/`assertCanManage` calls in invoicing, role logic in `MemoryAccessService`. |

**Acceptance:** all suites pass in `enforce` mode. The new `apps/api/test/access-enforcement.e2e.test.cjs` covers viewer invoice and inventory write denials, member void and settings denials, admin operations, and scoped tool denials. Viewer Blog Studio editing and ordinary tool use retain the current defaults (section 5.3). No route lacks a rule.

### Phase 3 — Tenant administration, delegation and audit

| ID | Task |
|---|---|
| ACC-301 | Migration M2 (audit v2 + append-only trigger); `AuditService`, `AuditInterceptor`, buffered writer, redaction; move existing auth audit calls. |
| ACC-302 | `GrantService` with rules T1–T9 (section 8.2) and cascade (section 8.4). |
| ACC-303 | Tenant admin API (section 14.2) except invites. |
| ACC-304 | Invites (section 10.2), including registration from an invite. |
| ACC-305 | `TenantProvisioningService`; registration uses it; tenant switching and `active_organization_id`. |
| ACC-306 | Background work rules (section 9.7); worker skips non-ACTIVE tenants; logging mixin. |
| ACC-307 | Expiry job (section 10.6). |

**Acceptance:** escalation suite (section 19.2) passes; cascade unit tests pass; every access change produces an ACCESS audit row with before/after in the same transaction (test by forcing a rollback and checking no audit row remains).

### Phase 4 — Super admin platform APIs

| ID | Task |
|---|---|
| ACC-401 | Platform tenant, tenant-app and override APIs; suspension and delete request. |
| ACC-402 | Plan → `tenant_apps` sync (section 10.7). |
| ACC-403 | Platform users (suspend, force sign-out with `tokens_valid_after`) and staff roles (P1–P2). |
| ACC-404 | Audit explorer and export; system log endpoints. |
| ACC-405 | Impersonation (section 11.3). |

**Acceptance:** `apps/api/test/platform.e2e.test.cjs` covers each endpoint's permission, a support-role user can read but not change, impersonation rules hold, and suspended tenants are blocked on the next request.

### Phase 5 — Frontend

| ID | Task |
|---|---|
| ACC-501 | `AccessProvider`, `useCan`, `<Can>`, `X-Access-Version` handling, error-code messages. |
| ACC-502 | Menus from manifests; tenant switcher. |
| ACC-503 | Tenant admin screens (section 15.3) and the invite accept page. |
| ACC-504 | Platform console (section 15.4) and banners. |

**Acceptance:** real-browser checks (as in earlier ledger entries) of every new screen in light, dark and 390 px mobile layouts; a member sees no admin menus; a disabled app disappears from the menu after the super admin disables it, without signing out.

### Phase 6 — Hardening

| ID | Task |
|---|---|
| ACC-601 | Audit retention job. |
| ACC-602 | RLS spike (section 13.3) and written decision. |
| ACC-603 | RLS rollout per the decision; database roles; Compose, env and README updates. |
| ACC-604 | Performance benchmark (section 7.5). |

**Acceptance:** RLS tests pass; measured overhead recorded; all suites pass with `RLS_ENABLED=true`.

### Phase 7 — Cleanup

| ID | Task |
|---|---|
| ACC-701 | Remove the legacy items listed at the end of section 16, each with its own migration. |
| ACC-702 | README, `.env.example`, ledger and route map updated. |

**Acceptance:** no code reads `platformRole` or `OrganizationMember.role`; all suites pass.

### Phase 8 — Prove the app framework

| ID | Task |
|---|---|
| ACC-801 | Write `docs/ADDING_AN_APP.md` from section 17. |
| ACC-802 | Build one small sub-application using only the checklist (the product owner picks it; if none is chosen, a minimal internal demo app behind a development-only flag). |

**Acceptance:** the new app works end to end (menus, permissions, roles, audit, tenant enable/disable) **without editing** anything in `apps/api/src/access/`, the guards, or the core admin screens.

---

## 19. Testing plan

### 19.1 Unit tests (`apps/api/test/*.test.cjs`, `packages/app-registry/test`)

- **Evaluator truth table:** super admin; owner bundle (includes non-grantable); admin bundle (excludes non-grantable); member and viewer templates; custom role; ALLOW and DENY overrides; expired grants; deprecated keys; `planFeature` with and without the plan feature; tenant ALLOW/DENY overrides; deployment flag off (super admin also blocked); suspended tenant; suspended membership; impersonation with blocked keys; platform roles; unknown key throws.
- **Delegation:** each rule T1–T9 and P1–P5, success and failure.
- **Cascade:** chain A→B→C; cycle A→B→A; grantor removed (no cascade); grantor suspended (no cascade); ceiling shrink (no data change); safety limit.
- **Cache:** key changes on each version bump; TTL respects `nextExpiry`; LRU fallback when Redis is disabled.
- **Audit:** redaction; buffer flush on size, time and shutdown.
- **Route coverage** (section 9.6).

### 19.2 Live end-to-end tests (`apps/api/test/access-control.e2e.test.cjs`, added to `test:integration`)

Use two fresh tenants per run (like the existing e2e suites do) and test:

1. An admin without `invoice.documents.void` creates a role containing it → 403 `PERMISSION_DELEGATION_EXCEEDED` with `missing`.
2. A member assigns themselves `admin` → 403 `SELF_ASSIGNMENT_FORBIDDEN`.
3. An admin changes the owner's roles → 403 `TARGET_OUTRANKS_ACTOR`.
4. Removing the last owner → 409 `LAST_OWNER`.
5. A tenant A user reads a tenant B invoice, file, blog post and AI memory by id → 404 for each.
6. Switching to a tenant without membership → 403; the super admin switching → 200 plus an ACCESS audit row.
7. The super admin disables `invoice` for tenant A → the next request from a tenant A member gets `APP_DISABLED`; re-enabling restores the previous access with no role changes.
8. Removing `invoice.documents.issue` from an admin's custom role → users that admin granted it to lose it; cascade audit rows exist.
9. An invite created by an admin who loses a permission before the invite is accepted → the accepted membership does not get that permission.
10. Impersonation: the target's permissions apply; `tenant.billing.manage` and password change are blocked; every audit row has `impersonator_user_id`; the token stops working after expiry; there is no refresh.
11. A suspended tenant → 403 `TENANT_SUSPENDED` on tenant routes, billing still readable, recurring invoices do not run.
12. A user loses `invoice.documents.issue` → their auto-issuing recurring profile is paused with `CREATOR_LOST_ACCESS`.
13. Force sign-out → the old access token gets 401 `SESSION_REVOKED`.
14. `UPDATE audit_logs …` raises an error; DELETE outside the retention job raises an error.
15. A `tools.run.<slug>` permission removed from a member → that server tool returns 403; anonymous use of an anonymous-enabled tool still works.
16. Phase 6: with RLS on, a raw query without tenant context returns 0 rows from `inv_documents`.

### 19.3 Regression

Every existing unit and live suite (`corepack pnpm test`, `test:live:e2e`, `test:smoke`, `test:visual`, `test:migrations`) passes in `shadow` and then in `enforce` mode.

### 19.4 Migration tests

`scripts/test-migrations.mjs` (fresh and adopted databases) plus a backfill check: a database with OWNER/ADMIN/MEMBER/VIEWER members and ADMIN/SUPPORT platform users ends up with matching `member_roles`, `is_super_admin` and `support` assignments.

### 19.5 Performance

Benchmark from section 7.5, recorded in the ledger.

---

## 20. Security checklist (review before each phase is marked VERIFIED)

- [ ] Deny by default; the route coverage test runs in CI.
- [ ] The tenant comes only from the JWT; no header or body can change it.
- [ ] Cross-tenant ids return 404.
- [ ] Permissions are not in the JWT; versions are checked on every request.
- [ ] `is_super_admin` cannot be set through any API.
- [ ] Every HIGH-risk permission route has an e2e test for allow and deny.
- [ ] Delegation rules T1–T9 and P1–P5 have tests for both outcomes.
- [ ] Impersonation is time-limited, needs a reason, has no refresh token, blocks sensitive actions and is visible in the tenant's audit log.
- [ ] Audit logs are append-only and contain no secrets (redaction tests).
- [ ] Invite tokens are stored hashed, expire, are single-use and rate-limited.
- [ ] Admin and invite endpoints are rate-limited (existing `ThrottlerModule`; add a stricter named throttler for `/tenant/invites` and `/platform/*` writes).
- [ ] Ownership transfer requires the current password.
- [ ] **Release gate:** multi-factor authentication (TOTP) for super admin and platform staff accounts before the platform console is enabled in production. There is no MFA in the code today; track it as its own task (section 21, Q6).
- [ ] `ACCESS_ENFORCEMENT=off` and `RLS_ENABLED=false` are rejected or flagged in production by `env.validator.ts` once those phases are complete.
- [ ] Database roles follow least privilege (Phase 6).

---

## 21. Open questions (defaults in use)

| # | Question | Default in this plan |
|---|---|---|
| Q1 | Is "admin" a customer's company admin, your own staff, or both? | Both (D2) |
| Q2 | Can one user belong to several tenants? | Yes (D4) |
| Q3 | If an admin loses a permission, should users they granted it to lose it too? | Yes, by cascade (D7) |
| Q4 | Do tenants get apps by plan, by super admin assignment, or both? | Both; manual wins (D5) |
| Q5 | What happens to invoices when a tenant is deleted? `inv_*` tables cascade-delete with the organization today, but tax law usually requires keeping invoices for years (for example India GST and Germany's GoBD). | Tenant deletion only blocks access (`PENDING_DELETION`); no data is deleted until this is decided |
| Q6 | Should MFA for platform accounts be built as part of this project? | Yes, as a release gate before the platform console goes live |
| Q7 | Which new sub-applications are planned? | Not decided; Phase 8 uses a small proof app |
| Q8 | Should tenant admins see when the super admin impersonated someone in their tenant? | Yes |
| Q9 | Keep self-service sign-up (every new user gets their own tenant), or invite-only? | Keep self-service; invited users do not get a personal tenant |

---

## 22. New environment variables

| Variable | Default | Purpose |
|---|---|---|
| `ACCESS_ENFORCEMENT` | `shadow` in development during Phase 2, then `enforce`; must be `enforce` in production | Permission guard mode (section 9.2) |
| `ACCESS_CACHE_TTL_SECONDS` | `300` | Access context cache lifetime |
| `ACCESS_GRANT_CASCADE` | `true` | Cascade revocation (section 8.4) |
| `AUDIT_RETENTION_DAYS` | `365` | ACTIVITY/DENIED/SYSTEM retention |
| `AUDIT_SECURITY_RETENTION_DAYS` | `730` | SECURITY/ACCESS retention |
| `IMPERSONATION_MAX_MINUTES` | `60` | Maximum impersonation session |
| `INVITE_EXPIRY_DAYS` | `7` | Invite lifetime |
| `RLS_ENABLED` | `false` until Phase 6 | Row-level security context setting |
| `DATABASE_MIGRATION_URL` | unset (falls back to `DATABASE_URL`) | Owner connection for migrations once RLS roles exist |

Add each one to `.env.example`, `docker-compose.yml` (API service) and `env.validator.ts`.

---

## 23. Definition of done for the whole project

- Every API route has an access rule, and the route map is committed and current.
- Super admin, tenant admin and user flows work end to end in the browser, including invites, custom roles, tenant switching, app enable/disable, suspension, impersonation and audit viewing.
- Delegation and cascade rules are proven by tests.
- No legacy role checks remain.
- All existing and new test suites pass in CI from the root workflow.
- `docs/PROJECT_EXECUTION_MEMORY.md` lists every ACC task as `VERIFIED` with evidence; README and `.env.example` are updated.
- A new sub-application can be added by following `docs/ADDING_AN_APP.md` without changing the access core.