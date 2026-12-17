# Phase 01 execution plan: core architecture, engine contracts and security

Status values and evidence live in [STATUS.md](../STATUS.md). Decisions live
in [DECISIONS.md](../DECISIONS.md) (SD-018 onward are Phase 01 entries).

## Baseline (verified 2026-12-17)

- Branch: `feat/platform-core` at `2bfe015`, clean, level with `origin`.
- Phase 00: `COMPLETE`. Platform CI runs 49875309677 and 49877058211 passed.

## Existing architecture assessment

| Area | What exists (PLAN K) | Assessment |
|---|---|---|
| API | `apps/api/src/products/scraper/scraper.module.ts`: policy info/accept, start job (`class-validator` DTO, `validateHttpUrl`, idempotent `requestId`, metered credit reservation before queueing), list, signed export download | Works. Validation is DTO-only; there is no target classification. Every http(s) URL is accepted and charged, including social platforms, which the master plan says must never go through generic HTTP. |
| Worker | `apps/worker/src/scraper/worker.ts`: BullMQ job claims the row, calls `crawl()`, writes CSV/JSON/XLSX, records `errorCode` | Works. The engine is a function call. There is no engine abstraction, no evidence and no structured diagnostics. Error codes are free strings. |
| Crawl | `apps/worker/src/scraper/crawl.ts`: robots first, same-origin BFS, `requests < maxPages`, ≤4 robots redirects, challenge and 401/403/429 stop, per-host Redis slot | Sound. Limits are hard-coded or passed implicitly. |
| Egress | `apps/worker/src/scraper/egress.ts`: token-authenticated `/page`, `safeRequest` with `followRedirects: false`, 512 KiB cap, 8 s timeout, 4 concurrent | Sound. All failures collapse to HTTP 502, so the worker cannot tell an unsafe destination from an outage (`EGRESS_UNAVAILABLE`). |
| Network policy | `packages/url-security`: scheme, credential and hostname checks; `ipaddr.js` unicast-only (IPv6 limited to 2000::/3); DNS lookup validated **at connection time** (pinned); every redirect revalidated; header stripping across origins; wire and decoded byte limits; timeouts | Strong. Gap: no port policy, so cross-protocol requests to e.g. SMTP (25) on public hosts are possible. Tests exist for rebinding, redirect, limit and header cases, mostly with a mocked transport. |
| Browser | Only `apps/worker/src/storefront-renderer.ts` (Blog Studio storefronts, not the scraper): Puppeteer, every request intercepted and refetched through `safeRequest`, dead-end proxy for anything not intercepted (WebSockets), QUIC and non-proxied WebRTC off, service workers bypassed, request/byte caps, kill on abort, one browser per render | Good network containment. Gaps: `--no-sandbox`, no explicit download policy. See "Browser security architecture". |
| Shared types | `packages/shared-types`: no runtime dependencies; imported by web **client** components | Unsuitable for Zod schemas (they would enter client bundles through the barrel). |
| Logging | `@docconv/logging` (pino): path-based redaction (`authorization`, `cookie`, `token`, `secret` …); per-job context mixin adds `orgId`, `jobId` | Reuse. URL query strings are not redacted. |

## Reusable components

`@docconv/url-security` (the only network boundary), the egress service,
`crawl()`/`robotsPermit()`/`reserveDomainSlot()` unchanged, `crawlExports()`
unchanged, queue configuration and tenant fairness, metered credits in the API,
`@docconv/logging`, `scraperExportKey`, and the existing tests and the fixture
test.

## Proposed changes

1. **New package `@docconv/scraper-core`** (`packages/scraper-core`, SD-018).
   It is framework-free, its only runtime dependency is `zod@3.25.76` (already
   in the lockfile), and it does no I/O. It contains:
   - versioned Zod contracts;
   - the capability catalogue;
   - engine interface types and the `EngineRegistry`;
   - the planned-engine catalogue (E01–E15, S01–S12; never registered);
   - deterministic target classification;
   - access policy evaluation;
   - budget resolution;
   - the planner;
   - evidence helpers;
   - structured errors (including a mapping from the legacy `errorCode`
     values);
   - URL redaction for diagnostics.
2. **PLAN K adapter** `apps/worker/src/scraper/plan-k-engine.ts`: a real
   `ScraperEngine` wrapping `crawl()`. It enforces the resolved budget (requests,
   redirect chain, response bytes, duration, host delay), produces records and
   field evidence (retrieval time, content hash, selector), and maps failures to
   structured errors. The worker job goes: build `ExtractionRequest` from the
   stored row → plan → registry → adapter → existing exports and DB update, and
   logs one redacted diagnostics record.
3. **API pre-check:** before the credit reservation, the API assesses the target
   with the same classifier and access policy. Social-platform hosts are
   refused (`POLICY_RESTRICTED`, HTTP 422) instead of being charged and then
   denied. Nothing else about the endpoints changes.
4. **Network hardening:**
   - `url-security` rejects the WHATWG fetch "bad ports" (25, 22, 6665–6669, …;
     browsers refuse the same list), with a new code `FORBIDDEN_PORT`.
   - The egress reports policy blocks, timeouts and oversize responses as
     distinct statuses. The worker maps them to new specific codes and still
     treats any other failure as `EGRESS_UNAVAILABLE`.
5. **Tests** (below) and **documentation**.

Out of scope: new extraction engines, Playwright, pagination, a user cancel
API, DB schema changes, evidence persistence, changes to the web UI or the
credit system (Phases 02–05).

## Package and dependency boundaries

```
web ──(none in Phase 01)
api ──▶ @docconv/scraper-core ──▶ zod
worker ─▶ @docconv/scraper-core
worker ─▶ @docconv/url-security (egress), @docconv/shared-types
```

`scraper-core` must not import Node built-ins, NestJS, Prisma, BullMQ,
ioredis, Puppeteer or Playwright. A test enforces this by scanning its compiled
output. Engine implementations live in the app that owns their runtime
dependencies (`apps/worker`). Server identity, policy and admin limits are
TypeScript inputs built server-side. Request schemas are `.strict()`, so
`orgId`, `userId`, `roles` or `limits` in a request body are rejected.

## Security model

- **Trust:**
  - Request bodies are untrusted.
  - `JobContext` (tenant, user, roles, job id, correlation id) and admin
    limits come only from the authenticated principal, stored job rows and
    server configuration.
  - Page content is untrusted data and is never executed.
- **Network:**
  - Every scraper fetch goes worker → egress → `safeRequest`, with validation
    at connect time and DNS pinning.
  - Redirects are never followed by the egress. The crawler re-submits
    same-origin `Location` targets, which are validated again.
  - The new ports policy applies everywhere `url-security` is used.
- **No configuration as code:** fields accept enumerated types, bounded CSS
  selectors and a restricted JSON-path grammar only. There are no functions,
  scripts, templates or expressions.
- **Policy decisions are final:**
  - The planner never selects an unimplemented, disabled or unavailable engine.
  - Restricted, robots, challenge or authorization outcomes are
    non-retryable and produce no fallback.
- **Diagnostics:** correlation id, job id, engine and reason, classification,
  policy decision, duration, outcome, retryability and usage. URLs pass through
  `redactUrl` (no userinfo, sensitive query values replaced). Page bodies are
  never logged.

## Browser security architecture (requirements for Phase 03, not built now)

One adapter contract for Playwright and Puppeteer, with no engine types in the
universal interface. Requirements:

- a new isolated context per job, with tenant-bound session storage;
- policy checks on navigation, every subresource, iframes, WebSockets and
  downloads;
- redirect revalidation;
- execution deadlines with process kill on cancel;
- request, byte and action budgets;
- no filesystem access beyond a per-job temp dir;
- the Chromium sandbox on;
- container network egress only via the policy gateway;
- no fallback that bypasses access controls.

The existing Puppeteer renderer already meets the interception, proxy,
WebSocket, kill and budget items. It does **not** meet the sandbox and
download-policy items. Both are documented as gaps (SD-021) and are not
claimed as operational.

## Implementation sequence

1. Contracts.
2. Capabilities and registry.
3. Classification.
4. Policy and budget.
5. Planner.
6. Evidence and errors.
7. Redaction.
8. Ports policy and egress status codes.
9. PLAN K adapter and worker integration.
10. API pre-check.
11. Tests at each step.
12. Full regression and the full-stack fixture.
13. Documentation.
14. Acceptance report.

## Test strategy

| Suite | File | Kind |
|---|---|---|
| Contracts | `packages/scraper-core/test/contracts.test.cjs` | unit |
| Registry | `packages/scraper-core/test/registry.test.cjs` | unit |
| Classification and policy | `packages/scraper-core/test/classify.test.cjs` | unit |
| Planner and budgets | `packages/scraper-core/test/planner.test.cjs` | unit |
| Evidence, errors and redaction | `packages/scraper-core/test/evidence-errors.test.cjs` | unit |
| Package boundary | `packages/scraper-core/test/boundary.test.cjs` | static |
| Network policy | `packages/url-security/test/network-policy.test.cjs` | real local servers and real transport where the policy must stop the connection; mocked DNS only to stage rebinding |
| Egress | `apps/worker/test/scraper-egress.test.cjs` | real egress server; private and metadata targets blocked; the loopback fixture receives no connection |
| Adapter | `apps/worker/test/scraper-engine.test.cjs` | real `crawl()` with fixture responses: records, evidence, budgets, cancellation, error mapping, robots, challenge, page cap |
| Full stack | `apps/api/test/scraper-fixture.db.cjs`, extended | API and worker with Postgres, Redis and MinIO: existing assertions, plus a social target refused before any credit is used |

## Acceptance criteria

The Phase 01 gate items in the owner's brief (§25): every check passes,
`corepack pnpm test` is green, the fixture passes, CI is green after the owner
approves a push, and the docs match the code.

## Compatibility requirements

- The endpoints, DTOs, response shapes, job statuses, export formats and bytes,
  signed URL lifetime, credit amounts, the 50-page cap, robots, challenge and
  host-delay behaviour do not change.
- Existing `errorCode` values keep their meaning.
- New, more specific codes (`UNSAFE_DESTINATION`, `RESPONSE_TOO_LARGE`,
  `UPSTREAM_TIMEOUT`, `REQUEST_BUDGET_REACHED`, `REDIRECT_LIMIT`,
  `CRAWL_CANCELLED`, `TARGET_RESTRICTED`) are additive.

Deliberate behaviour changes:

1. Social-platform targets are refused before charging, with HTTP 422
   `CONNECTOR_UNAVAILABLE` (SD-019). They need a connector; they are not
   banned.
2. URLs on fetch-spec "bad ports" are refused (SD-020).
3. 401 on the start page fails the job as `AUTHORIZATION_REQUIRED` instead of
   completing with 0 pages; 401 on a discovered page also skips the paths below
   it (SD-024).
4. 429 waits for `Retry-After` within bounds and then fails as
   `SITE_RATE_LIMITED`, instead of failing at once as `SITE_ACCESS_DENIED`
   (SD-024).

## Final review (owner brief, 2026-12-17)

- **Authorization (SD-024):** implemented in `crawl.ts` (start page and its
  redirect chain, protected branches, bounded 429 retries); mapped in the
  adapter; tested in `scraper-authorization.test.cjs` and the fixture.
- **Social distinction (SD-019):** `connector-required` classification,
  `CONNECTOR_UNAVAILABLE`, `blockedPlatforms`; the five refusal reasons are
  separate codes.
- **Runtime enforcement (SD-025):** the mechanism is capability revocation.
  `executePlan` aborts the execution signal on every exit; network functions
  bound with `executionScoped` refuse to start, abort in flight, and discard
  late results. The adapter's egress client is bound to the engine's own
  signal, not the signal the crawler passes. The worker never publishes after
  its deadline, writes job state only for the run that owns it, and never
  touches credits.
- **Browser (SD-021, SD-026):** gaps unchanged and specified as Phase 03
  acceptance criteria; the current boundary is now proven with real Chromium,
  with a negative control.
- **UI compatibility:** the 422 body also carries `{ success: false, error:
  { code, message } }`, the shape the web client reads, so the page shows the
  reason. No web code changed.

## Rollback

Revert the Phase 01 commit. There is no migration, no stored-data change and no
queue payload change: jobs still carry `{ id, orgId }`, so old and new workers
can drain each other's queues. The egress status change is
backward-compatible, because an older worker treats any non-200 as
`EGRESS_UNAVAILABLE`.

## Progress log

- 2026-12-17: Baseline verified; repository inspected; plan written.
- 2026-12-17: Steps 1–7 done (`packages/scraper-core`, 30 tests).
- 2026-12-17: Step 8 done: forbidden ports in url-security; distinct egress statuses; 9 network-policy tests on local servers.
- 2026-12-17: Step 9 done: `plan-k-engine.ts` and worker integration; adapter and egress tests (14). Found during work: a deadline built on `AbortSignal.timeout` does not keep the process alive and was reported as a cancellation; replaced with a referenced timer and an explicit timeout check, with tests.
- 2026-12-17: Step 10 done: API pre-check; fixture test extended (restricted target, forbidden port, 51 pages, CSV/XLSX, diagnostics without secrets).
- 2026-12-17: Steps 11–13 done: full regression and docs (STATUS.md, gate evidence). Waiting for owner approval to commit and push; CI not yet run.
- 2026-12-17: Final review: SD-024 (401/403/429), SD-019 revised (connector-required), SD-025 (capability revocation, late-publication guard), SD-026 (real-Chromium test in the worker image and CI). New tests: `scraper-authorization.test.cjs` (11), `storefront-browser.test.cjs` (1), 3 more scraper-core tests; fixture extended (401 job, billing, 422 body).
- 2026-12-17: Real-browser UI regression passed (14 checks), after two earlier attempts reached the owner's development API through a stale web build (STATUS.md, incident). Full regression, fixture and worker image re-run after the final code change: all pass. Owner authorized commit and push; CI pending.
- 2026-12-17: Committed `15991a7` and pushed. The first CI run failed on a trailing blank line (`git diff --check`); fixed in `275a08b`. Platform CI run 49963392713 passed all 6 jobs. Phase 01 accepted (STATUS.md).
