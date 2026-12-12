# Contributing to AppToolkitLab

Run commands from `document-platform/` with Node 22 and Corepack available.
Install dependencies with `corepack pnpm install --frozen-lockfile`, then run
`corepack pnpm db:generate`. Develop against disposable local data. The regular
checks are `corepack pnpm lint`, `corepack pnpm typecheck`,
`corepack pnpm test` and `corepack pnpm build`.

## Add a free tool

1. Find the tool definition types in `packages/tool-registry/src/index.ts`.
   Add one definition with a unique slug, operation, input and output formats,
   category, execution mode and public metadata. Include task-specific FAQs
   and a canonical path for the landing page.
2. Implement its operation in the appropriate adapter or browser-processing
   module. Apply existing upload, file-validation and anonymous quota paths.
   Declare the flag and safe default when adding a new product capability.
3. Write execution tests for accepted inputs, invalid uploads and route
   registration. Verify the local production route with
   `node scripts/test-platform-tool-routes.mjs http://127.0.0.1:5173`.
4. Verify the menu, sitemap and workspace launcher derive the new entry from
   the registry. Run the regular checks before committing.

## Add a paid product

1. Define the product manifest and its `<product>.access` entitlement, routes,
   queues and false-by-default feature flag.
2. Put the Nest module under `apps/api/src/products/<product>/`. Register it
   conditionally in the app composition. Use `@docconv/platform-sdk` for
   identity, grants, metering, credits, notifications and audit.
3. Put new tenant data in its own schema with indexed `org_id` columns and
   scoped queries. Grant a dedicated login role and test denied cross-tenant
   access. Use additive migrations and local fixture data.
4. Register product plans and entitlements in the platform schema. Keep prices
   in plan records and use the platform's sandbox billing adapters.
5. Register queues with `packages/shared-types/src/product-queues.ts` and
   enable only the matching worker targets. Pass the organization ID in jobs
   and apply idempotency, retries and per-tenant fairness.
6. Test default-off startup, authorization, two-tenant isolation, usage
   accounting and queue recovery. Run the regular checks before committing.

## Affected CI and deployment images

Match CI locally with
`corepack pnpm exec turbo run lint typecheck test build --filter='...[origin/main]'`.
The root workflow builds SHA-tagged container images for affected deployable
workspace apps. Build the same tags locally with these commands.

```sh
export PLATFORM_IMAGE_SHA="$(git rev-parse HEAD)"
docker build --target api-runtime -t "apptoolkitlab/api:$PLATFORM_IMAGE_SHA" -f apps/api/Dockerfile .
docker build --target blog-runtime -t "apptoolkitlab/blog-studio-api:$PLATFORM_IMAGE_SHA" -f apps/api/Dockerfile .
docker build --target runtime -t "apptoolkitlab/web:$PLATFORM_IMAGE_SHA" -f apps/web/Dockerfile .
docker build --target runtime -t "apptoolkitlab/worker:$PLATFORM_IMAGE_SHA" -f apps/worker/Dockerfile .
```

Use `docker-compose.core.yml`, `docker-compose.workers.yml` and
`docker-compose.scraper.yml` for the distinct targets. Each target expects
managed infrastructure addresses and credentials through its runtime env file.
Use `docker compose -f docker-compose.core.yml config --quiet` to verify local
configuration before startup. The core and workers use the established
deployment network and dependency addresses. The optional standalone Blog
Studio proxy requires `--build-arg BLOG_STUDIO_API_URL=http://blog-studio-api:4203`
for the web image and FEATURE_BLOG_STUDIO_EXTERNAL=true in the core runtime.
Scraper deployment activates with the product implementation in Phase K.

Repository owners configure required status checks for Renovate's CI-gated
patch updates. Gitleaks already runs in CI and can be enabled locally with
`lefthook install`.
