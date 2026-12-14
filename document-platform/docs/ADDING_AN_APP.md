# Adding a sub-application

1. Create `packages/app-registry/src/apps/<key>.ts` with the manifest. Choose permanent keys ([permission naming rules](MULTI_TENANT_ACCESS_PLAN.md#51-permission-key-rules)). Set `defaultEnabled`, `deploymentFlag`, `saasProductSlug`, `nav`, and `defaultFor` for member/viewer.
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

Export the manifest from the registry index. Apply the app migration through `corepack pnpm db:migrate`. Startup synchronizes the app and permissions with the catalog. For an app with `defaultEnabled: false`, a platform administrator can enable it from the workspace’s Apps tab. Use the same tenant filters even if row-level security is active.

Run these checks from `document-platform/` before opening the phase pull request.

```bash
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm build
UPDATE_ACCESS_ROUTE_MAP=true corepack pnpm --filter @docconv/api exec node --test test/access-route-coverage.test.cjs
corepack pnpm test
corepack pnpm test:integration
```
