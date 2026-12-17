# Scraper test matrix

Maps fixtures and tests to phase gates. "Exists" means a file in the repo;
whether it passes is recorded in [STATUS.md](STATUS.md). Mandatory CI uses
local fixtures only; live sources are opt-in.

## Existing tests

| Test | Runs via | Covers | In CI? |
|---|---|---|---|
| `apps/worker/test/scraper-policy.test.cjs` | `corepack pnpm --filter @docconv/worker test` (part of `corepack pnpm test`) | Robots group selection, wildcards and escaped paths; robots fetched before pages; page cap; other origins excluded; challenge stop; per-domain slot shared across ports; formula-like titles kept literal in spreadsheets | When `@docconv/worker` is affected (Turbo `...[base]` filter in `platform-ci.yml`) |
| `apps/api/test/scraper-fixture.db.cjs` | `corepack pnpm test:scraper:db` (root) or `corepack pnpm --filter @docconv/api run test:scraper:db`, after `db:generate`, building `@docconv/api` and `@docconv/worker`, and migrating the test database. Needs `PLATFORM_DATABASE_TEST_URL`, `PLATFORM_REDIS_TEST_URL`, `PLATFORM_STORAGE_TEST_URL` (all on 127.0.0.1, enforced by the test) plus `PLATFORM_STORAGE_TEST_ACCESS_KEY` and `PLATFORM_STORAGE_TEST_SECRET_KEY`. Use a disposable database: the test leaves its users and workspaces behind | API and worker boot, policy gate (403 then accept), idempotent resubmit, atomic page and credit budget, insufficient-credit rejection, crawl completion, tenant isolation (list and export), signed download ≤300 s with correct content | Yes: `scraper-fixture` job in `.github/workflows/platform-ci.yml` (added 2026-12-16), with throwaway Postgres/Redis/MinIO pinned by digest and per-run masked credentials |
| `apps/worker/test/pdf-extractor.test.cjs`: fixed-position DOCX, exact-visual DOCX, PDF page images | `corepack pnpm --filter @docconv/worker test`. Needs Poppler (`pdftoppm`) and the pinned Python environment from `apps/worker/requirements-pdf2docx.txt` (Python ≥3.10), found via `PDF_FIXED_DOCX_PYTHON` / `PDF_OPS_PYTHON` / `PDF2DOCX_BIN` or `/opt/pdf2docx` in the worker image | Production PDF conversions (not scraper). Without the tools they skip with a reason; with `WORKER_REQUIRE_NATIVE_TOOLS=1` a missing tool fails the test | Yes, enforced: the `affected` job installs Poppler and the pinned venv and sets `WORKER_REQUIRE_NATIVE_TOOLS=1` (SD-017) |
| `packages/scraper-core/test/contracts.test.cjs` | `corepack pnpm --filter @docconv/scraper-core test` (part of `corepack pnpm test`) | Versioned request contract; strict objects reject tenant, user, role and limit fields; unsafe selectors, JSON paths and URLs rejected; field states; result and diagnostics shapes | When the package is affected (Turbo `...[base]` filter in `platform-ci.yml`) |
| `packages/scraper-core/test/registry.test.cjs` | same | Duplicate and invalid engines rejected; disabled and unavailable engines never selected; discovery by capability; health without internal detail; catalogue entries are data only, never registered | When the package is affected (Turbo `...[base]` filter in `platform-ci.yml`) |
| `packages/scraper-core/test/classify.test.cjs` | same | Deterministic classification and certainty; social hosts and subdomains need a connector (`connector-required`), operator-blocked platforms are restricted; content type outranks URL pattern; no network use (`fetch` replaced by a throwing stub) | When the package is affected (Turbo `...[base]` filter in `platform-ci.yml`) |
| `packages/scraper-core/test/planner.test.cjs` | same | Request validation, policy acceptance, restricted targets, `CONNECTOR_UNAVAILABLE` for social targets and selection of a test-only connector (never a generic engine), missing capabilities, budget clamping by trusted limits, engine preference and exclusion; enforced deadline (also against an engine that ignores its signal); caller cancellation vs timeout; the end of `executePlan` revokes network functions an engine still holds (`executionScoped`), even for an engine that ignores its signal | When the package is affected (Turbo `...[base]` filter in `platform-ci.yml`) |
| `packages/scraper-core/test/evidence-errors.test.cjs` | same | Evidence integrity and statuses; the 17 error codes, fixed safe messages and retry flags; legacy code mapping; URL redaction: userinfo, tokens, cookies and session ids, signed S3/GCS/CloudFront/Azure parameters, OAuth `code`/`state`, email and phone | When the package is affected (Turbo `...[base]` filter in `platform-ci.yml`) |
| `packages/scraper-core/test/boundary.test.cjs` | same | Compiled package uses only `zod` and its own files; no environment, fetch, XHR or WebSocket access | When the package is affected (Turbo `...[base]` filter in `platform-ci.yml`) |
| `packages/url-security/test/network-policy.test.cjs` | `corepack pnpm --filter @docconv/url-security test` | Loopback, private, link-local, metadata (169.254.169.254, 100.100.100.200, fd00:ec2::254), multicast and reserved addresses; encoded IP forms; internal hostnames; schemes, credentials, forbidden ports; DNS rebinding over the real transport (the loopback server sees no connection); every redirect revalidated; redirect loop; gzip bomb and oversize bodies; silent and dripping servers time out. Local servers only; no metadata service is contacted | When the package is affected (Turbo `...[base]` filter in `platform-ci.yml`) |
| `apps/worker/test/scraper-egress.test.cjs` | `corepack pnpm --filter @docconv/worker test` | The real egress service in process: token required; unsafe and encoded destinations return 422 and the local victim server sees no connection; rebinding; redirects passed back unfollowed; `Retry-After` passed through for 429 only; 413 for oversize pages | When the package is affected (Turbo `...[base]` filter in `platform-ci.yml`) |
| `apps/worker/test/scraper-engine.test.cjs` | same | PLAN K adapter over the real `crawl()`: exports byte-identical to the direct crawl; records and field evidence; 50-page cap; robots first; robots, challenge and 403 as restricted (401 page skipped as before); request, size and redirect budgets; host delay and tenant from trusted context; deadline and cancellation; social, disabled and unconfigured engines never fetch; health | When the package is affected (Turbo `...[base]` filter in `platform-ci.yml`) |
| `apps/worker/test/scraper-authorization.test.cjs` | `corepack pnpm --filter @docconv/worker test` | 401 on the start page or its redirect chain stops the job (`AUTHORIZATION_REQUIRED`, asked once); 401 on a discovered page skips it and its branch while other pages continue; repeated 401s stop further requests; 403 stops the crawl; no fallback to another engine or a browser; 429 with `Retry-After` (bounded retries, too-long waits refused, default wait, challenge never retried, robots.txt too); Retry-After parsing; deadline ends a waiting retry; a fetcher that ignores its signal starts and delivers nothing after the deadline; the deadline closes a real in-flight HTTP connection | When the package is affected (Turbo `...[base]` filter in `platform-ci.yml`) |
| `apps/worker/test/storefront-browser.test.cjs` | same; needs Chromium (`PUPPETEER_EXECUTABLE_PATH` or Puppeteer's browser) and is mandatory with `WORKER_REQUIRE_NATIVE_TOOLS=1` | **Real Chromium** through the existing storefront renderer: a page's script, stylesheet, iframes (including a decimal-IP host), fetch, no-cors fetch, XHR, WebSocket, EventSource, beacon, worker and prefetch requests to a loopback server cause no connection; the same-origin script still runs | When the package is affected (Turbo `...[base]` filter in `platform-ci.yml`) (CI passes the runner's Chrome, SD-026) |

The fixture test (`scraper-fixture.db.cjs`) was extended in Phase 01: a
social target is refused with 422 before anything is stored or charged; a
forbidden port and a 51-page request get 400; CSV and XLSX exports are checked;
a start page that answers 401 fails the job as `AUTHORIZATION_REQUIRED`, is requested once, has no export, and is charged once (a repeated submission is idempotent); the social refusal carries `code` and `error.message`; the worker logs one diagnostics record (engine `plan-k-crawler`, outcome,
correlation id) that contains neither the egress token, the JWT secret, the
storage secret nor page text.

To run the fixture test locally, start throwaway services on loopback ports
(do not reuse the dev stack: the test does not clean up), for example:

```sh
# Use the same pinned silo reference as docker-compose.yml (DECISIONS SD-016).
docker run -d --rm --name scraper-t-pg -e POSTGRES_USER=t -e POSTGRES_PASSWORD="$PG_PW" -e POSTGRES_DB=t -p 127.0.0.1:55432:5432 postgres:16-alpine
docker run -d --rm --name scraper-t-redis -p 127.0.0.1:56379:6379 redis:7-alpine
docker run -d --rm --name scraper-t-minio -e MINIO_ROOT_USER=t-admin -e MINIO_ROOT_PASSWORD="$MINIO_PW" -p 127.0.0.1:59000:9000 pgsty/silo:RELEASE.2026-12-07T07-00-00Z@sha256:03a0c8c46c8d171499b7a7765aaea4e868b1efa6c2706b792f863ceffcf3a293 server /data
DATABASE_URL="postgresql://t:$PG_PW@127.0.0.1:55432/t?schema=public" corepack pnpm db:migrate
PLATFORM_DATABASE_TEST_URL="postgresql://t:$PG_PW@127.0.0.1:55432/t?schema=public" \
PLATFORM_REDIS_TEST_URL=redis://127.0.0.1:56379 PLATFORM_STORAGE_TEST_URL=http://127.0.0.1:59000 \
PLATFORM_STORAGE_TEST_ACCESS_KEY=t-admin PLATFORM_STORAGE_TEST_SECRET_KEY="$MINIO_PW" \
corepack pnpm test:scraper:db
```

To run the worker PDF tests with the tools present, use the worker image
(the runtime image does not contain `tests/fixtures`, so mount it):

```sh
docker build --target runtime -t worker-local -f apps/worker/Dockerfile .
docker run --rm --network none -e WORKER_REQUIRE_NATIVE_TOOLS=1 -v "$PWD/tests:/app/tests:ro" \
  -w /app/apps/worker --entrypoint node worker-local --test test/pdf-extractor.test.cjs
```

## Planned fixtures by phase

| Phase | Fixture / test | Gate it proves |
|---|---|---|
| 01 | Malformed URL, URL credentials, private/loopback/link-local/IPv6-mapped targets, DNS rebinding, redirect to private host, forbidden port | Unsafe destinations blocked on every fetch path |
| 01 | Valid local fixture host on an explicit test allowlist | Valid target accepted; allowlist rejected in production config. **Met differently in Phase 01:** tests reach the fixture host through test-only stubs (a stub egress in the fixture test; a transport shim in the egress and network-policy tests). No allowlist was added to production code, so there is nothing to switch off in production. |
| 01 | Cancellation mid-request; byte and time limits | AbortSignal and budgets enforced |
| 02 | Static product page, misleading price fields, German locale, JSON-LD `@graph` with references | Exact field values; evidence locator replays raw value; no browser launched |
| 02 | Preview → export round trip | Exported CSV/JSON parses and matches preview |
| 03 | MASTER_PLAN §26 B5 table (10 browser fixtures) | Readiness, cleanup, no cross-job leakage, CAPTCHA stop |
| 04 | Cyclic pagination, sitemap index, duplicate URLs, crash during crawl | Terminates, no duplicate writes, resume from checkpoint |
| 04 | Simulated 401/403/429 with Retry-After | Stop or pause with the right reason code |
| 05 | Sale vs original price, wrong-variant JSON-LD, missing field, duplicate records | Conflict and missing states; nothing invented |
| 05 | Spreadsheet formula injection in extracted text | Neutralized in XLSX/CSV |
| 05 | Browser E2E: wizard → preview → job → evidence → export | MVP gate |
| 07–08 | Connector cursor, quota exhaustion, malformed archive, ZIP slip | Explicit states; zero paid calls |
| 09 | Text PDF vs scanned PDF, prompt injection in page text | Bounded parsing; AI output needs evidence |
| 10 | Overlapping schedule, missing observation | No duplicate run; no false change |
