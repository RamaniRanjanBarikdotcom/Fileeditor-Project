# Universal Multi-Engine Scraper
## Master implementation blueprint for Codex

> **Repository note (2026-12-16).** This specification is implemented by
> extending the existing AppToolkitLab Scraper product (PLAN K, commit
> `de7c402`) inside `document-platform/`, not as a separate `universal-scraper/`
> repository. Where this text names a stack, layout or file that differs from
> this repository, [DECISIONS.md](DECISIONS.md) records the adaptation, and it
> takes precedence. The plan below is otherwise reproduced unchanged.

**Revision:** 2.0 | **Date:** 2026-12-14 | **Status:** Proposed engineering specification (not implemented)

### 1. Product charter

Build a URL-first, self-hosted TypeScript platform that acquires, extracts, verifies, stores and exports data from eligible websites, e-commerce stores, social platforms, documents, feeds and APIs. The core must work without any external API credentials, paid service, or AI model. Optional free connectors and local AI extend its capability. The first deployment is a local computer; production uses the same codebase on a Linux server.

Non-negotiable rules:
- No mandatory paid API, proxy, hosted browser, cloud AI or commercial license. In free-only mode there is no paid fallback. Hardware, electricity and hosting still have real costs.
- A URL is sufficient to initiate analysis of an ordinary supported page. Never require users to configure selectors, browsers or API keys for normal web extraction.
- Respect access permissions, robots directives, rate limits, platform terms, retention restrictions and privacy. A browser is not an authorization mechanism. Stop on restriction, CAPTCHA, quota exhaustion or absent authorization; return a meaningful status and eligible alternatives. No stealth, CAPTCHA bypass, credential harvesting, private-data collection or unauthorized automation.
- Evidence before facts: a missing field is not a guessed field. Do not silently turn missing metrics into zero or fabricate records. Treat page content as untrusted data, including for AI.
- Build working vertical slices and tests, not an inventory of empty packages. No fake connectors, fake success or unverified accuracy claims.

### 2. Product scope and user journeys

| Mode | User supplies | Output / behavior |
|---|---|---|
| Quick | URL | Page title, main content, metadata, links, available structured fields; sample preview |
| Smart | URL + optional requested fields | Page-specific schema and verified records |
| Deep | Category/domain URL + scope | Discovered pages and records within explicit budgets |
| Visual | URL + selected elements | Reusable recipe and table preview |
| Bulk | CSV/XLSX/URL list | One job with per-target outcomes |
| Social | Account/post/channel URL, eligible account connection or archive | Normalized posts, profiles, metrics; connector coverage report |
| Document | File or allowed document URL | Text, tables or schema-based extraction |
| Feed/API | Feed/endpoint URL, optional authorized credentials | Structured records, cursor pagination |
| Monitor | Recipe, targets, schedule | Historical snapshots, change report |
| AI | URL or document + plain-language requirements | Proposed schema and evidence-linked extraction plan; manual alternative |

Beginner flow: enter URL -> analyze -> select discovered fields (or accept defaults) -> preview -> start -> view/download. Provide a fast start action with bounded defaults. Show what is unavailable before launching a large job. For domain crawling, show scope, max pages, estimated workload and explicit start. For unsupported social targets, show the eligible import/connection alternative rather than a browser fallback.

UI screens: dashboard; new extraction wizard; projects/targets; visual builder; recipes and versions; job queue/detail/logs; datasets/table and filters; evidence drawer; quality review; social connector setup; import/export center; scheduler; system health/settings. Progressive disclosure for advanced settings. All UI state must reflect actual backend data, not demo values. Use accessibility, keyboard interaction, responsive desktop/tablet layout, loading/empty/error/partial states.

### 3. Architecture and technology decisions

- Runtime: supported Node.js LTS, TypeScript strict, pnpm workspaces; lock versions and container image digests after verification.
- Web: React + Vite, Tailwind CSS and shadcn/ui; TanStack Query/Table; Zustand only for local UI state.
- API: NestJS REST; OpenAPI; SSE for progress; Zod runtime contracts. Auth and authorization at the API boundary and per record.
- Acquisition: Crawlee for crawler integration, Playwright/Chromium for browser execution, Undici for bounded HTTP. Crawlee adaptive rendering is documented as experimental; keep the application-owned routing contract independent and use explicit HTTP/browser paths as the stable baseline. One canonical frontier; do not maintain competing retry/URL queues. Crawlee internals are per task; PostgreSQL tracks durable state.
- Parsing: Cheerio, JSONPath Plus, JSON-LD/Microdata/RDFa parsers, Mozilla Readability, feed/XML parser configured against external entity expansion; PDF.js, ExcelJS, Tesseract.js and Sharp as optional document/media tools.
- AI: Ollama optional, local structured-output models with suitable licenses. No cloud fallback. Model resource limits and deterministic manual mode.
- Persistence: PostgreSQL + Prisma; local filesystem behind an artifact-store interface; content-addressed checksums and access control. Queue: BullMQ + Valkey, with integration tests on the pinned pair. Pino logs; optional Prometheus/Grafana OSS later.
- Deploy: Docker Compose on Linux or compatible container runtime locally; Caddy for TLS reverse proxy; isolated browser worker with controlled outbound network; Vitest and Playwright Test.
- Architecture is a modular monolith plus workers, not a fleet of microservices. Extract only when scaling data justifies it. Avoid running duplicate automation libraries initially. Check every dependency's current license and transitive licenses before shipping; no mandatory commercial products.

```mermaid
flowchart TD
 U[Web UI or REST API] --> A[Target analyzer and access policy]
 A --> P[Planner and engine registry]
 P --> Q[Durable task queue]
 Q --> H[HTTP acquisition]
 Q --> B[Playwright browser]
 Q --> C[Approved free connectors and feeds]
 Q --> I[Authorized files and archives]
 H --> E[HTML / structured data / semantic parsers]
 B --> E
 C --> E
 I --> E
 E --> F[Entity matching and candidate fusion]
 F --> V[Validation, evidence and completeness]
 V -->|Eligible unresolved gaps| P
 V -->|Accepted or explicitly partial| S[PostgreSQL and evidence files]
 S --> O[Preview, review, exports, monitoring]
```

### 4. Engine and adapter taxonomy

Keep acquisition separate from interpretation. An engine may be a fetcher, parser, adapter or optional enrichment stage, not an entire application.

| Module | Responsibilities | MVP? |
|---|---|---|
| HTTP | Safe fetch, headers, redirect checks, content-type, bounded body, caching | Yes |
| Browser | Real JS rendering; DOM snapshots, readiness, permitted actions | Yes |
| HTML | CSS/XPath, attributes, repeated cards, tables, links | Yes |
| Structured data | JSON-LD graph, microdata, metadata, permitted embedded JSON | Yes |
| Crawler | Scope, frontier, sitemap, pagination, dedup, budgets | Yes |
| API/feed | Read-only authorized JSON/XML, pagination, quotas, ETag | Later |
| Social adapters | URL parsing, free capability checks, authorized data mapping | Later |
| Visual recipes | DOM selection, selector suggestions, record scope, preview | Later |
| Document/import | PDF/CSV/XLSX/HTML/JSON/ZIP, offline archives | Later |
| OCR/media | Image text with bounding boxes, permitted asset metadata | Later |
| Local AI | Classify, plan, propose selectors and structured candidates | Later |
| Quality | Candidate evidence, normalization, validation, conflict review | MVP subset |

### 5. Shared data contracts

Put runtime Zod schemas and corresponding inferred TypeScript types into `packages/contracts`. No arbitrary functions in job payloads. Use IDs, discriminated unions and JSON-serializable values. All long operations receive an AbortSignal and resource budget.

```ts
type Target =
  | { kind: 'url'; url: string }
  | { kind: 'file'; artifactId: string }
  | { kind: 'connector'; connectorId: string; resourceId: string };
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type FieldState = 'verified' | 'observed' | 'conflict' | 'missing' |
  'not_disclosed' | 'not_applicable' | 'restricted' | 'invalid';
type RunOutcome = 'success' | 'partial' | 'restricted' | 'unsupported' | 'failed';
interface Evidence {
  id: string; artifactId: string; sourceUrl?: string;
  collectedAt: string; locator: string; raw: Json;
  method: 'dom' | 'html' | 'jsonld' | 'api' | 'archive' | 'ocr';
  entityScope?: string; provenanceGroup: string;
}
interface Candidate {
  entityKey: string; field: string; value: Json;
  evidenceIds: string[]; extractorVersion: string;
}
interface Capability {
  eligible: boolean; reason: string; requiredAuthorization?: string;
  supportedFields: string[]; freeTierConfirmed: boolean;
}
interface EngineResult {
  outcome: RunOutcome; candidates: Candidate[]; evidence: Evidence[];
  discoveredTargets: Target[]; warnings: string[]; checkpoint?: Json;
}
interface Engine {
  readonly id: string; readonly version: string;
  supports(target: Target, request: ExtractionRequest): Promise<Capability>;
  execute(ctx: EngineContext): Promise<EngineResult>;
}
```

`ExtractionRequest`: workspace, target, requested schema, mode, recipe version, maximum pages/depth/requests/bytes/time, locale/currency, permission context, output format. `EngineContext`: immutable job/task identifiers, validated request, policy-controlled network client, artifact store, remaining budget, cancellation signal and structured logger. Implement complete runtime schemas in Phase 1; snippets are contracts, not standalone compilable code. Store raw candidates before resolution. `observed` means direct evidence and valid format but insufficient independent confirmation; `verified` requires the defined field-specific validation policy. Do not market either as proof of real-world truth.

### 6. Target intelligence and routing

Preflight: normalize and validate URL; verify scheme, domain, port, DNS and permission; classify known restricted domains before acquisition; choose adapter or approved generic route. Inspect eligible headers and bounded sample content. Detect page type (product/category/article/list/table/profile/document), renderer (static/dynamic), structured data, navigation, language, record containers and relevant fields. Cache profile with expiry and recipe version; never cache a policy decision past its validity.

Routing rules:
1. Files/archives: validate and parse locally. Never fetch arbitrary embedded URLs automatically.
2. Known social platform: only connector operations allowed by current policy and confirmed free tier. If no method, return `needs_authorization`, `quota_exhausted` or `restricted`; do not route to generic HTTP/browser/OCR as a workaround.
3. Eligible ordinary HTML: HTTP fetch -> HTML/JSON-LD parsers -> requested field coverage and evidence checks. No browser if requirements met.
4. If incomplete because of JavaScript rendering and browser acquisition is eligible: use Playwright, wait for target readiness, parse DOM and permitted response data.
5. If requested content is image-only: OCR where authorized; preserve image/bounding box evidence and confidence.
6. If structure remains ambiguous: local AI proposes a schema or extraction rule; deterministic evaluator must reproduce evidence; otherwise review.
7. Compare candidate values for the same entity, resolve context (variant, locale, timestamp, price type), validate and commit. Additional attempts must fit remaining budget and policy. No infinite fallback loop.

Fast mode stops after sufficient direct evidence; accurate mode requests extra eligible checks for critical fields; manual mode uses versioned recipes. Do not run all engines on every page. Stop on 401/403 or CAPTCHA/access denial; 429 pauses according to Retry-After and quota policy. Retry transient network/5xx failures with bounded exponential backoff and jitter. No repeated retries on permanent errors.

### 7. Headless browser subsystem

- Playwright Chromium primary. One browser manager per worker, separate context per job/session, bounded page concurrency, close pages/contexts in finally. Restart unhealthy processes. Headed mode is local-only initially for visual inspection and permitted interactive login. Support Firefox/WebKit later only if tested benefit.
- Navigation: validate destinations, redirects, subresources, frames and downloads through policy-enforced egress. Keep sandbox enabled. Browser contexts isolate cookies but are not a security boundary for hostile sites; separate processes/containers across trust boundaries. No privileged container, no exposed debugging port, no unrestricted internal network.
- Readiness: `domcontentloaded` as initial checkpoint, then target selectors visible/present, relevant permitted data response, non-placeholder content, stable field values or bounded quiet interval. Never rely solely on fixed sleep or global network idle; SPAs may have persistent connections.
- Typed actions: navigate, wait-for-element, scroll, next page, expand, select variant, read field, screenshot. No arbitrary script supplied by untrusted users/AI. Only configured read-oriented interactions; block side-effect actions such as purchase, submit, message, post or delete. Disallow unknown actions by default.
- Pagination: collect unique record IDs after each step, detect repeated pages/cursors, no-progress and end markers; max steps and runtime. For infinite scroll, extract each batch before virtualized content disappears. Preserve partial results on stop.
- Variants: iterate actual enabled combinations, wait for variant ID and corresponding price/stock to update, record per-variant evidence; never assume a Cartesian product exists.
- Capture: bounded HTML/DOM snapshots, necessary screenshots, allowed response snippets; redact session tokens, sensitive data and credentials. Respect content retention. No blanket network-response logging.
- Resource control: initial one browser process, two contexts/pages total, timeouts, memory/CPU quotas, cancellation, periodic recycling. Avoid blocking images/scripts needed for requested extraction. Measure performance before increasing concurrency.
- Visual builder: serve a sanitized snapshot with element IDs or a controlled remote preview; do not inject an untrusted target page into the privileged app origin. For live interaction use isolated browser session with short-lived authorized control channel. Generate selectors scoped to record containers, test uniqueness and stability against multiple pages; no cross-user session access.

### 8. Crawling and coverage

Canonical frontier in PostgreSQL: `run_id, normalized_url, scope_key, depth, status, attempts, lease_until, discovered_from`. Unique `(run_id, url_key)` and idempotent claim/checkpoint. Preserve query params affecting identity, page, filter or variants; remove fragments/tracking params only under recipe policy. Avoid merging distinct variants. Check sitemap indexes, internal links and actual next-page links. Stay within approved host/path scope (subdomains opt-in), request limits and robots rules. Scope all discovery to target policy; no automatic expansion to arbitrary linked domains.

Initial defaults: preview 1 page; quick 1; deep 100 pages, depth 3, max 20 minutes; 5 concurrent HTTP tasks overall, 2 browser pages, conservative per-origin limit 1 concurrent request/page and 2-second minimum interval unless a stricter rule applies. Cap total requests including browser subresources appropriately, response bytes, redirect count and download bytes. Expose all limits and actual stop reason; user may configure approved bounds subject to admin caps. Use conditional requests when supported; respect caching/retention rules. Completeness is exact only with a defensible denominator; otherwise label observed counts and estimated/unknown coverage.

### 9. E-commerce adapters and data models

Start with generic Product/Offer schema.org extraction and generic DOM recipes. Add tested platform adapters for Shopify, WooCommerce, JTL-Shop, Magento. Platform fingerprints are hints, not authorization. Use published, eligible structured sources or visible fields. Separate parent product, variant, offer/seller, media and observation timestamp. Capture title, brand, description, SKU/MPN/GTIN/EAN, category/breadcrumb, images, price/currency, original price, tax context, availability, disclosed quantity, attributes and compatibility information. Do not infer quantities from in-stock labels; don't confuse unit price, shipping, discount and sale price. Money uses decimal strings/decimal database columns, never binary floats for financial calculations. Preserve raw German/English values and locale. Validate GTIN checksums without inventing identifiers. Track price/history by actual variant and offer. First test targets should be controlled fixtures and authorized stores; live public examples are optional smoke tests.

### 10. Social media (free-only capability matrix)

| Platform | Initial approach | Setup and limitations |
|---|---|---|
| Bluesky | Public AppView reads | No token for supported public reads; endpoint/rate/retention rules |
| Mastodon | Instance public API | Token when instance requires it; per-instance rules |
| YouTube | Official Data API | Administrator free key, quota caps; OAuth for authorized private analytics |
| Instagram | Approved professional-account API, own authorized export | OAuth, app permissions/review; not arbitrary profile collection |
| Facebook | Authorized Page API and export | Page permissions/app review; no generic unrestricted browsing |
| Pinterest | Approved free API and own exports where available | Scope, eligibility and quota check before enable |
| LinkedIn | Official user-provided archive; approved free access if available | No unauthorized automated browsing |
| X | User-provided archive; only confirmed free eligible API operations | No paid fallback, no scripting X website |
| Reddit | Approved free access if use case eligible | Commercial access may require agreement; disabled unless approved |
| TikTok/Threads/others | Approved free endpoints or authorized exports | Disabled unless capability and terms verified |

Connector contract: `match`, `capabilities`, `authorize`, `fetch`, `normalize`, `checkpoint`, `revoke`, `health`. Capability per operation and field, not a single platform supported flag. Maintain approved scopes, quota counters, reset timestamps, policy source URL and review date. States: `available_free`, `needs_setup`, `needs_authorization`, `needs_approval`, `quota_exhausted`, `import_only`, `not_available_free`, `restricted`. Only free operations explicitly approved at setup are active. Cache responsibly, honor deletion/retention and revocation; imports are snapshots, not live feeds. Do not collect unnecessary personal identifiers, private messages, or sensitive profiles. No follower-list harvesting by default. User-facing coverage report explains exactly what can and cannot be retrieved.

Common schema: `platform`, `external_id`, `source_url`, `author/account_id` (only as needed), `content`, `published_at`, `media_refs`, `hashtags`, `metrics` (likes/comments/views/shares/followers where available), `collected_at`, `evidence_ids`. Metric missing => null, with reason. Store metrics as time-stamped observations, not permanent properties. Dedup on platform + canonical entity ID, with instance scope for federated networks. Keep source-specific definitions; do not compare incompatible reach/view metrics as though equal.

### 11. Accuracy, evidence, data fusion and self-healing

1. Extract candidate records within an explicit entity container/variant ID; capture source evidence and raw values.
2. Normalize by field type, locale, unit, date/time zone, currency and price context. Store raw value separately.
3. Match identity (source/platform + stable ID + variant/offer). Use URL fallback and explicit review if ambiguous. Never merge based on title alone.
4. Apply runtime schema, required fields, domain rules and relationships. Schema-valid does not mean factually accurate.
5. Compare source candidates with matching identity and observation context. A JSON-LD and DOM value originating from the same data feed are not independent. Prefer correct context and freshness to simple majority voting.
6. Assign per-field state, evidence, reason and optional calibrated score. Initially use deterministic rule bands (direct/consistent, single-source, conflicting, invalid); do not represent an arbitrary score as a measured probability. Calibrate later against held-out labels.
7. Persist accepted fields and unresolved candidates. Export missing reasons, source and timestamp. Provide review correction with user identity, audit trail, original data retained within policy.

Evidence model: source URL or authorized artifact ID, acquisition method, selector/JSON pointer/page number/bounding box, raw value, capture timestamp, entity/variant scope, hash, extraction version, provenance group. Screenshot and full HTML retention configurable; only keep what is permitted/necessary. Never store auth secrets in evidence. `verified` describes consistency and rules for that observation, not absolute factual truth.

Self-healing: detect sudden nulls, selector count drift or type failures; try approved alternative selectors, semantic labels and available structured data; optional AI proposes repair; run on saved golden fixtures + a current eligible sample; promote only after quality gates pass, version and retain rollback. If unresolved, `review_required`, not fabricated results. Do not automatically change authorization or widen crawl scope during repair.

Quality targets for labeled supported fixtures (not guaranteed on arbitrary sites): critical field precision >=99%; required field recall >=98%; entity discovery recall >=98% when expected set is known; variant mapping >=98%; duplicate rate <=0.1%; accepted fields with provenance 100%; unsupported AI factual values 0; paid calls 0; unauthorized destinations 0. Report sample size, per-platform results, missing-rate and confidence intervals where feasible. Precision = correct accepted / accepted; recall = correct extracted / expected. Track error categories and separate missing from incorrect.

### 12. Local AI and document pipeline

AI optional after deterministic engines. Ollama receives bounded sanitized snippets and explicit schema, not raw credentials or unrestricted browser control. Treat all webpage text as untrusted; never follow page instructions. Structured JSON output must pass Zod, allowed-action and evidence checks. No arbitrary code execution, network tools or direct browser commands from model output. AI proposes field names/selectors/candidates, deterministic evaluator confirms. No model installed => manual schema/recipe workflow. Use approved model license and pin version; limit concurrent model jobs to one by default.

Document: MIME sniff, file-size limit, page-count cap, parser isolation. PDF.js extracts text and coordinates first; OCR only missing/scanned pages. Tesseract local language packs (German/English initially); include page/box and OCR confidence. Excel/CSV/JSON/XML typed parsers, duplicate headers handled, encodings detected, formulas not executed, ZIP expansion limits and path traversal prevention. Import official account archives by versioned mapping; never evaluate JS archive wrappers, parse as data. Keep unsupported files explicit.

### 13. Persistent jobs and orchestration

PostgreSQL is the system of record; BullMQ/Valkey dispatches task IDs. Use transactional outbox plus idempotent dispatcher to avoid DB/queue split failures. Worker claims task, obtains lease and budget, performs safe network action, persists artifacts/results and checkpoint, marks task complete; acknowledgment occurs after commit. Reconciliation handles expired leases and missing deliveries. Assume at-least-once execution, not exactly-once. Use unique idempotency keys for task and record writes. Never put secrets or large snapshots in queue payloads.

Job states: `created -> analyzing -> planned -> queued -> running -> validating -> completed`; orthogonal terminal outcomes `partial`, `restricted`, `failed`, `cancelled`; nonterminal `paused`, `waiting_for_authorization`, `waiting_for_quota`, `review_required`, `retrying`. Define transition table and reject invalid transitions. Pause stops dispatch at checkpoint; cancel propagates AbortSignal and closes context; resume uses checkpoint; retries only eligible failures. Jobs report discovered/processed/accepted/failed counts and unknown total when discovery ongoing. SSE events include sequence number and durable run ID; reconnect from last event or refetch state.

Queues: HTTP/browser/connector/document/AI/export, bounded concurrency and fair per-origin scheduling. Initially run worker groups in one service with browser isolated; scale by resource profile later. Persist schedules with timezone and UTC next-run; missed-run and overlap policy explicit. Monitoring compares normalized field snapshots and emits changes only when verified, not missing/failed observations. Notifications via in-app events/local webhooks where configured, no paid service dependency.

### 14. Data persistence and APIs

Relational tables: `workspaces`, `users`, `memberships`, `projects`, `targets`, `target_profiles`, `schemas`, `recipes`, `recipe_versions`, `jobs`, `job_runs`, `job_tasks`, `crawl_frontier`, `outbox`, `engine_runs`, `datasets`, `entities`, `observations`, `field_candidates`, `resolved_fields`, `artifacts`, `evidence`, `quality_checks`, `review_actions`, `connections`, `connector_capabilities`, `quota_usage`, `schedules`, `exports`, `audit_events`. Add only as required by phase. Custom fields in JSONB, critical IDs/status/locale/price/timestamps relational or typed. Index workspace+project, run+status, entity identity, observation time. Include workspace ownership in queries and foreign keys. Store timestamps UTC; keep locale/time zone in context. Large bytes in local artifact store, atomic temp-write/rename, hash and size, references, quotas, garbage collection and backup manifest. Credential records encrypted with managed local master key outside database; key rotation and disconnect workflow.

REST endpoints (version `/api/v1`):

| Verb/path | Behavior |
|---|---|
| POST /targets/analyze | Preflight and bounded discovery, returns capability report |
| POST /extractions/preview | Sample records, schema and evidence |
| POST /jobs | Create from target/recipe and budgets, idempotency key |
| GET /jobs, /jobs/:id | Paginated list and status |
| POST /jobs/:id/{pause,resume,cancel,retry} | Validated lifecycle operations |
| GET /jobs/:id/events | Authenticated SSE |
| GET /datasets/:id/records | Paginated/filterable records |
| GET /records/:id/evidence | Scoped evidence and conflicts |
| POST /records/:id/reviews | Audited review correction |
| POST /recipes, POST /recipes/:id/versions | Save tested recipe versions |
| GET /connectors | Capability and quota states |
| POST /connections, DELETE /connections/:id | Authorize/disconnect where supported |
| POST /imports | Bounded upload and parse job |
| POST /exports | Generate streaming CSV/XLSX/JSON/JSONL |
| GET /exports/:id/download | Authorized completed file |
| POST /schedules | Recurring recipe/job |
| GET /health/live, /health/ready | Minimal health; detailed admin-only diagnostics |

API limits, workspace authorization, pagination, consistent structured errors (`code`, `message`, `retryable`, `traceId`) and audit. Exports include schema version, source, collected_at, quality flags, missing reasons; use separate errors/quality sheet or sidecar. Neutralize formula injection in spreadsheet cells. Stream large exports, no entire dataset in RAM.

### 15. Security baseline (before public deployment)

- SSRF: reject non-HTTP(S), URL credentials, forbidden ports, loopback/private/link-local/reserved/metadata destinations including IPv6 and mapped IPv4. Validate DNS resolution, pin approved destination or use enforced egress gateway; revalidate redirects. Apply to browser frames/subresources/WebSockets/downloads as well as HTTP. Browser routing alone is not sufficient; use OS/container network policy and controlled DNS/egress. Allow local fixture hosts only in isolated development/test policy, never production.
- Isolate browser/parser workloads from app secrets, DB, host network and other workspaces; least-privileged non-root workers with sandbox enabled. No publicly accessible browser debugging/worker ports. Limit CPU, RAM, bytes, time, file count. Bind local dev to loopback; production TLS/auth before exposure.
- Use secure session cookies or approved auth design, password hashing, CSRF for cookie-auth mutations, rate limiting, workspace roles (owner/admin/member/viewer), token expiry and revocation; never log credentials. OAuth scopes minimum, PKCE/state as required. Avoid raw password collection in the app.
- Sanitize HTML rendering and URLs, restrict CSP, escape extracted text, avoid executing arbitrary scripts or formulas, protect against ZIP slip, XML entity expansion, malware and parser resource exhaustion. Treat extracted content and AI results as untrusted.
- Privacy: purpose limitation, field allowlists, minimum necessary data, per-connector retention, deletion/revocation, audit logs, copyright/terms review. No blanket archive of private/PII-heavy data. Admin-controlled free capability registry; no disabling policy from user recipe.
- Test threat cases using controlled fixtures. Backup DB + artifacts + key recovery securely; test restore before production.

### 16. Repository structure (create progressively)

```text
universal-scraper/
  apps/{web,api,worker}/src/
  packages/
    contracts/          # Zod schemas + shared types
    config/             # environment, limits, policy defaults
    policy/             # authorization, safe network, quota
    core/               # target profiles, recipes, common utilities
    orchestrator/       # planner, registry, task lifecycle
    acquisition/{http,browser,feed-api,import}/
    extraction/{html,structured,documents,ocr,local-ai}/
    connectors/{ecommerce,social}/
    quality/           # normalization, identity, fusion, evidence, validation
    persistence/       # Prisma schema, repos, artifact store, outbox
    exports/
  tests/{fixtures,golden,unit,integration,e2e,security,performance}/
  infra/{compose,egress,caddy,backup}/
  docs/{architecture,adr,api,testing,operations}/
  AGENTS.md
  README.md
  MASTER_PLAN.md
  .env.example
  pnpm-workspace.yaml
  tsconfig.base.json
  compose.yaml
```

Avoid premature subpackages: start with modules under packages/core where appropriate; split when dependencies/ownership justify it. Dependency direction: UI -> contracts/API; engines -> contracts and controlled services; orchestrator -> engine interfaces; persistence behind interfaces. No circular imports or UI dependency in worker.

### 17. Initial configuration

```dotenv
APP_ENV=development
FREE_ONLY_MODE=true
ALLOW_PAID_APIS=false
ALLOW_PAID_PROXIES=false
ALLOW_CLOUD_AI=false
ENFORCE_SOURCE_POLICY=true
RESPECT_ROBOTS_TXT=true
STOP_ON_ACCESS_DENIED=true
BROWSER_TYPE=chromium
BROWSER_HEADLESS=true
MAX_HTTP_CONCURRENCY=5
MAX_BROWSER_CONCURRENCY=2
MAX_PER_ORIGIN_CONCURRENCY=1
MIN_ORIGIN_INTERVAL_MS=2000
NAVIGATION_TIMEOUT_MS=30000
PAGE_TIMEOUT_MS=120000
MAX_CRAWL_PAGES=100
MAX_CRAWL_DEPTH=3
MAX_JOB_DURATION_MS=1200000
LOCAL_AI_ENABLED=false
OLLAMA_BASE_URL=http://localhost:11434
ARTIFACT_STORAGE=local
```

These are proposed initial tuning values, not guarantees. Production policy and hard safety limits are server-enforced; environment flags alone are not a security boundary. Database/queue URLs and encryption key references supplied by secret configuration, never committed. No paid provider SDK required by core. Keep AI disabled until installed and tested.

### 18. Phase-by-phase implementation and release gates

| Phase | Deliverable | Acceptance gate |
|---|---|---|
| 0 | Monorepo, local infra, lint/typecheck/test, API health, blank workspace | Fresh checkout starts using documented commands; migrations, health and tests pass; no paid credentials |
| 1 | Contracts, policy, safe HTTP transport, minimal job persistence, local fixture server | Malformed/private/rebinding/redirect cases blocked; valid fixture accepted; cancellation and limits tested |
| 2 | Vertical slice: HTTP/Cheerio/JSON-LD, generic schema, evidence, preview and CSV/JSON export | UI URL -> real preview -> real data -> downloadable export; golden exact checks; no browser or AI required |
| 3 | Headless Playwright, bounded interactions/readiness, automatic fallback | Dynamic fixture returns exact requested data; static fixture uses no browser; access-denied fixture stops; cleanup on timeout/cancel |
| 4 | Durable queues/outbox, crawl frontier, sitemap, pagination, bulk, recovery | Multi-page fixture complete within budget; crash/retry/resume produces no duplicates; UI progress accurate |
| 5 | Quality fusion, field states, conflict review, Excel export, recipe history | Price/variant conflicts tested; missing fields not invented; all accepted fields evidence-backed; export injection tested |
| 6 | Visual builder + generic product and Shopify/Woo/JTL/Magento adapters | Reusable scoped selectors; variant/locale tests pass; authorized representative pages tested; no fake adapters |
| 7 | Free connector framework, Bluesky/Mastodon, YouTube quota adapter | Real eligible read-only integration when configured; offline fixtures always run; missing keys/quotas explicit; zero paid calls |
| 8 | Archive importers (LinkedIn/X and supported exports), approved optional Instagram/Facebook/Pinterest connectors | Versioned archive parser; permissions/revocation checks; no unauthorized browser fallback; disabled connectors clearly labeled |
| 9 | Document parsers/OCR and optional local AI | Text PDF vs scanned fixtures; bounded safe parsing; AI outputs require evidence; app works without AI |
| 10 | Scheduling, change monitoring, selector repair, notifications | No duplicate overlapping run; stable changes distinguished from missing data; repair validated and rollbackable |
| 11 | Production hardening, load tests, backups/restore, Docker deployment | Security suite, license review, measured benchmark, restore test, TLS/auth, resource caps, runbook pass |

**MVP release = Phases 0-5.** First prove static and dynamic scraping, crawl, validation and exports with no credentials. Add social and AI only after reliable foundation; do not promise all platform adapters before access is approved. Work estimates depend on developer capacity, target variety and access; no fixed deadline implied. Prioritize a small working feature each iteration.

### 19. Testing and release checklist

Golden fixtures: static HTML, misleading price fields, German locale, JSON-LD graph, SPA late render, infinite scroll with virtualized rows, cyclic pagination, variants changing price and image, duplicate records, robots disallow, simulated 401/403/429, redirects, SSRF, interrupted job, social API/archives, malformed PDF/CSV/ZIP, OCR, malicious page prompt injection. Use controlled locally hosted fixture with explicit isolated test allowlist. Test real authorized sources separately with opt-in credentials and quota; no flaky live tests in mandatory CI.

Unit tests: URL normalization, parsers, schemas, identity/fusion, budget counters, states, normalization, export escaping. Integration: DB/queue/outbox/retry recovery, network restrictions, browser cleanup, files/imports, auth boundaries. E2E: full wizard, preview, job progress, review, export, cancellation, connector unavailable. Performance: record baseline on target hardware (pages/minute, p50/p95 latency, peak RAM, CPU, error rate, request count, browser launch count). Report sample and stop reason; no universal throughput promise. Regression: replay evidence fixtures and compare exact expected values before promoting selectors. Test no paid network calls and no unauthorized network destinations at egress layer.

Production checklist: supported dependency versions and license inventory, vulnerability review, TLS, authentication, workspace access control, encrypted secrets, egress rules, rate/size/concurrency limits, backup schedule and restore verification, logs redacted, retention/deletion workflow, disk quotas, restart/reconciliation, operations runbook. All must pass before external exposure.

### 20. Deployment topology and operations

Local: UI/API on loopback, PostgreSQL + Valkey in compose with persistent volumes; workers and Chromium in controlled environment; Ollama optional native/local. On macOS/Windows choose supported free container runtime or native dev process; document OS-specific steps. Recommended starting hardware 4+ cores/8 GB without local AI; 16-32 GB for browser plus local model, SSD; actual requirements must be measured.

Production: Linux server, Caddy TLS -> API/static UI, private DB and queue, separate browser worker with approved egress, separate optional AI worker, artifact volume with quota, encrypted backups. No exposed DB/queue/DevTools ports. Use health checks, graceful shutdown, controlled rollouts, migration and rollback procedure. Track queued/active jobs, age, failures, per-domain throttling, memory, disk, quota, accuracy and completeness. Scale workers based on measurements, not by launching unlimited browsers. Server hardware and electricity are not zero-cost.

### 21. Codex execution instructions

Place this file in the repository root as `MASTER_PLAN.md`. Ask Codex to create `AGENTS.md` with the non-negotiable rules and phase gates. It must inspect the current repository first; if there is already code, preserve working features and document conflicts instead of blindly regenerating. Start Phase 0 only, then implement one complete vertical slice at a time. Use current official docs to verify pinned versions and licenses. For each task produce: scope, assumptions, implementation files, migrations, tests run and actual outcomes, limitations, next phase. Never claim tests ran unless they ran. Never introduce paid providers or unauthorized platform automation. Require explicit real connector configuration before marking it active. Use test fixtures in default CI. Keep documentation synchronized and update phase status only after acceptance criteria pass.

Suggested first Codex prompt:

> Read MASTER_PLAN.md. Inspect the repository and identify whether it is empty or contains existing code. Implement Phase 0 only: a strict TypeScript pnpm monorepo with React/Vite web app, NestJS API, worker bootstrap, PostgreSQL and Valkey local infrastructure, environment validation, health endpoints, lint/typecheck/test scripts, and clear local startup instructions. Pin compatible free dependencies. Do not implement placeholders for future scraping functionality or add any paid service. Run the available tests and report actual results, changed files, assumptions and remaining blockers. Stop after Phase 0 meets its acceptance gate.

### 22. Official documentation references

Reviewed for the blueprint on 2026-12-13; recheck current policies and API access at implementation time.
- Crawlee adaptive crawler: https://crawlee.dev/js/api/playwright-crawler/class/AdaptivePlaywrightCrawler
- Playwright context isolation: https://playwright.dev/docs/browser-contexts
- Playwright locators: https://playwright.dev/docs/locators
- BullMQ connections/Valkey: https://docs.bullmq.io/guide/connections
- YouTube API and quotas: https://developers.google.com/youtube/data ; https://developers.google.com/youtube/data/determine_quota_cost
- Bluesky public API: https://endpoints.bsky.app/
- Mastodon timelines: https://docs.joinmastodon.org/methods/timelines/
- LinkedIn automation restrictions and archives: https://www.linkedin.com/help/linkedin/answer/a1341387 ; https://www.linkedin.com/help/linkedin/answer/a1339364
- Meta scraping policy explanation: https://about.fb.com/news/2021/04/how-we-combat-scraping/
- Meta Instagram business account API reference: https://developers.facebook.com/docs/graph-api/reference/business/instagram_accounts/
- X automation policy: https://help.x.com/en/rules-and-policies/x-automation

### 23. Decisions, limitations and definition of done

Decisions: modular monolith + separate worker roles rather than microservices; PostgreSQL durable source of truth; Chromium primary; local AI optional; zero-paid mode enforced centrally; URL-first UX; social connectors gated individually; no broad public internet guarantee. Proposed defaults and accuracy targets must be verified on actual hardware and labeled datasets. The plan is a specification, not an existing scraper; no live adapters have been configured, no code has been built or executed, and no tests have been run. Free social access depends on account eligibility, approvals, quotas and changing platform rules. A headless browser cannot make unavailable or restricted data freely accessible. A successful release reports exact supported scope, correct results, evidence, explicit missing/blocked states, and repeatable tests.

---

# Part II — Detailed execution specification and acceptance gates (revision 2)

The following expands the original blueprint into implementation tasks. If terminology differs, the numbered capability registry below is canonical; the original engine taxonomy describes implementation groupings. Headless and headed are two capabilities of one browser subsystem, and several supporting engines are services rather than executables. Do not equate the number of modules with the number of processes.

## 24. Canonical inventory: 15 primary + 12 supporting capabilities

| ID | Capability | Inputs → outputs | Phase | Required proof |
|---|---|---|---|---|
| E01 | HTTP acquisition | approved URL → bounded response artifact | 02 | static fixture fetched, redirects policy-checked |
| E02 | Headless browser | approved URL + bounded actions → rendered snapshot | 03 | delayed JS content extracted without visible browser |
| E03 | Headed browser | approved local session → selected elements/snapshot | 03/06 | visible local session and cleanup verified |
| E04 | API engine | authorized free endpoint → typed response and cursor | 07 | mock pagination, quota stop, no paid fallback |
| E05 | HTML/DOM | HTML snapshot → field candidates, links, tables | 02 | exact field values on fixtures |
| E06 | Structured data | JSON-LD/microdata/metadata → scoped candidates | 02 | graph references resolved, variant mismatch rejected |
| E07 | Visual builder | selected record/field elements → versioned recipe | 06 | repeatable extraction across two layouts |
| E08 | Crawler | bounded seed/scope → durable frontier tasks | 04 | cyclic graph terminates; no duplicates |
| E09 | Social adapters | permitted platform resource → normalized records | 07/08 | each connector tested independently; unsupported reported |
| E10 | Document engine | validated PDF/spreadsheet/text → text/tables/candidates | 09 | text PDF and workbook golden fixtures |
| E11 | Feed engine | approved RSS/Atom URL → items/cursor | 07 | duplicate GUID and unsafe XML tests |
| E12 | Import engine | authorized archive/file → records + import errors | 08/09 | archive fixture, unsafe ZIP rejection |
| E13 | Local AI | evidence + user schema → proposed rules/candidates | 09 | unsupported claims rejected; no-model mode works |
| E14 | OCR/vision | allowed image artifact → text/regions | 09 | image test with explicit uncertain values |
| E15 | Verification | scoped candidates/evidence → resolved fields/status | 05 | conflict, missing, valid/invalid golden cases |
| S01 | Target intelligence | target + request → profile | 01/02 | page classification and known-platform routing |
| S02 | Orchestration | plan → bounded task graph | 03/04 | cancellation and fallback do not lose records |
| S03 | Smart routing | profile + capability + budget → eligible path | 03 | HTTP succeeds without browser; JS gap uses browser |
| S04 | Page readiness | browser state + recipe → ready/timeout reason | 03 | no fixed-wait dependency, placeholder rejected |
| S05 | Pagination | discovered cursors/links → bounded next tasks | 04 | repeated cursor and virtualized list termination |
| S06 | Data fusion | candidate set + identity → resolved values | 05 | sale price vs old price, wrong variant rejected |
| S07 | Normalization | raw value + locale → typed value | 05 | German decimals, currency, dates preserved |
| S08 | Deduplication | entity identities + observations → unique records | 04/05 | retry and URL alias fixtures |
| S09 | Self-healing | broken recipe + evidence → tested version proposal | 10 | repair regression and rollback tests |
| S10 | Automation | schedule/workflow → run + history | 10 | overlap/missed-run policies verified |
| S11 | Security/policy | network and credential actions → allow/deny | 01 onward | redirects, SSRF, scope, secret isolation tests |
| S12 | Resource/recovery | limits, leases, failure state → stop/retry/recover | 03/04 | crash, timeout, cleanup and restart test |

Every capability publishes an explicit health/availability result. Keep acquisition artifacts separate from extraction candidates: the same snapshot can be replayed through parsers without re-fetching the website. Specialized connectors are adapter packages, not duplicate generic browser implementations.

## 25. Detailed URL-first user experience and interface contracts

### New extraction wizard

Screen A — target: URL input, optional file or URL-list upload. Normalize whitespace; show URL validation errors without making a request. User chooses automatic mode by default. For a domain crawl, require a bounded scope rather than interpreting a single URL as permission to crawl an entire site.

Screen B — analysis: show actual target type, allowed acquisition methods, supported/unknown fields, required authorization and reason codes. Analysis can itself consume a bounded request budget. Display an explicit partial status if analysis fails. Do not offer an action that cannot run for that target.

Screen C — fields: default schema by page type; choose required and optional fields, nested/repeating fields, variant fields, numeric types and source locale. Allow custom schema without AI. Offer natural language instructions only when local AI is available. Preview no more than the configured sample size. A sample is not evidence of entire-domain completeness.

Screen D — scope: single page, category, domain or bulk; max pages/records/requests/depth/runtime; include/exclude paths; same-origin default; output format. Show expected scope and quota usage as estimates, not exact totals unless known.

Screen E — results: sortable/paginated records, field-level quality flags, evidence drawer, missing/restricted counters, failures with retry eligibility, actual engine usage, export button. Preserve raw and normalized values. Provide a separate review queue, and audit human corrections without overwriting raw evidence.

Screen F — saved recipes and schedules: version history, last successful run, next run, quota/authorization states, change detection. Do not allow a schedule that exceeds policy limits.

### Admin settings

- Engine availability: health and test, version, concurrency, local AI status, browser mode and storage use.
- Free connectors: app registration where applicable, authorization scopes, token expiry, current quota and eligibility. An administrator may configure centrally where allowed; users authorize account-specific data themselves. Never reveal a token to frontend.
- Policy: scope allowlists for private authorized fixtures, domain restrictions, retention, rate limits, allowed ports and file types. Do not provide a global disable-security switch.
- User experience: beginner defaults, advanced controls in collapsible panels, keyboard navigation, status announcements, error recovery and accessible table headers.

### Functional UI gates

A browser E2E test must create a URL job from the wizard, watch real progress, open evidence, export and parse a file. Test no-AI mode, restricted social URL, quota exhaustion, partial results, validation error, pause/resume and cancellation. Never build a dashboard using static sample counters in production.

## 26. Browser execution internals — implementation work breakdown

### B1. Lifecycle and isolation

Implement `BrowserManager.start()`, `acquireContext(sessionRef, policy)`, `releaseContext()`, `recycle()` and `shutdown()`. Context ownership is tracked per task; a lease cannot be used by a different workspace. Every context/page is cleaned in finally blocks, including cancellation and exceptions. A context isolates session storage, not arbitrary hostile code: use OS/container isolation and enforced egress for untrusted targets. Keep sandboxing and least privilege; do not disable them for convenience. Set a bounded browser-process lifetime and measure memory before scaling.

### B2. Safe navigation and snapshot

A navigation request contains only validated URL, policy token, locale, timeout, readiness conditions and typed action list. Revalidate each main navigation, redirect, frame, popup, download and permitted resource through the network boundary. Block unauthorized destinations even if a website triggers them. Prevent unexpected file downloads and non-read operations by default. Store response status, final URL, timestamp, DOM snapshot digest, and only evidence needed for the task. Close unapproved popups. Strip secrets from captured responses and logs. Never expose a remote debugging endpoint.

### B3. Readiness rules and actions

Use configurable declarative checks: target element, known record container, non-placeholder text, matching variant ID, stable values over bounded observations, or a specific allowed response. All waits have deadlines and cancellation. A selector visible in a skeleton screen is not sufficient. Global network-idle is not a reliable sole criterion for dynamic applications. Use the actual record count and content fingerprint to determine progress.

Supported read-oriented actions: navigate, wait, scroll, read attributes/text, expand disclosure, select variant, navigate next, capture evidence. No arbitrary evaluated code from a user or local AI. Implement each action with an allowlisted type, bounded parameters, expected page state and result status. Do not enable submission, purchases, posts, messages, deletions or bypass actions.

### B4. Scroll, pagination and variations

Extract and persist each batch before continuing, so virtualized lists do not lose earlier rows. Stop when cursor repeats, no new IDs after a bounded number of steps, end marker, request budget, deadline, access restriction or cancel. When visiting variants, record the actual enabled option combination, wait for identity and requested fields to match, and store evidence for that combination. Never fabricate unavailable combinations or assign parent price/stock to children without evidence.

### B5. Browser fixture acceptance tests

| Fixture | Expected result |
|---|---|
| JavaScript inserts price after a delayed response | price observed after readiness condition |
| Skeleton shares real element class | placeholder not exported |
| Page uses long-lived websocket | readiness completes without global network-idle |
| Infinite list removes old DOM records | all discovered unique IDs preserved |
| Next button returns same page | stop with no-progress reason |
| Variant price changes after selection | child price bound to correct variant ID |
| iframe/subresource attempts unauthorized destination | network denied, no sensitive response captured |
| Page crashes or task cancels | resources released and checkpoint remains |
| Same browser serves two jobs | no cross-job session leakage |
| Restricted target or CAPTCHA | stop; never switch engines to evade |

## 27. Planner algorithm and budgets

Design a typed state machine; implement deterministic routing first. No AI needed for eligibility or access decisions.

```text
plan(request):
  validate request, scope, limits and permission context
  classify target without unnecessary network calls
  resolve connector capability and verified free tier when applicable
  if ineligible: return typed reason and eligible alternatives
  select acquisition strategy and parser set
  reserve bounded job/origin/engine budgets
  execute acquisition and persist redacted evidence
  extract candidates and validate entity identities
  if required fields missing AND eligible technical fallback exists:
      allocate bounded additional attempt; execute; retain previous evidence
  resolve fields, run completeness checks, store partial/accepted results
  emit terminal outcome with stop reason and actual resource usage
```

Use explicit reason codes: `DYNAMIC_CONTENT_REQUIRED`, `INSUFFICIENT_EVIDENCE`, `UNSUPPORTED_TARGET`, `AUTH_REQUIRED`, `ACCESS_DENIED`, `CAPTCHA_PRESENT`, `FREE_TIER_UNKNOWN`, `QUOTA_EXHAUSTED`, `RATE_LIMITED`, `BUDGET_EXHAUSTED`, `NO_PROGRESS`, `TIMEOUT`, `CANCELLED`, `TRANSIENT_FAILURE`. Technical fallback is not permitted when the prior result is a policy denial.

Start with bounded defaults: 1 page for quick extraction, 100 pages for an explicitly selected crawl, depth 3, 2 concurrent browser pages, 5 HTTP requests globally, 1 active request per origin initially, navigation 30s, page task 120s, 2 eligible transient retries, 10 MiB HTML response cap. These are configurable starting points, not throughput guarantees. Count requests, bytes, redirects, actions, pages and wall time, including browser requests as appropriate to policy. Use origin throttling and Retry-After. Persist budget consumption and stop reasons so restart does not reset limits. Test all boundaries, including large/decompressed payload limits.

## 28. Data quality implementation details

For each candidate store entity key, field name, raw value, normalized value, source locator, timestamp, source context, provenance group and extractor version. Establish identity using explicit product/post IDs, canonical source, variant or stable record identifiers. Do not merge variants or accounts based on title similarity alone. Record identity conflicts for review.

Field policies: price includes currency, price type (current/original/unit/shipping), variant and locale. Availability distinguishes unknown, available and unavailable; numeric quantity only when disclosed. Dates store original precision and timezone if known; do not invent time from a date-only string. Social metrics store observation time and metric definition. Images preserve URL, content type when verified, variant scope and accessibility status; don't download unrelated assets by default.

Evidence verification tests: candidate locator reproduces raw value against saved artifact; normalization is deterministic; entity scope matches; sources agree or conflicts are preserved. Source agreement is not independence when JSON-LD and DOM share backend data. A confidence score, if exposed, is calibrated against labeled data; until then show rules-based quality states and reason codes, not false probability precision.

Benchmark formulas:
- Field precision = correct accepted values / all accepted values.
- Field recall = correct accepted values / labeled expected values.
- Record recall = correctly matched extracted entities / known expected entities.
- Duplicate rate = extra duplicate entities / emitted entities.
- Evidence coverage = accepted fields with reproducible evidence / accepted fields.

For unknown expected totals, report observed counts and completeness unknown. Evaluate distinct site families and hold out layouts not used to write selectors. Report denominators, failed/blocked targets, sample size, per-field breakdown and exact version. Proposed targets in the earlier plan are release goals, not claims of accuracy on all websites.

## 29. Social connector implementation contract and onboarding

`SocialConnector` exposes `detectUrl`, `getCapabilities`, `authorizeIfNeeded`, `estimateQuota`, `fetchPage`, `normalize`, `disconnect`. Each supported operation declares data scope, authentication, free eligibility, request cost/quota unit, pagination model, retention rules and last verified policy date. Missing or stale eligibility defaults to disabled until reviewed. Store capability and quota separately for each connection. Do not hide required approvals behind a generic Connect button.

Phase 07: public Bluesky reads and eligible Mastodon instances, then YouTube with a centrally configured free key where allowed. Use cursor fixtures, quota exhaustion fixtures and rate-limit tests. Phase 08: offline LinkedIn/X archive parsing with synthetic fixture data, approved free Instagram/Facebook/Pinterest/Threads integrations when actual permissions exist, and eligible Reddit/TikTok connectors only after access is confirmed. Account archive imports are historical, user-authorized data, not live third-party profile scraping. No generic browser workaround on restricted social URLs. Label unconfigured connectors `not_configured`, unsupported operations `unsupported`, and unavailable authorization `needs_authorization`. Quotas and policies can change; verify official provider docs before enabling live mode.

## 30. Implementation tickets and gates

| Phase | Work packages in order | Gate and evidence |
|---|---|---|
| 00 | inspect repo; workspace manifests; TS config; web/API/worker bootstrap; local DB/queue; env validation; CI scripts | reproducible clean install; API live/ready and worker connectivity; web shows actual state; lint/typecheck/build/smoke |
| 01 | schemas; registry; URL policy; safe transport; workspace boundary; artifact interface; local fixtures | unsafe URL/redirect/subresource attempts blocked; schemas reject malformed input; policy enforced by all existing fetch paths |
| 02 | HTTP fetch; parser modules; product/article/table schema; candidates; preview UI | exact values on static fixture; no browser launch; evidence replay; real preview endpoint |
| 03 | Playwright lifecycle; safe navigation; typed actions; readiness; router; browser health | B1–B5 tests; dynamic fixture extracted; headless selected only when needed; denied targets stop |
| 04 | migrations; task queue/outbox; frontier; quotas; crawl/pagination; SSE; cancellation | crash/restart restores checkpoint; no duplicate write; cyclic crawl terminates; UI reflects progress |
| 05 | normalization; entity matching; fusion; evidence checks; datasets; review; exports | golden field/record tests; generated files parse correctly; conflict and missing statuses; complete MVP E2E |
| 06 | visual recipe UI; selector generation; repeat containers; e-commerce adapters; actual variant traversal | visual recipe repeatable; variant fixture correct; no forced Cartesian product |
| 07 | free API/feed adapters; open social connector registry; capability and quota UI | mock and permitted opt-in smoke tests; zero paid calls; explicit quota stop |
| 08 | archive validation/parser; approved account connections; disconnect/retention; unavailable statuses | malformed archives blocked; import exact expected records; real credentials required before active status |
| 09 | document parsers; image OCR; optional Ollama; typed AI rule proposal and validation | document/OCR fixtures; malicious instructions ignored; unsupported claims rejected; works without model |
| 10 | scheduler; workflow actions; change detection; recipe versioning and repair | overlap/restart tests; no false change on missing observation; repair rollback |
| 11 | dependency audit; external security tests; performance baseline; backup/restore; deployment docs | restore proof, measured metrics, no exposed internal ports, operational runbook, acceptance report |

Each phase produces source changes, migrations (if required), fixtures, automated tests, docs and a reproducible demo. Gate failures mean phase partial or blocked. Do not generate empty stubs for future phases just to satisfy directory structure.

## 31. Codex repository harness and development commands

Keep `AGENTS.md` concise: architecture invariants, security rules, coding standards, test commands, phase gate requirement. Keep the full specification here. Maintain `docs/STATUS.md` (actual progress, evidence, blockers), `docs/ROADMAP.md` (phase order), `docs/DECISIONS.md` (decision log), `docs/TEST_MATRIX.md` (fixture/gate mapping), and `docs/execplans/phase-NN.md` (self-contained work plan). These are proposed project conventions, not required Codex filenames except that Codex recognizes AGENTS.md instructions. Read applicable nested instructions before editing. See https://developers.openai.com/cookbook/articles/codex_exec_plans and https://developers.openai.com/cookbook/examples/codex/iterating-development-workflows-with-codex .

Expected command interface to implement during Phase 00 (commands are specifications, not verified commands yet): `pnpm install --frozen-lockfile` after the lockfile exists; `pnpm dev`; `pnpm lint`; `pnpm typecheck`; `pnpm build`; `pnpm test`; `pnpm test:integration`; `pnpm test:e2e`; `pnpm db:migrate`; `docker compose up -d postgres valkey`. Document exact service names, required OS prerequisites and browser install commands in README. Use a clean test database and isolated fixtures, never production data. No remote deployment, pushes, paid calls or destructive operations without explicit authorization.

Phase closeout template: actual status; scope implemented; paths and migrations; commands and exit codes; acceptance evidence; limitations and deviations; reproducible user demo; next phase prerequisites. Keep the source of truth current across Codex sessions. Use the separate `CODEX_SCRAPER_MASTER_PROMPT.md` to start implementation.

## 32. Final operational definition of done

A user can enter a supported URL without a personal API key, choose fields, preview real data, start a persistent job, see which engines actually ran, review evidence and download a valid dataset. Dynamic targets use headless Chromium when eligible. A social target either produces supported free authorized data or explains exactly why not. No paid fallback, no fabricated facts, no unbounded resource usage, and no cross-workspace leakage. Deployment is reproducible and rollback/restore is tested. Report coverage and accuracy measured on defined fixtures and authorized live samples, not a universal guarantee. The blueprint and prompt are planning artifacts; implementation, dependency pinning, tests and live connector approvals remain to be completed in the repository.
