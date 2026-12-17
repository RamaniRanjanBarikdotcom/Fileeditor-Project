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
| `packages/scraper-core/test/pipeline.test.cjs` (Phase 02) | `corepack pnpm --filter @docconv/scraper-core test` | Extract planning (acquisition plus extractors; crawl keeps PLAN K); one acquisition shared by every extractor; restricted acquisition final with no fallback; forged evidence and a throwing extractor give `partial` without leaking detail; extractors stopped by a limit give `partial`, or `failed` when all stopped; required fields; unsupported content; deadline and cancellation; artifacts from another engine or with unsafe headers refused; stage registration; declarative field definitions only | When `@docconv/scraper-core` is affected |
| `packages/scraper-engines/test/units.test.cjs`, `safe-json.test.cjs` (Phase 02) | `corepack pnpm --filter @docconv/scraper-engines test` | Content-type parsing; sniffing of the first 1,024 bytes; charset order (BOM, header, meta, XML declaration, UTF-8, windows-1252) and Shift_JIS / windows-1252 decoding; http(s)-only URLs without credentials; srcset, locale numbers (formula-like text is not a number), prices, booleans, dates; limits only narrowed; selector allowlist and bounds; document size and node limits; JSON size and depth limits, prototype-pollution keys dropped, sensitive keys redacted (`author` is not), JSON path grammar | When `@docconv/scraper-engines` is affected |
| `packages/scraper-engines/test/engines.test.cjs` (Phase 02) | same | One acquisition for both engines with artifact and hash on all evidence; every CSS read mode, collections, required and missing fields; invalid values kept raw; repeated records and `maxRecords`; rejected selectors; meta fields; links, images (lazy, srcset, picture), forms (no values), tables (spans, generated headers, bounds), headings; metadata conflicts; JSON-LD `@graph` references, malformed blocks, variant mismatch; publisher claims never verified; paywall exclusion; embedded state without secrets and without running scripts; rendering diagnostics; deterministic discovery and output; the layout-product heuristic counts nested price elements once (outermost) and reads several separate prices as a listing (final verification) | same |
| `packages/scraper-engines/test/security.test.cjs` (Phase 02) | same | Package boundary (no network, filesystem, process, `vm`, `eval` or `Function`; dependency allowlist); no script or handler runs; remote JSON-LD contexts never fetched; pollution, depth, size and block-count limits; `@graph` cycles; microdata `itemref` loops; sanitised HTML fragments; a 3,000-card page within bounds and under 15 s (0.3 s locally after the linear price check; 4.9 s before); node-limit failure without leaking content | same |
| `packages/scraper-engines/test/benchmark.test.cjs` (Phase 02) | same; report with `corepack pnpm --filter @docconv/scraper-engines benchmark` | Gold dataset of 12 local pages ([BENCHMARKS.md](BENCHMARKS.md)): exact values, record recall, no invented records, conflict states, article text, rendering assessment, evidence on every value | same |
| `apps/worker/test/scraper-http-engine.test.cjs` (Phase 02) | `corepack pnpm --filter @docconv/worker test` | HTTP acquisition through a synthetic egress: one robots and one page request; header allowlist; 401/403/451 restricted and never retried; a challenge served with 200 restricted; 404/410/4xx/204/empty outcomes; bounded 5xx, timeout, 503 and 429 retries; redirects classified per hop (social host never requested; unsafe schemes and credentials refused; loop limit; missing Location); robots.txt of a new origin checked first; byte budget shared across the redirect chain; request budget; Shift_JIS, meta charset, sniffed PDF and generic types; cancellation; egress refusal not retried | When `@docconv/worker` is affected |
| `apps/worker/test/scraper-extraction-exports.test.cjs` (Phase 02) | same | Formula neutralisation and the 32,000-character cell bound; conflict and invalid markers; CSV with every record and its group; XLSX sheets per group plus Evidence with no formula cells; JSON equals the result | same |
| `apps/worker/test/scraper-retention.test.cjs` (Phase 02 final review) | `corepack pnpm --filter @docconv/worker test` | Retention sweep (SD-032): only expired `complete` and old `failed` jobs are selected, never queued or running ones; only keys under the job's own prefix are deleted (other jobs, other workspaces, non-scraper files and a job whose id shares a prefix are untouched); a storage failure leaves the job unpurged without stopping the others, and the next sweep finishes it; listing is repeated across pages, and a job with objects left after the page limit is not marked purged; two concurrent sweeps purge each job once |
| `apps/api/test/scraper-extraction.test.cjs` (Phase 02) | `corepack pnpm --filter @docconv/api test` | Stored extraction options compare equal whatever key order Postgres returns; only declarative options and fields accepted (unknown options, more than 50 fields, `extract: script`, attribute without a name, non-grammar JSON paths, unknown sources, a record selector without fields are refused with 400) | When `@docconv/api` is affected |

The fixture test (`scraper-fixture.db.cjs`) was extended in Phase 01: a
social target is refused with 422 before anything is stored or charged; a
forbidden port and a 51-page request get 400; CSV and XLSX exports are checked;
a start page that answers 401 fails the job as `AUTHORIZATION_REQUIRED`, is requested once, has no export, and is charged once (a repeated submission is idempotent); the social refusal carries `code` and `error.message`; the worker logs one diagnostics record (engine `plan-k-crawler`, outcome,
correlation id) that contains neither the egress token, the JWT secret, the
storage secret nor page text.

Phase 02 adds an extract job to the same test. The fake egress answers protocol v2. Invalid
extract requests (more than one page, extraction options on a crawl, an
executable read mode, unknown options, an unknown mode) get 400 and no charge;
a reused request ID with different options gets 409; the job costs one
credit, completes as `partial` with the missing required field reported, and
asked the egress only for robots.txt and the page. Another workspace gets 404
for its result; crawl jobs have no result; evidence names the artifact and its
hash; the CSV neutralises formula text; the job list omits the stored request;
a challenge page served with 200 fails as `BOT_CHALLENGE`. After the job is
expired, the retention sweep deletes every stored object under its prefix,
sets `purged_at`, and the result and exports return 404. An expired crawl job
is purged the same way, while an unexpired crawl job keeps its objects, stays
unpurged and still serves its export. The test waits, with a bound, for
`purged_at` (the sweep sets it only after the prefix is empty) and then
requires the prefix to be empty. Two broken sweeps were run as negative
controls: marking jobs purged without deleting fails "expired crawl exports
are deleted", and a storage failure on every deletion fails "the retention
sweep ran". Logs contain no page text.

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
| 02 | Static product page, misleading price fields, German locale, JSON-LD `@graph` with references | Exact field values; evidence locator replays raw value; no browser launched. **Met in Phase 02:** gold pages and `engines.test.cjs`; locale numbers in `units.test.cjs`; no engine can launch a browser (`security.test.cjs` boundary) |
| 02 | Preview → export round trip | Exported CSV/JSON parses and matches preview. **Met in Phase 02:** `scraper-extraction-exports.test.cjs`, the full-stack fixture and the real-browser check (STATUS) |
| 03 | MASTER_PLAN §26 B5 table (10 browser fixtures) | Readiness, cleanup, no cross-job leakage, CAPTCHA stop |
| 04 | Cyclic pagination, sitemap index, duplicate URLs, crash during crawl | Terminates, no duplicate writes, resume from checkpoint |
| 04 | Simulated 401/403/429 with Retry-After | Stop or pause with the right reason code |
| 05 | Sale vs original price, wrong-variant JSON-LD, missing field, duplicate records | Conflict and missing states; nothing invented |
| 05 | Spreadsheet formula injection in extracted text | Neutralized in XLSX/CSV |
| 05 | Browser E2E: wizard → preview → job → evidence → export | MVP gate |
| 07–08 | Connector cursor, quota exhaustion, malformed archive, ZIP slip | Explicit states; zero paid calls |
| 09 | Text PDF vs scanned PDF, prompt injection in page text | Bounded parsing; AI output needs evidence |
| 10 | Overlapping schedule, missing observation | No duplicate run; no false change |
