# Phase 02 execution plan: static acquisition and multi-engine extraction

Owner brief: "Phase 02 — Advanced Static Scraping and Multi-Engine Extraction"
(2026-12-17). Master plan: §4, §5, §6, §11, §24 (E01, E05, E06, S01), §25
(screens A, C, E), §27, §28. Decisions: SD-027 onward.

## Baseline (verified 2026-12-17)

- Branch `feat/platform-core` at `679b8c8`, equal to `origin`, clean tree.
- Phase 01 `COMPLETE` (STATUS.md; Platform CI run 49967863743, 6/6 jobs).
- One registered engine: `plan-k-crawler` (complete-crawl engine).
- Phase 01 incident: two synthetic accounts in the owner's development
  database. **Documented** in STATUS.md, **not removed**: the owner has not
  answered the removal question. Phase 02 does not touch them.

## Existing architecture assessment

| Area | Today | Gap for Phase 02 |
|---|---|---|
| Engine contract | `ScraperEngine.execute(request, ctx)` fetches and interprets in one step (PLAN K) | No way to acquire once and let several extractors read the same response |
| Egress | `POST /page`, text body = URL; returns `{status, body (decoded as UTF-8), location, contentType, challenge, retryAfter}`; fixed 512 KiB | Legacy encodings are corrupted by the UTF-8 decode; no response headers; one fixed size |
| Crawler | `crawl()` with robots, 401/403/429/challenge rules (SD-024) | Reusable pieces (`robotsPermit`, `retryAfterMs`, challenge detection) |
| Parsing | `cheerio@1.2.0` in the worker (title and links only) | No field, structured-data, table or article extraction |
| Jobs | `scraper.jobs` (url, max_pages, status, error_code, page_count); exports `pages.{csv,json,xlsx}` | No extraction mode or field definitions; no result payload for a preview |
| UI | One page: policy gate, crawl form, job list, downloads | No extraction form, fields, preview or evidence |

## Reusable components

`@docconv/scraper-core` (contracts, registry, planner, `executionScoped`,
evidence helpers, errors, redaction); `@docconv/url-security` (`safeRequest`
inside the egress: DNS pinning, redirects off, decompression with byte
limits); the egress service and its token; `crawl.ts` robots parsing, 429
policy and challenge detection; `reserveScraperBandwidth` and
`reserveDomainSlot`; `@docconv/storage` and the `scraper/` prefix with its
24-hour lifecycle (SD-006); the job, credit, export and signed-download
flow; `crawlExports` formula neutralisation.

## Dependencies (§29)

No new third-party package. Everything below is already pinned in
`pnpm-lock.yaml`:

| Need | Choice | Why |
|---|---|---|
| HTML parsing and CSS selectors | `parse5@7` with `parse5-htmlparser2-tree-adapter` (scripting disabled) and `cheerio@1.2.0` through its `cheerio/slim` entry; `domhandler` for node types | Already in the lockfile; MIT; no DOM or script execution. The main `cheerio` entry imports the `undici` network client, so it is not used (SD-029) |
| Selector complexity limits | `css-what@6.2.2` (cheerio's own selector parser) | Parse once, count and reject before selecting |
| Character decoding | Node 22 `TextDecoder` with full ICU | Supports WHATWG legacy encodings (windows-1252, ISO-8859-x, Shift_JIS, EUC-JP, GBK, Big5, KOI8-R, …) without iconv |
| Main content | Own deterministic scorer on cheerio | Mozilla Readability needs a DOM implementation (jsdom or linkedom). Neither is in the lockfile; jsdom adds dozens of transitive packages and much more memory per page. The scorer follows Readability's published ideas (candidate containers, text and link density, negative class/id hints) and is tested on fixtures. Evaluation recorded as SD-030 |

## Proposed changes

1. **Contracts (scraper-core, SD-027).**
   - `PageArtifact`: id, requested and final URL, status, safe headers
     (allowlist), media type, charset and its source, retrieval time, byte
     length, decoded content, `sha256:` hash, acquisition engine, redirect
     chain, policy decision, usage.
   - Engine `stage`: `complete` (default; PLAN K), `acquisition`,
     `extraction`. New interfaces `AcquisitionEngine.acquire(target, ctx)` and
     `ExtractionEngine.extract(artifact, request, ctx)`. The registry keeps
     one namespace for ids and health; selection is by stage.
   - Field definitions gain `extract` (text, attribute, html, link, image,
     number, boolean) and `multiple`; schemas gain an optional
     `recordSelector` for repeated records. All remain declarative data.
   - Results gain `discoveredFields`, `rendering` (static diagnostics:
     `static-complete`, `static-partial`, `dynamic-recommended`,
     `unsupported`, `restricted`, `failed`, with signals) and `artifacts`.
   - Error code `TARGET_NOT_FOUND` (404, 410). Legacy codes
     `RESOURCE_NOT_FOUND`, `RESOURCE_GONE`, `UNSUPPORTED_CONTENT`,
     `UPSTREAM_UNAVAILABLE` (5xx after retries).
2. **Planner (scraper-core).** `extract`/`preview` mode → pipeline plan: one
   acquisition engine plus the extraction engines whose capabilities and
   media types match. `crawl` mode → unchanged (PLAN K). `executePipeline`
   applies the deadline, cancellation and capability revocation of SD-025 to
   every stage, acquires once, runs extractors on the same artifact with a
   cancellation check between them, validates evidence integrity, and builds
   diagnostics.
3. **Extraction engines (`packages/scraper-engines`, new, pure).**
   - `html-dom` (E05): custom fields, repeated records, links, images,
     tables, headings, forms (metadata only), main content, metadata.
   - `structured-data` (E06): JSON-LD (blocks, arrays, `@graph`, in-document
     `@id` references, no remote contexts), microdata, RDFa Lite, Open Graph,
     Twitter cards, embedded JSON (`application/json`, `__NEXT_DATA__`,
     `application/ld+json`) parsed with `JSON.parse` only, entity recognition
     for the 17 types in the brief, product and article candidates.
   - Field discovery: from structured entities, metadata, semantic HTML,
     label-value pairs, definition lists, tables and repeated structures,
     with reasons.
   - Static rendering diagnostics.
   - Shared limits: maximum document size, DOM nodes, records, field length,
     JSON size and nesting, table rows and columns, selector complexity;
     prototype-pollution-safe JSON handling (`__proto__`, `constructor`,
     `prototype` keys dropped; null-prototype objects).
4. **HTTP acquisition engine (`apps/worker/src/scraper/http-engine.ts`, E01).**
   Uses only the egress. Follows redirects itself, one validated hop at a
   time (egress revalidates every destination; each new URL is reclassified,
   so a redirect to a social or blocked host stops). Robots.txt per origin
   (cached per job). 401/403/404/410/429/5xx/challenge per §8. Content-type
   and bounded sniffing, charset detection (BOM, header, `<meta>`, XML
   declaration) and decoding. Budget across the whole redirect and retry
   chain (requests, bytes, redirects, deadline), per-host delay, bandwidth
   reservation.
5. **Egress protocol v2 (backward compatible, SD-028).** A JSON request body
   `{url, maxBytes}` (cap 2 MiB, only lowered) selects v2, which returns
   `bodyBase64`, `byteLength`, `headers` (allowlist: content-type,
   content-language, content-length, last-modified, etag, x-robots-tag), and
   separately the redirect `location` and, for 429 and 503, `retryAfter`. The text body
   keeps v1 behaviour for PLAN K and older workers. `set-cookie`,
   authorization and every other header are never returned.
6. **Jobs and API (SD-031, SD-032).** Migration adds `mode` (`crawl` default,
   `extract`), `request_json`, `outcome` and `purged_at` to `scraper.jobs`,
   with CHECK constraints and an index for the retention sweep. `POST /scraper/jobs`
   accepts optional `mode: 'extract'` with `maxPages: 1`, optional `fields`
   and `recordSelector`; credits and policy pre-checks unchanged (1 page).
   The worker stores `result.json` (records, evidence, diagnostics,
   discovered fields) and the artifact under the job's existing prefix and
   writes `pages.{json,csv,xlsx}` from the records, so the existing export
   endpoint and signed downloads serve them. One new read endpoint, `GET
   /scraper/jobs/:id/result`, returns the stored result for the job's own
   workspace (the browser cannot read storage directly). A worker sweep
   deletes stored objects after expiry and marks the job purged (SD-032).
7. **UI.** On the existing scraper page: a mode choice (crawl or extract
   page), optional field rows, and for an extraction job a preview of
   records, missing fields, evidence (method, locator, engine), discovered
   fields, tables and diagnostics; exports through the existing buttons.
   All values rendered as text (no HTML injection).

Non-goals: Playwright or any browser launch; browser sandbox changes;
pagination and crawl frontier; bulk; social connectors; OCR; AI; data fusion
and verification (Phase 05); visual builder; self-healing; Valkey; free-only
mode. Crawl mode and PLAN K stay as they are.

## Package and dependency boundaries

```
apps/web ──HTTP──> apps/api ──queue──> apps/worker
                       │                  ├─ http-engine (egress only) ──> scraper-egress ──> internet
                       │                  ├─ plan-k-engine (unchanged)
                       └── scraper-core <─┴─ scraper-engines (pure: cheerio)
```

`scraper-core`: zod only, no I/O (enforced by its boundary test).
`scraper-engines`: `cheerio/slim`, `parse5`, its htmlparser2 tree adapter,
`css-what`, `domhandler` and `scraper-core` only; no Node network, file
system, child process or environment access (new boundary test). Network
access exists only in the worker's egress client.

## Security requirements (§24)

Scripts are never executed (cheerio has no script engine; tests assert
inline scripts and event handlers have no effect). No remote JSON-LD context
is fetched (no network in the package; a test asserts `@context` URLs are
never requested). Embedded JSON goes through bounded `JSON.parse` only.
Selectors pass the Phase 01 character rules plus a complexity limit.
Oversized HTML or JSON is refused with `RESOURCE_LIMIT_EXCEEDED`. JSON
nesting is bounded and prototype pollution prevented. Previews render text
only. Spreadsheet exports neutralise formulas (existing rule, extended to
every field). No headers, cookies or credentials in artifacts, evidence or
logs. Discovered URLs are data; they are never fetched. Results and
artifacts are read only through tenant-scoped API queries. A cancelled or
timed-out run publishes nothing (SD-025).

## Implementation sequence

1. Contracts and pipeline abstraction (scraper-core) with tests.
2. `scraper-engines`: limits, safe JSON, charset and media type, then the
   HTML/DOM engine, the structured-data engine, metadata, article, tables,
   links and images, field discovery, rendering diagnostics, each with tests.
3. Egress v2 and the HTTP acquisition engine with tests (synthetic fetcher
   and the real egress).
4. Pipeline execution in the worker; migration; API extract mode and result
   endpoint; exports.
5. UI preview.
6. Gold fixtures and accuracy benchmark.
7. Full regression, fixture, worker image, real browser (isolated stack,
   web build target verified first), docs, report.

## Test strategy

| Suite | Location | Kind |
|---|---|---|
| Contracts and pipeline planning | `packages/scraper-core/test/pipeline.test.cjs` | unit |
| Engine units (each extractor, limits, encoding, safe JSON) | `packages/scraper-engines/test/*.test.cjs` | unit on local fixtures |
| Security (scripts, contexts, prototype pollution, nesting, size, selectors) | `packages/scraper-engines/test/security.test.cjs` | unit |
| Accuracy benchmark | `packages/scraper-engines/test/benchmark.test.cjs` with `test/fixtures/gold/` | gold comparison, 100% required |
| HTTP engine | `apps/worker/test/scraper-http-engine.test.cjs` | synthetic fetcher (status rules, retries, redirects, budgets, cancellation) and the real egress (encodings, unsafe redirect, oversize, headers allowlist) |
| Pipeline and worker | `apps/worker/test/scraper-pipeline.test.cjs` | one acquisition, several extractors, deadlines |
| Full stack | `apps/api/test/scraper-fixture.db.cjs`, extended | extract job, result endpoint, exports, credits, tenant isolation |
| Browser | scratch harness (isolated stack; refuses a web build not pointing at the test API) | UI preview end to end |

## Acceptance criteria

Section 32 of the brief: every listed capability works on the documented
fixtures, security and accuracy suites pass, the existing regression passes,
documentation matches the code; `COMPLETE` only after remote CI passes.

## Compatibility requirements

Crawl mode, PLAN K, its exports, error codes, credits, 50-page cap and the
egress v1 protocol are unchanged. Existing jobs get `mode = 'crawl'`. The new
API fields are optional. The web page keeps its current crawl flow.

## Rollback

Revert the Phase 02 commit. The migration only adds columns (`mode` with a
default, and nullable `request_json`, `outcome`, `purged_at`), constraints
and an index; the old code ignores them, so rollback needs no
down-migration. An older worker would process an extract-mode job created
meanwhile as a one-page crawl (it ignores `mode`); its exports expire within
24 hours, but an older worker does not run the retention sweep, so objects
stored after a rollback stay in storage as before Phase 02. The egress v1 protocol is untouched, so mixed versions work.

## Progress log

- 2026-12-17: Baseline verified; repository and documents inspected; plan written.
- 2026-12-17: Contracts, stages and pipeline in scraper-core; `@docconv/scraper-engines` (HTML and structured data); HTTP acquisition engine and egress v2; extract jobs, result endpoint, migration and retention sweep; web preview (checked against the product workspace pages; the author checked its own work, no separate reviewer was available).
- 2026-12-17: Tests and gold benchmark written (BENCHMARKS.md). They found and fixed: `author` treated as a secret key; empty selectors and the non-standard `<` combinator accepted; foreign JSON-LD vocabularies read as schema.org; limit-stopped runs reported as `success`; formula-like text read as a number; a bogus XPath and a shadowed variable in the browser driver.
- 2026-12-17: The full-stack fixture found that every new extract job was refused as a request-ID conflict (`jsonb` key order); fixed with an order-independent comparison and a unit test. The fixture's bandwidth limit was raised because each extract page reserves about 2.5 MiB (SD-033).
- 2026-12-17: Regression checks 1–9 pass (STATUS). Decisions SD-027 to SD-035 recorded. Stopped at the Phase 02 boundary; commit, push and CI wait for the owner.
- 2026-12-17: Final review (owner-authorized). One-fetch and the security boundaries re-checked. The retention sweep moved to `apps/worker/src/scraper/retention.ts`, so a failure on one job no longer stops the others and a job is marked purged only once its prefix is empty, with 5 new tests. The fixture also checks that an unexpired crawl job is left alone. SD-032 approved; SD-033 kept for Phase 02, with the Phase 04 accounting and free-only requirements in SD-036. Main-content method and future benchmark requirements added to BENCHMARKS.md. The empty Recent jobs heading is hidden, as on the commerce page. The two Phase 01 synthetic accounts were removed from the development database (STATUS). Full regression re-run.
- 2026-12-17: Committed `e019bf7`. CI run 50004404130 failed (a quadratic price check exceeded the time limit on the runner); fixed in `dc2956e`, together with a race in the fixture test. CI run 50006707672 passed all 6 jobs, and the secret scan passed. Phase 02 `COMPLETE`. Stopped at the Phase 02 boundary.
- 2026-12-17: Final verification. CI run 50008063613 passed all 6 jobs on `818dab5`. Added a nested-price engine test. Checked that the linear price filter equals the old one (2,013 pages), and ran two broken-sweep negative controls against the retention fixture (both failed as intended). Re-ran checks on the final code: 53/53 tasks, fixture and root tests pass.
