# Platform restructuring progress

Branch `feat/platform-core` starts at `72ebb8e` on the verified hardening branch.
`PROGRESS.md` records all eight P0 prerequisites as DONE. Existing workspace
edits are included in local baseline checks and excluded from plan commits.

## Baseline

| Check | Before | After |
| --- | --- | --- |
| Frozen pnpm install | Passed | Passed in workspace and clean branch snapshot |
| Typecheck | Passed | Passed |
| Lint | Passed | Passed |
| Test | 182 passed, two Poppler skips | 241 clean-checkout passes, 12 fixture passes and both host-skipped Poppler cases passed in Docker |
| Build | Passed | Passed |

Web build baseline is 3,836,605 bytes across generated static JavaScript chunks.
The existing local API started in 2.76 seconds and reported 184.3 MiB of
container memory at idle. With 5 warmups and 25 successful sequential samples
per route, p95 measured 6.89 ms for `/health/live`, 6.33 ms for
`/feature-flags`, 12.47 ms for `/tools`, 8.01 ms for `/tools/categories`,
and 8.86 ms for `/products`. Requests were spaced below the API throttle.

## Task register

| Task | Status | Commit | Tests | Notes |
| --- | --- | --- | --- | --- |
| A1 Current inventory | DONE | f5a1efb | Manifest, module and model coverage assertions | 16 workspaces, 24 modules, 78 models and 200 environment names. |
| A2 Architecture and ADRs | DONE | ec91be7 | ADR link assertions | Target architecture and six ADRs. All four checks passed. |
| B1 Platform SDK | DONE | e8bf41e | Tenant authentication, usage rollover and idempotency, credits, Nest metadata and 402 mapping | SDK contracts and in-memory implementation. All four checks passed. |
| B2 API boundaries | DONE | dc0e694 | Core-only Nest bootstrap and product import boundary | Dedicated product modules; disabled product routes, providers, and queues are omitted. The first check exposed the legacy blog subscription controller; conditional registration passed the repeat. |
| C1 Prisma multi-schema | DONE | 9a8d795 | Prisma generation, additive SQL test, fresh and adopted local Postgres paths | 78 existing model mappings stay in public. Prisma db push omits empty schemas, so adoption leaves the SQL-only migration pending for deploy. All four checks passed on the repeat. |
| C2 Schema roles | DONE | fb32c2a | PostgreSQL denies commerce writes to platform subscriptions, allows commerce writes and read-only organization view | Seven isolated roles and opt-in connection URLs. Existing public repositories use the legacy connection until their approved cutover. All four checks and local migrations passed. |
| C3 Tenant scoping and database hygiene | DONE | 90d089c | Scope helper and wrong-tenant write tests, database trigger and isolation tests | Tenant IDs and indexes for inherited records, query scoping for existing product paths, and pool sizing. Cross-tenant scheduler and recovery scans are operational. All four checks and local migrations passed. |
| D1 Organizations | DONE | aae5eef | Personal workspace signup, organization role changes and revocation, feature-flag defaults | Existing organization billing and signup flows preserved. JWT validation now uses current membership. The checkout exposes the team flag and has no invite routes. All four checks passed. |
| D2 SSO | DONE | 0ad5add | HTTP login through Docs and Invoicing, parent cookie flags, rotation and replay | Shared cookie scope is opt-in through FEATURE_PLATFORM_SSO. Verified on loopback with synthetic hostnames. All four checks passed. |
| D3 Anonymous claim | DONE | ef6cbf4 | Signed browser cookie, signup claim, stable worker output path, concurrent local Postgres claims | FEATURE_ANONYMOUS_CLAIM is opt-in. It tracks new jobs through their existing expiry and gives the signed-in browser a retry endpoint. IP-HMAC quota stays in place. All four checks and both migration paths passed. |
| E1 Entitlements and usage | DONE | f2d025e | Bundle and override, concurrent hard limit, idempotency and conflicts, UTC rollover, credit balance, fresh and adopted SQL | Platform models, free seed on signup, materialized grants, Redis cache rotation, and opt-in SDK runtime. All four checks passed. |
| E2 Plan checks | DONE | 25769cc | Tool capability and denied access, configured upload amounts, legacy allowances, fresh and adopted SQL | Replaced runtime eligibility checks and backfilled persisted capabilities. See the call-site list below. All four checks passed. |
| E3 Credits | DONE | e66b33b | Unit costs, optional operation, debit idempotency key, OCR debit before dispatch, fresh and adopted migrations | FEATURE_PLATFORM_CREDITS gates Blog Studio generation, images, scrape attempts and explicit logged-in OCR. Page quotes match the PDF count. OCR transport recovery skips unpaid jobs. Automatic fallback OCR retains its legacy behavior. All four checks passed. |
| F1 Billing providers | DONE | fabf3b6 | Regional routing, signature verification, sandbox enforcement, hosted URL and cancellation | Unified provider adapters reuse existing clients. Stripe portal and Razorpay subscription link retain their provider-specific capabilities. All four checks passed. |
| F2 Billing webhooks | DONE | a759aa6 | Real Stripe signature verification and synthetic local ingestion, duplication, stale events, upgrade, downgrade, cycle-end cancel, failed payment grace, audit | Durable provider-event and digest deduplication, async delivery, transactional subscription and entitlement updates, audit rows and idempotent notification. All four checks and both local migration paths passed. |
| F3 Self-serve billing | DONE | ee42cab | Public table-driven regional pricing, checkout authorization and retries, fresh and adopted migrations | Removed hard-coded subscription amounts, enabled org-scoped checkout, Stripe portal and Razorpay hosted links. All four checks passed with fake providers. Hosted Razorpay lifecycle review is NEEDS HUMAN. |
| G1 Registry | DONE | 52c060a | Manifest validation and 50 production-build HTTP routes | The registry drives tool navigation, the workspace launcher, sitemap and pricing labels. All four checks passed. |
| H1 Queue ownership | DONE | ecea435 | Queue address, configuration defaults and bounds, full workspace matrix | FEATURE_PRODUCT_QUEUES switches API and worker to product Redis prefixes. Legacy names remain available with the flag off while operators drain older deployments. |
| H2 Fairness | DONE | ec9c84e | 1,000-job burst in Redis, peak tenant occupancy of one, paid-priority ordering | Quiet tenant completed in 172 ms with a 5,000 ms wait budget. FEATURE_QUEUE_FAIRNESS enables Redis slot leases and entitlement priority for product jobs. All four checks passed on the repeat. |
| H3 Worker deployment | DONE | 941fd19 | Selector tests plus live single-queue Docs and Blog storefront starts | WORKER_QUEUES scopes workers and recovery to configured workloads. No document-engine probes in storefront-only mode. All four checks passed. |
| J Product extraction | DONE | 549601a | Core-only route boot, standalone Blog Studio HTTP boot, synthetic core export credential forwarding | Extracted deployable app and optional API routing. Matched core-only local median startup fell from 659 to 551 ms and idle RSS from 262.9 to 185.1 MiB. All four checks passed. |
| I Free tools | DONE | 3924970 | 50 production routes, browser PDF page processing, anonymous cache isolation, Lighthouse 12.8.2 | PDF to Images, PDF to Markdown and Grayscale PDF prefer browser processing behind FEATURE_BROWSER_FIRST_TOOLS. Anonymous cache is opt-in and scoped to the signed browser. Lighthouse on `/tools/merge-pdf` scored 90 mobile and 99 desktop; LCP was 3.63 s mobile and 0.78 s desktop. All four checks passed. |
| N Observability and cost guards | DONE | 8df7dfb | Log context isolation, protected live metrics, atomic Redis budgets and 80%/100% alerts. All four checks passed. | Adds opt-in OTLP logs, per-product measurements, service health probes and capped managed text, embeddings and images. Shared bandwidth reservation is ready for Phase K. Cost estimates require operator validation for each deployed model. |
| M Admin and support | DONE | 83a59be | Admin authorization, audit attribution, local HTTP support view and disable, stable retry transport ID, both migration paths. All four checks passed. | Opt-in portal exposes plan, usage and jobs, audited support preview and actions, and global queue and subscription views. Retry covers failed document jobs with a retained source and authorized credits. |
| O CI/CD and contributing | DONE | 356377b | 52 affected Turbo tasks, four images and non-root runtime checks, three Compose configs. All four workspace checks passed. | Active root GitHub workflow selects SHA-tagged image builds. Pinned stages, deployment targets, Renovate patches and contribution guidance are in place. Hosted CI and repository settings require the owner. |
| P Performance | DONE | 3a0ba09 | Matched HTTP sample, populated Prisma query counts and cursor continuation, output spool tests, analyzer reports, both migration paths | Public read caches, five indexes, primary catalog and tenant list cursors, and text staging behind flags. Legacy secondary lists retain their established results. The bundle and idle RSS increased in this measurement. |
| K Scraper | DONE | de7c402 | Policy, shared host rate limit, page cap, challenges, export formats and synthetic HTTP/Redis/Postgres/S3 flow | The dedicated worker requires signed egress access and atomically reserves page usage and credits. Cross-workspace export access is denied. All four checks and fresh/adopted migrations passed. |
| L1 Commerce storage | DONE | a9e070e | Fresh and adopted Postgres, partition routing with commerce_app, cross-schema denial, and plan retention archiving | Additive commerce tables, UTC monthly partitions and R2 storage paths. Archive markers are durable. Removing existing partitions is NEEDS HUMAN. All four checks passed. |
| L2 Commerce credentials and privacy | DONE | 8447e37 | Per-object keys, tenant/object binding, tamper rejection, dedicated key checks and buyer-data allowlist | AES-256-GCM credential envelopes and a dedicated private bucket. The draft data policy and marketplace approval are NEEDS HUMAN. All four checks passed. |
| L3 Commerce sync | DONE | 1e6a8de | Synthetic API/worker/storage flow, incremental cursor replay, live Redis cooldown and 429 retry, tenant isolation, explicit confirmation and audit, dead-letter routing | Separate queues and connector interface, durable sync and confirmation records, recovery and tenant-scoped records. Real marketplace connectors require approval. All four checks and fresh/adopted migrations passed. |

## E2 entitlement call sites

- Docs execution evaluates the tool's `required_entitlement` in
  `tools.service.ts` and `anonymous-tools.service.ts`.
- Docs multipart, pasted content, file defaults and URL capture use upload
  capabilities in `tier-upload.interceptor.ts`, `files.controller.ts`,
  `files.service.ts`, `conversions.service.ts`, and shared `upload-limits.ts`.
- Blog Studio reservation and dashboard allowance use `blog.generations.monthly`
  and `blog.credits.monthly` in `blog-usage.service.ts`.
- Invoice checkout uses a configured positive price in
  `saas-subscriptions.service.ts` and invoice settings. The invoice dashboard
  shows its upgrade link based on the metered invoice allowance.
- Remaining tier metadata identifies the legacy default seed row and labels
  the plan in existing API responses. Legacy checkout still compares IDs to
  prevent a second subscription to an already active plan.

## Local query observations

C3 used `pg_stat_statements` in the disposable Postgres instance. Each query
ran 25 times with a limit of 50. The product collection contained 500
synthetic rows. The other three queries sampled empty tables.

| Tenant list shape ordered by creation time | Mean execution |
| --- | --- |
| Blog collection products | 0.0114 ms |
| Conversions | 0.0049 ms |
| Blog documents | 0.0046 ms |
| Invoice documents | 0.0045 ms |

## Phase P measurements

Before and after use the same native Node process, disposable Postgres and
Redis, 5 warmups and 25 sequential GETs per route. The top-level fixture
tables were empty for this latency sample. A separate populated catalog test
verified a single aggregate for tool counts and three batched statements for
products, prices and releases. The final page-load audit follows separately.

| Metric | Before Phase P | After Phase P |
| --- | --- | --- |
| /health/live p95 | 4.74 ms | 2.72 ms |
| /feature-flags p95 | 5.05 ms | 3.52 ms |
| /tools p95 | 7.79 ms | 8.93 ms |
| /tools/categories p95 | 10.10 ms | 6.66 ms |
| /products p95 | 8.11 ms | 6.12 ms |
| API idle RSS | 231.0 MiB | 237.6 MiB |
| Web generated static JS | 4,065,048 bytes | 4,067,409 bytes |

Webpack reports were generated for client, edge and Node bundles with
`ANALYZE=true corepack pnpm --filter web build`. PDF.js and Monaco load on
the relevant routes. Workspace Tiptap now loads with the rich-text editor.
Gotenberg reuses its managed renderers. Storefront Chromium remains isolated
per request. Structured binary validation still uses bounded buffers.

## Final verification

All 30 planned tasks have task commits. No task remains TODO, IN PROGRESS or
BLOCKED. The acceptance review corrected workspace scoping on Docs file
reads, signed downloads and deletion. It also corrected scoped admin guard
order and core-only readiness, preserved the four log context fields,
expanded cursor coverage and repaired clean-checkout dependencies in the
SSO and worker PDF tests.

| Acceptance area | Verification |
| --- | --- |
| A and B | Inventory and ADRs reviewed. SDK contract tests, import boundaries, standalone Blog Studio and disabled-product startup passed. |
| C and D | Both migration paths passed. Commerce-role writes to platform subscriptions were denied. Workspace scoping, shared sign-in, token rotation and anonymous claims passed. |
| E and F | Bundle grants, temporary overrides, usage atomicity and rollover, credit debits, signed webhook ordering, payment grace and hosted checkout contracts passed with test providers. |
| G and H | All 50 tool routes returned HTTP 200. Queue assignment and priority passed. The quiet workspace completed in 188 ms during a 1,000-job burst against a 5-second budget. |
| J and I | Standalone Blog Studio boot and export forwarding passed. Browser processing and cache isolation passed. Final Merge PDF Lighthouse 12.8.2 scored 92 mobile and 99 desktop with 3.33 s and 0.74 s LCP. |
| N and M | Structured context, protected metrics, readiness, 80% and 100% alerts, and admin role enforcement passed. Audited preview and disabled workspace rejection passed. |
| O and P | 53 affected Turbo tasks and the three Compose manifest checks passed. Four images built and ran as non-root during Phase O. Webpack analyzer reports and populated catalog query and cursor tests passed. |
| K and L | Robots, host limits, page caps, challenges, signed exports, atomic crawl metering and tenant denial passed. Commerce partitioning, credential envelopes, data minimization, incremental sync, live Redis cooldown, confirmed writes and dead-letter routing passed. |

The final clean-checkout pass used a frozen install and passed typecheck, lint,
test and build after correcting the review findings. It passed all 12
dedicated fixture tests against disposable loopback services. The host skipped
two Poppler tests. Both passed in the six-test PDF extractor suite under
Docker. The repeated verification produced no additional failures.

### Final measurements

| Metric | Matched pre-Phase-P sample | Final branch sample |
| --- | --- | --- |
| /health/live p95 | 4.74 ms | 4.93 ms |
| /feature-flags p95 | 5.05 ms | 3.98 ms |
| /tools p95 | 7.79 ms | 7.85 ms |
| /tools/categories p95 | 10.10 ms | 5.79 ms |
| /products p95 | 8.11 ms | 5.90 ms |
| API idle RSS | 231.0 MiB | 232.2 MiB |
| Generated web static JS | 4,065,048 bytes | 4,083,358 bytes |

The original branch baseline bundle was 3,836,605 bytes. The original API
baseline ran in Docker, and the matched sample above ran natively against
disposable fixtures. The separate core-only extraction comparison measured
659 to 551 ms median startup and 262.9 to 185.1 MiB idle RSS.

### Remaining risks and compatibility

- The final web bundle is 6.4% larger than the original baseline. API p95
  observations use a small local sample with mostly empty catalog tables.
- Cursor coverage extends the record collection paths. Whole-selection
  reports, finite metadata responses and legacy clients retain their existing
  response shapes.
- Automatic fallback OCR uses legacy accounting. Explicit logged-in OCR
  uses the opt-in credit ledger. Managed AI cost guards depend on conservative
  price caps for each deployed model.
- Billing, Scraper and Commerce were verified with local fixtures or sandbox
  contracts. Hosted Razorpay behavior, real marketplace accounts, legal
  policies, production networks and production configuration require review.

## NEEDS HUMAN

| Item | Status | Action |
| --- | --- | --- |
| Existing table relocation | NEEDS HUMAN | Review [the 78 mappings and maintenance commands](docs/SCHEMA-MIGRATION-PLAN.md), approve a backup and schedule the window. |
| Non-local migrations | NEEDS HUMAN | The release operator verifies the approved target and backup, then runs `DATABASE_URL="$REVIEWED_DATABASE_URL" corepack pnpm db:migrate` from `document-platform/`. |
| Live billing, production DNS and cookies | NEEDS HUMAN | Validate billing in sandbox. For approved HTTPS sibling hosts set `FEATURE_PLATFORM_SSO=true AUTH_COOKIE_DOMAIN=.apptoolkitlab.com COOKIE_SECURE=true` in the server environment, add each exact origin to `CORS_ORIGIN`, then restart the approved deployment. |
| Billing sandbox accounts and hosted UI | NEEDS HUMAN | Use the local read and Stripe listener commands in [the sandbox runbook](docs/BILLING-SANDBOX.md). Confirm checkout, payment method updates, invoices and cancellation in both provider accounts before publication. |
| Repository publishing and history | NEEDS HUMAN | Publish the reviewed feature branch with `git push -u origin feat/platform-core` when ready. The owner handles protected-branch settings, required checks, and any history decision. |
| Scraper policy and egress activation | NEEDS HUMAN | Approve and publish the [draft policy and isolated deployment runbook](docs/SCRAPER-POLICY-DRAFT.md). Set `SCRAPER_APPROVED_POLICY_VERSION=public-crawl-v1` only after approval. |
| Commerce archive removal | NEEDS HUMAN | Review archived object coverage using the exact [partition and archive commands](docs/COMMERCE-STORAGE.md). Approve a maintenance window before removing an existing partition. |
| Customer data, marketplace accounts and policy | NEEDS HUMAN | Review each marketplace data protection policy and approve the [commerce data policy draft](docs/COMMERCE-DATA-POLICY.md). Use fixtures and fake providers until the owner approves production use. |
