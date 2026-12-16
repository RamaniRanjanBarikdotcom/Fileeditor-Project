# Scraper decision log

Each entry is **APPROVED** (by the product owner, with date), **DECIDED**
(follows from an approved entry) or **OPEN** (the phase that must settle it,
with the default that applies until then). Where an entry conflicts with
[MASTER_PLAN.md](MASTER_PLAN.md), this log wins. The master plan is kept
unchanged as the reference specification.

## Architecture

| ID | Status | Decision | Plan text it adapts | Reason |
|---|---|---|---|---|
| SD-001 | APPROVED (owner, 2026-12-16) | Build the Universal Multi-Engine Scraper by extending the existing Scraper product (PLAN K, `de7c402`) inside `document-platform/`. No separate `universal-scraper/` repository. Preserve tenant isolation, existing APIs, security policies and working exports; remove no working functionality. | §16, §21 | Reuses working policy acceptance, robots handling, host rate limiting, egress isolation, tenant isolation, credits and exports. |
| SD-002 | APPROVED (owner, 2026-12-16) | Keep the existing Next.js 16 web app. Scraper screens live under `apps/web/src/app/app/products/scraper/`. No Vite app. | §3 Web: React + Vite | One authenticated web app per platform. Read `apps/web/AGENTS.md` before changing it. |
| SD-003 | APPROVED (owner, 2026-12-16) | Keep NestJS and the existing pnpm/Turborepo monorepo. Package manager is `pnpm@11.24.0` via Corepack (root `packageManager`); Node 22, matching CI and the Dockerfiles. | §3 Runtime | Already in place. |
| SD-004 | APPROVED (owner, 2026-12-16); licence: see SD-014 | Keep Redis with BullMQ, registered through `packages/shared-types/src/product-queues.ts`, **subject to version and license compatibility** (see SD-014). | §3, §13, §20: Valkey | BullMQ already runs against Redis. |
| SD-005 | APPROVED (owner, 2026-12-16) | Keep PostgreSQL and the existing `scraper` schema, reached through `ProductDatabases.forSchema('scraper')` with its dedicated login role. "Workspace" in the plan means `organization` (`org_id`). | §14 tables | The platform already owns identity, membership and audit (`@docconv/platform-sdk`); the scraper adds only its own tables. |
| SD-006 | APPROVED (owner, 2026-12-16) | Keep MinIO and `@docconv/storage` for artifacts and exports, under the `scraper/` prefix of `SCRAPER_EXPORT_BUCKET`. | §3, §14: local filesystem artifact store | Existing exports, signed downloads and the 24-hour lifecycle use it. Checksums and retention rules still apply. |
| SD-007 | APPROVED (owner, 2026-12-16) | Keep the existing egress service. All scraper network access goes through `@docconv/url-security` (`safeRequest`, DNS-pinned) and `scraper-egress`; the crawler has no direct public egress. | §15 | Implemented and tested in PLAN K. Phase 01 extends it. |
| SD-008 | APPROVED (owner, 2026-12-16) | Keep `node:test`. Unit tests are `.cjs` files run against compiled `dist/`. Live tests needing Postgres, Redis or storage are `*.db.cjs` / `*.e2e.test.cjs` with `PLATFORM_*_TEST_URL` on 127.0.0.1. | §3, §19: Vitest | One test runner across the monorepo. Browser E2E tooling is settled in Phase 03/05. |
| SD-009 | DECIDED | Plan documents live in `docs/scraper/`; durable agent rules in `document-platform/AGENTS.md`. | §21, §31 | The application root is `document-platform/`. |

## Browser, contracts, limits, configuration, billing

| ID | Status | Decision | Phase | Notes |
|---|---|---|---|---|
| SD-010 | APPROVED (owner, 2026-12-16) | **Two engines behind one browser adapter contract.** Playwright is preferred for new browser functionality; Puppeteer stays supported for existing functionality (Blog Studio scraping in `apps/worker`). Both implement the same contract, support headless and headed execution where applicable, and route all traffic through the central network and access policy. No browser fallback to get past access restrictions or challenges. The subsystem must support pooling, isolated contexts, readiness, scrolling, pagination, dynamic rendering, authorized sessions, screenshots, evidence capture, cancellation and recovery. | Design and build in Phase 03. No browser changes in Phase 00. | Deviates from MASTER_PLAN §3/§7 ("do not build two browser stacks"): two engines are allowed, but only one contract, one pool manager and one policy layer. |
| SD-011 | APPROVED (owner, 2026-12-16) | Shared **Zod** schemas and inferred TypeScript types for all scraper contracts, usable by web, API, workers, engines and tests. Inspect existing shared packages (`packages/shared-types`, `packages/platform-sdk`) first; propose a dedicated `packages/scraper-contracts` only if none fits. Existing API DTOs may stay on `class-validator`. | Phase 01 | Must be framework-free (no NestJS, Prisma or React imports). |
| SD-012 | APPROVED (owner, 2026-12-16) | Keep the 50-page cap (`SCRAPER_PAGE_CAP`) until Phase 04. Phase 04 adds configurable page limits, time budgets, per-domain rate limits, resource limits and crawl boundaries. Proposed tiers: preview 1–5, quick 10, standard 50, deep 100 pages. Higher limits only by explicit configuration, within security and resource policy. Existing safety limits stay until their replacements are tested. | Phase 04 | Raising the cap also affects credit cost and the published policy text (`public-crawl-v1`), which is NEEDS HUMAN. |
| SD-013 | APPROVED (owner, 2026-12-16) | Reuse existing environment variable names (`FEATURE_SCRAPER`, `SCRAPER_*`, `SCRAPER_DOMAIN_DELAY_MS`, …). Add variables only when necessary, keeping the `SCRAPER_` prefix. Each new variable is documented here and in `.env.example` with default, validation rule and purpose, and validated in `apps/api/src/common/env.validator.ts`. Keep backward compatibility. | Each phase | The plan's §17 names (`FREE_ONLY_MODE`, `MAX_HTTP_CONCURRENCY`, …) are mapped to `SCRAPER_*` names when introduced. |
| SD-015 | APPROVED (owner, 2026-12-16) | **Free-only and credits.** No mandatory paid API, proxy, browser service or cloud AI. Keep the existing credit and billing infrastructure unchanged. Add a future **self-hosted free-only mode** in which users need no credits, while usage tracking, tenant quotas, rate limits and resource accounting keep working. No billing or credit-enforcement changes before then. | Phase 04 (quotas and resource accounting; credits become one optional enforcement backend), documented for deployment in Phase 11 | Supersedes the earlier interpretation that credits simply stay. |

## Licensing and versions

| ID | Status | Decision | Follow-up |
|---|---|---|---|
| SD-014 | DECIDED for now (owner, 2026-12-16); **Valkey preferred**, migration planned | Keep Redis. `docker-compose.yml` uses `redis:7-alpine`, which resolved to **Redis 7.4.12** on 2026-12-16 (`redis@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe`, pinned in CI). Redis 7.4 is dual RSALv2/SSPLv1 (source-available); self-hosting it as this application's internal store is allowed. **Valkey** (BSD-3-Clause, BullMQ- and ioredis-supported) is the preferred future store. | Migration is a separate plan: [execplans/valkey-migration.md](execplans/valkey-migration.md) (BullMQ and client compatibility, persistence, Lua scripts, locks, rate limits, tenant isolation, data migration, rollback, performance). Not started; complete before Phase 11. No migration in Phase 00. |
| SD-016 | **RESOLVED** (2026-12-16) | MinIO image. `minio/minio:latest` and `minio/mc:latest` can no longer be pulled (Docker Hub "repository does not exist"; `quay.io/minio/minio` returns 401), so `infra:up` failed on a clean machine. **Chosen: `pgsty/silo:RELEASE.2026-12-07T07-00-00Z@sha256:03a0c8c46c8d171499b7a7765aaea4e868b1efa6c2706b792f863ceffcf3a293`** (AGPL-3.0-or-later MinIO build by Pigsty, source github.com/pgsty/silo; amd64 and arm64; ships `mc`, `curl` and `/bin/sh`), for both `minio` and `minio-init` in `docker-compose.yml` and for the CI `scraper-fixture` job. It is the image the owner's existing `docconv-minio` already runs, so existing volumes keep working. Free registry, no subscription. | Refresh: `docker buildx imagetools inspect pgsty/silo:<new RELEASE tag>`, then change tag **and** digest together in `docker-compose.yml` (`minio`, `minio-init`) and `.github/workflows/platform-ci.yml`, then rerun `corepack pnpm infra:up`, `docker compose up minio-init` and `corepack pnpm test:scraper:db`. A newer tag (`RELEASE.2026-12-16T00-00-00Z`) exists; not adopted untested. |
| SD-017 | **RESOLVED** (2026-12-16) | PDF tool test prerequisites. pdf2docx 0.5.13 needs Python ≥3.10 (macOS system Python is 3.9.6 and is not modified). The worker image's Python environment is now pinned: `apps/worker/requirements-pdf2docx.txt` (resolved on Python 3.11 / Debian bookworm, PyMuPDF 2.2, python-docx 1.2.0), installed into `/opt/pdf2docx` with an import self-check in `apps/worker/Dockerfile`. CI's `affected` job installs Poppler and the same pins into a Python 3.11 venv and sets `WORKER_REQUIRE_NATIVE_TOOLS=1`, which turns a missing tool into a **test failure** instead of a skip. Without the flag (developer machines), the three tool-dependent tests in `pdf-extractor.test.cjs` (fixed-position DOCX, exact-visual DOCX, page images) skip with a reason that names the flag. No assertion changed. | Local run with tools: create a venv with Python ≥3.10 (e.g. `python3.11 -m venv ~/.venvs/pdf2docx && ~/.venvs/pdf2docx/bin/pip install -r apps/worker/requirements-pdf2docx.txt`), install Poppler, then set `PDF_FIXED_DOCX_PYTHON`, `PDF_OPS_PYTHON` and `PDF2DOCX_BIN`; or run the tests inside the worker image. Refresh pins: `pip install pdf2docx==<v>` in `python:3.11-slim-bookworm`, `pip freeze`, verify on 3.12. |

### SD-016: alternatives examined

- **`cgr.dev/chainguard/minio`** (Chainguard, built from upstream source, AGPL-3.0). Rejected:
  - The free tier publishes only `latest`, so a pinned digest goes stale and older digests may be garbage-collected.
  - It runs as uid 65532 and fails on the existing root-owned `minio-data` volume ("file access denied").
  - Run as root on a volume written by silo, it loops in IAM initialisation ("found invalid keys (sts_trusted_proxies=) for identity_ldap").
  - It has no `curl`.

  It was used for the earlier Phase 00 runs only.
- **Other S3-compatible servers** (Garage, SeaweedFS, Ceph RGW). Not needed: silo is a drop-in, so `@docconv/storage`, presigned URLs and the `minio-init` script are unchanged. Any of these would be a larger change with its own decision.


## History

- 2026-12-16: Initial log (SD-001 to SD-013) with defaults.
- 2026-12-16: Owner approved SD-001–SD-008, SD-010–SD-013 and SD-015; SD-014 added for the Redis license check.
- 2026-12-16: Phase 00 verification resolved Redis to 7.4.12 (SD-014) and found SD-016 (MinIO image) and SD-017 (host Python test prerequisite).
- 2026-12-16: SD-016 resolved (pinned `pgsty/silo` in Compose and CI); SD-017 resolved (pinned pdf2docx environment, CI enforcement via `WORKER_REQUIRE_NATIVE_TOOLS`); SD-014 kept Redis with Valkey preferred and a separate migration plan.
