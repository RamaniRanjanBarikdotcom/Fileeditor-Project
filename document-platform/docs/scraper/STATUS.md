# Scraper status

Actual state only. Planned scope is in [ROADMAP.md](ROADMAP.md); adaptations
are in [DECISIONS.md](DECISIONS.md). Update this file whenever a phase changes
status, with the commands that were actually run and their results.

Status values: `NOT STARTED`, `IN PROGRESS`, `INCOMPLETE` (checks ran, at least
one gate item failed or needs an owner decision), `BLOCKED` (checks could not
run), `COMPLETE` (every gate item has passing evidence).

## Summary

| Phase | Status | Updated | Notes |
|---|---|---|---|
| 00 Foundations | **COMPLETE** | 2026-12-17 | Every gate item passes locally (run 2 below) and in GitHub Actions ([Platform CI run 49875309677](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49875309677), commit `2e0b5da`). SD-016 and SD-017 are resolved; SD-014 is decided (Redis kept, Valkey planned separately). |
| 01 Core architecture, contracts, security | **COMPLETE** | 2026-12-17 | Checks 1–9 pass locally after the final review changes, and [Platform CI run 49963392713](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49963392713) passed all 6 jobs on `275a08b` (check 10). |
| 02–11 | NOT STARTED | — | Phase 02 starts only when the owner asks. |

## Phase 01 (2026-12-17): core architecture, engine contracts and security

Plan: [execplans/phase-01.md](execplans/phase-01.md). Baseline `2bfe015` (branch
`feat/platform-core` equal to `origin`, clean tree). Decisions SD-018 to SD-026.

### What exists now

- `@docconv/scraper-core`: versioned Zod contracts (`SCRAPER_CONTRACT_VERSION`
  1) for every type in the brief; 20 capabilities; the engine interface and
  `EngineRegistry`; deterministic classification; the policy-aware planner;
  budget resolution; evidence helpers; 17 structured error codes; URL
  redaction; `executionScoped` for revocable engine network access.
- **One implemented engine**, `plan-k-crawler` (the existing crawler behind
  the engine interface; capabilities http-acquisition, static-html-extraction,
  link-discovery, source-evidence). The 27 planned engines and connectors
  (E01–E15, S01–S12) are data in `SCRAPER_CATALOG` with status `planned` or
  `partial`; none is registered or executable.
- **Enforced at run time** (not schema only): page cap, request count,
  redirect chain depth, response bytes, overall deadline, host delay (from
  trusted settings; a request may only tighten them), cancellation, revocation
  of engine network access when execution ends (SD-025), policy acceptance,
  connector-only and blocked platforms (refused in the API before charging,
  and again by the worker's planner before any fetch; SD-019), HTTP 401, 403,
  429 and challenge handling (SD-024), forbidden ports, and every existing
  url-security rule.
- **Not yet built** (later phases): extraction beyond URL, title and status;
  browser engines; social connectors; pagination; bulk targets; evidence
  persistence; a user cancel endpoint. Browser hardening for Phase 03 is
  specified in SD-021.

### Gate evidence (local, Node 22.24.0, pnpm 11.24.0, after the final code change)

| # | Check | Command | Result |
|---|---|---|---|
| 1 | Install | `corepack pnpm install --frozen-lockfile` | Pass ("Already up to date"). The lockfile differs from the baseline only by the `scraper-core` importer (`zod` 3.25.76, already present) and two workspace links |
| 2 | Prisma | `corepack pnpm db:generate` | Pass |
| 3 | Lint | `corepack pnpm lint` (oxlint and product boundaries) | Pass, 0 warnings |
| 4 | Typecheck | `corepack pnpm typecheck` | Pass |
| 5 | Build | `corepack pnpm build` | Pass |
| 6 | Tests | `corepack pnpm test` | Pass, exit 0: 311 tests, 308 pass, 0 fail, 3 skipped. Root 9/9; api 96/96; web 35/35; worker 59 pass + 3 skipped (Poppler and pdf2docx are not installed on the Mac; see 8); scraper-core 33/33; url-security 20/20; other packages 56/56. The real-Chromium boundary test ran here (Puppeteer's cached Chrome) and passed |
| 7 | Full stack | `corepack pnpm test:scraper:db` against throwaway `postgres:16-alpine`, `redis:7-alpine` and the pinned silo image on 127.0.0.1:55432/56379/59000, removed afterwards | Pass (1/1): every earlier assertion plus the Phase 01 additions (TEST_MATRIX) |
| 8 | Worker image | `docker build --target runtime -f apps/worker/Dockerfile .`, then `node --test test/*.test.cjs` in the image with `--network none` and `WORKER_REQUIRE_NATIVE_TOOLS=1` | Pass: 62/62, 0 skipped, including real Chromium (`/usr/bin/chromium`) and the authorization and deadline suites (image removed afterwards) |
| 9 | Real browser (UI) | Headless Chromium against `next start` (a build whose `/api` proxy was verified to target the test API), the working-tree API and worker, a synthetic egress, and throwaway Postgres, Redis and silo, all removed afterwards | Pass, 14 checks: an unauthenticated visitor is sent to sign-in; sign-in; scraper page; policy acceptance; eligible URL submitted and job created; job completed ("complete · 2 pages"), credits 5 → 3; JSON (2 rows), CSV (header and 2 rows) and XLSX (`PK`) downloads through signed URLs; a LinkedIn URL is refused and the page shows "This platform can only be read through an approved connector, and none is available yet."; no credits, job or egress request for it; a second workspace sees no jobs and gets 404 for the first workspace's export. Every HTTP status ≥ 400 seen: the sign-in page's anonymous session probes (`auth/me`, `auth/refresh`, 401, as in Phase 00) and the deliberate 422. Console errors: only the browser's "Failed to load resource" lines for those same responses |
| 10 | Remote CI | push `feat/platform-core`, GitHub Actions | First run on `15991a7` (49962971895): `scraper-fixture` passed; `affected` failed at "Check boundaries and workspace infrastructure", because `git diff --check` found a trailing blank line in `packages/scraper-core/src/classify.ts` (the local check had covered only unstaged changes). Fixed in `275a08b`. **[Run 49963392713](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49963392713): all 6 jobs succeeded**: `affected` (lint, typecheck, test and build of the affected packages with `WORKER_REQUIRE_NATIVE_TOOLS=1`, Poppler, pdf2docx and the runner's Chrome, so the PDF and real-Chromium tests cannot skip), `scraper-fixture`, and the api, web, worker and blog-studio-api container builds. The secret scan passed on both commits |

### Incident during verification (2026-12-17)

The first two attempts at check 9 started `next start` from the working
tree's existing web build. Next.js fixes the `/api` rewrite target at build
time, and that build pointed at the default `http://localhost:4201`, the
owner's running development API (`docconv-api`). Each attempt therefore
registered one synthetic account in the **development database** through the
normal sign-up path (emails `p01-owner-<uuid>@fixture.invalid`; the `.invalid`
domain cannot receive mail), and the anonymous page visit made read-only
session probes there. Nothing else was sent: both attempts stopped at the next
step. The two accounts (and the workspace each sign-up creates) were **not
removed**: that needs the owner's approval. The harness now refuses to start
unless the build's rewrites point at the test API, and AGENTS.md records the
rule.

### Known limitations and remaining risks

- The browser renderer still runs Chromium without its sandbox and has no
  download policy (SD-021, mandatory for Phase 03).
- The isolation of the external `scraper-data` network is defined by the
  deployment, not by this repository (SD-025).
- The web page shows a reason for the new 422 only; other API errors on that
  page still show its generic text, as before (not changed in Phase 01).
- 401/403 handling is per crawl; 403 on a discovered page still stops the
  whole crawl (unchanged, conservative).
- Social connectors do not exist; every social target is refused with
  `CONNECTOR_UNAVAILABLE` until Phases 07–08.

### Open items blocking `COMPLETE`

None. Open for the owner: removing the two synthetic accounts from the development database (incident above).

### Deferred, unchanged in Phase 01

Valkey migration before Phase 11 (SD-014); the three Redis tests not wired into
any script or CI job; the sidebar highlighting both "Scraper" and "Converter";
compatibility testing of the newer silo tag (SD-016); the complete Playwright
and Puppeteer architecture (Phase 03, SD-021); the free-only self-hosted mode
(Phase 04, SD-015).

## Phase 00, run 2 (2026-12-16 to 2026-12-17): blocker resolution and acceptance

### Environment

| Item | Required | Found |
|---|---|---|
| Node.js | 22 (CI and Dockerfiles; `engines` ≥20) | 22.24.0, Homebrew `node@22`, keg-only: prepend `/opt/homebrew/opt/node@22/bin` to PATH |
| pnpm | `pnpm@11.24.0` | 11.24.0 via Corepack. Turbo needs a bare `pnpm` on PATH (`corepack enable` or a shim) |
| Docker | daemon and Compose | Docker 29.10.1, Compose v5.8.1 |
| Host | — | macOS 26.7 arm64; system Python 3.9.6, not modified; no Poppler |

### Images

| Service | Reference | Version / licence |
|---|---|---|
| MinIO (Compose `minio` and `minio-init`, CI) | `pgsty/silo:RELEASE.2026-12-07T07-00-00Z@sha256:03a0c8c46c8d171499b7a7765aaea4e868b1efa6c2706b792f863ceffcf3a293` | MinIO-compatible, AGPL-3.0-or-later, amd64 and arm64 (SD-016) |
| Redis (CI) | `redis:7-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe` | 7.4.12, RSALv2/SSPLv1 (SD-014) |
| Postgres (CI) | `postgres:16-alpine@sha256:a0aa83bb6b608d6d3471e79745b6be0fd25f09d1ae6a2ad87bb4b0074816ffbf` | 16 |
| Worker PDF tools | `apps/worker/requirements-pdf2docx.txt` | pdf2docx 0.5.13, PyMuPDF 2.2, python-docx 1.2.0, on Python 3.11 (image: Debian bookworm 3.11.2; CI: setup-python 3.11) (SD-017) |

### Gate evidence

All commands ran from `document-platform/` unless noted. Services were disposable containers on 127.0.0.1 (55432, 56379, 59000) with random one-time passwords, removed with their volumes afterwards. The owner's `docconv-*` stack and its volumes were not touched.

| # | Gate item | Command | Result |
|---|---|---|---|
| 1 | Frozen install | `corepack pnpm install --frozen-lockfile` | exit 0, "Already up to date" |
| 2 | **Clean infrastructure startup** | `corepack pnpm infra:up` against an empty Docker daemon (`docker:dind`, 0 images, containers and volumes; repo mounted read-only) | exit 0 (309 s, including all image pulls); postgres, redis, minio (silo), gotenberg and data-gateway healthy; `docker compose up minio-init` created the 5 buckets and exited 0 |
| 3 | Storage behaviour on silo | `mc` upload and download, a SigV4 presigned GET, a tampered signature, then `docker restart` | upload/download OK; presigned GET 200; tampered 403; object present after restart |
| 4 | PG / Redis / MinIO connectivity | `pg_isready`, `redis-cli ping`, `/minio/health/live` | ready / PONG / 200 |
| 5 | Migrations | `corepack pnpm db:migrate` on an empty database | exit 0, 31 applied (also in every run below) |
| 6 | Env validation | from run 1 (no env code changed) | invalid `REDIS_URL` exits 1 with its message |
| 7 | Lint, typecheck, build | `corepack pnpm lint`, `typecheck`, `build` | exit 0 / 0 / 0 (build 21 s) |
| 8 | All tests (host) | `corepack pnpm test` | **exit 0**. Root 9/9. Packages: 234 tests, 231 pass, **0 fail**, 3 skipped (two Poppler tests, fixed-position DOCX: tools absent on the host, each with a reason naming `WORKER_REQUIRE_NATIVE_TOOLS`). api 96/96, web 35/35, worker 33 + 3 skipped |
| 9 | Skip guard enforcement | `WORKER_REQUIRE_NATIVE_TOOLS=1` through Turbo, then without it | with: exit 1, the 3 tests **fail** (missing tools); without: exit 0, 3 skipped. The flag is declared in `turbo.json` |
| 10 | **Formerly failing test, tools present** | `docker build --target runtime -f apps/worker/Dockerfile .`, then in the image with `WORKER_REQUIRE_NATIVE_TOOLS=1`: `node --test test/pdf-extractor.test.cjs` | build exit 0 (pinned venv import check passed); **6/6 pass, 0 skipped**, including fixed-position DOCX, exact-visual DOCX and Poppler page images |
| 11 | Worker suite, tools present | same image: `node --test test/*.test.cjs` (the package's test files; `tsc` already ran in the image build) | **36/36 pass, 0 fail, 0 skipped** |
| 12 | Scraper unit tests | `scraper-policy.test.cjs` (in 8 and 11) | 5/5 |
| 13 | Scraper fixture | `corepack pnpm test:scraper:db` | 1/1 pass |
| 14 | CI `scraper-fixture` job | its `run:` steps executed locally under `bash -e` on a copy of the working tree: install (`PUPPETEER_SKIP_DOWNLOAD`), start services, filtered Turbo build of api and worker, migrate, fixture, cleanup | every step exit 0 (install 8 s, build 20 s, 28 Turbo tasks, fixture 6.8 s); the generated passwords appear only on their `::add-mask::` lines; cleanup left no containers or volumes |
| 15 | Tenant isolation, atomic credits, signed downloads | fixture test | second workspace sees no jobs and gets 404 on the export; insufficient credits rejected without using pages; signed URL ≤300 s with correct content |
| 16 | API and worker health | from run 1, plus every boot in 13, 14 and 17 | API live/ready 200; worker live/ready 200 |
| 17 | **Real browser** | headless Chromium (Puppeteer) against a fresh checkout of `1dbb870`: `next start` web → API → worker → stub egress, silo storage | register (201) → sign in → `/app/products/scraper` shows the policy gate → accept policy → start a 2-page crawl at `https://authorized.example/` → the UI shows "complete · 2 pages" → credits 5 → 3 → the JSON button opens a SigV4 URL: 200 with both page URLs; tampered signature 403. The only console errors are two expected 401s from the login page's session probe (`auth/me`, `auth/refresh`) before sign-in |
| 18 | Remote CI | push `feat/platform-core`, GitHub Actions | First run (`a29d8ff`): `scraper-fixture` passed; `affected` failed in "Check boundaries and workspace infrastructure" because three root tests load `@docconv/shared-types` from `dist/` before any build. This was pre-existing on the branch (also fails at `1dbb870`; never run in CI before, as the branch had not been pushed). Fixed in `2e0b5da` by building `@docconv/shared-types` first (clean clone: 3 fail without the build, 9/9 with it). **Second run: [49875309677](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49875309677), all 6 jobs succeeded**: `affected` (including "Install worker PDF tools" and the affected lint/typecheck/test/build with `WORKER_REQUIRE_NATIVE_TOOLS=1`), `scraper-fixture`, and the api, web, worker and blog-studio-api container builds. Secret scan succeeded on both commits. Locally, the same affected Turbo run on a clean clone: 53/53 tasks |

Observed, not changed (outside Phase 00): on `/app/products/scraper` the sidebar highlights both "Scraper" and "Converter".

### Open items blocking `COMPLETE`

None.

## Phase 00, run 1 (2026-12-16)

The first run found SD-016 (`minio/minio:latest` no longer pullable, so `infra:up` failed on a fresh machine) and SD-017. For SD-017, `pdf-extractor.test.cjs` failed on the host for lack of the pdf2docx Python environment, and `corepack pnpm test` exited 1. All other checks passed: install, clean-clone build, 31 migrations, `test:migrations`, env validation, lint, typecheck, build, root tests 9/9, packages 231/234 with 1 fail and 2 skips, API and worker health, the fixture, and web proxy pages. That run used `cgr.dev/chainguard/minio` as a stand-in, which run 2 rejected (see DECISIONS SD-016).

## What exists before this plan (PLAN K, `de7c402`)

| Area | Path | Behaviour |
|---|---|---|
| API | `apps/api/src/products/scraper/scraper.module.ts` | `GET/POST /scraper/policy` (accept: OWNER/ADMIN), `POST/GET /scraper/jobs` (non-VIEWER), `GET /scraper/jobs/:id/export/:format`. Idempotent `requestId`, atomic page and credit reservation, tenant-scoped queries. |
| Worker | `apps/worker/src/scraper/{worker,crawl}.ts` | Same-origin crawl of HTML pages (URL, title, status). Robots.txt before any page, `AppToolkitLabCrawler` user agent, shared per-host Redis slot, 512 KiB response cap, challenge detection stops the crawl. |
| Egress | `apps/worker/src/scraper/egress.ts`, `docker-compose.scraper.yml` | Separate token-authenticated service using `safeRequest`; only it has public egress. |
| Data | `scraper.jobs`, `scraper.policy_acceptances`, role `scraper_app` | Per-org rows. |
| Shared | `packages/shared-types/src/scraper.ts` | Policy `public-crawl-v1`, page cap 50, exports csv/json/xlsx. |
| Web | `apps/web/src/app/app/products/scraper/page.tsx` | Real policy and job state from the API. |
| Activation | `docs/SCRAPER-POLICY-DRAFT.md` | NEEDS HUMAN: policy approval before `SCRAPER_APPROVED_POLICY_VERSION` is set. |

## Change log

- 2026-12-16: Created plan documents in `docs/scraper/` and `document-platform/AGENTS.md`. Verification blocked (no Node, Docker stopped).
- 2026-12-16: Owner approved architecture decisions (DECISIONS.md). Installed Node 22 and started Docker with approval; ran the full Phase 00 verification above. Added `test:scraper:db` scripts and the `scraper-fixture` CI job. No scraper source code changed. Phase 00 `INCOMPLETE` on SD-016, SD-017 and the pending first CI run.
- 2026-12-17: Run 2. SD-016 resolved (silo pinned in Compose and CI, `infra:up` verified on an empty daemon). SD-017 resolved (pinned pdf2docx environment, Poppler and enforcement in CI, documented local skip guard). SD-014 decided (Redis kept; Valkey plan in `execplans/valkey-migration.md`). Real-browser check passed. Phase 00 pending only the remote CI run.
- 2026-12-17: Pushed `a29d8ff`; fixed the pre-existing root-test build order in CI (`2e0b5da`); Platform CI run 49875309677 green. Phase 00 `COMPLETE`.
- 2026-12-17: Phase 01 implemented and verified locally (checks 1–8 above). `INCOMPLETE` pending owner approval to commit and push, and the CI run.
- 2026-12-17: Phase 01 final review: authorization and 429 handling (SD-024), connector-required social targets (SD-019), revocable engine network access (SD-025), real-Chromium boundary test (SD-026), 422 body readable by the web page; real-browser UI regression passed. Recorded the development-database incident. Owner authorized commit and push.
- 2026-12-17: Pushed `15991a7`; CI found a trailing blank line, fixed in `275a08b`; Platform CI run 49963392713 green. Phase 01 `COMPLETE`.
