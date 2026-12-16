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
| 01 | Valid local fixture host on an explicit test allowlist | Valid target accepted; allowlist rejected in production config |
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
