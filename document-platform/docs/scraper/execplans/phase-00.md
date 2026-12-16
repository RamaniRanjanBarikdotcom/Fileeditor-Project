# Phase 00 execution plan — foundations

## Goal

Prove that a fresh checkout of `document-platform/` installs, starts its local
infrastructure, migrates, serves API and worker health, shows real scraper
state in the web app, and passes lint, typecheck, build and tests, all without
paid credentials. This is the baseline every later scraper phase builds on.

## Scope

- Write the plan documents (`docs/scraper/`) and durable agent rules (`AGENTS.md`).
- Map the plan's Phase 00 onto what already exists (see [STATUS.md](../STATUS.md)).
- Run and record the verification commands below.
- Wire `apps/api/test/scraper-fixture.db.cjs` into a script and CI so it can be
  run repeatably. **Only after the verification run shows it passes as is.**
  Done 2026-12-16 (`test:scraper:db`, CI job `scraper-fixture`).

## Non-goals

- No new scaffolding: the monorepo, apps, infrastructure and health endpoints already exist (SD-001).
- No Vite app (SD-002). No Valkey swap (SD-014; separate plan in [valkey-migration.md](valkey-migration.md)).
- No extraction, browser, contracts or connector code. Those are Phases 01+.
- No change to the scraper policy text or activation (NEEDS HUMAN).

## Existing code findings

- The pnpm/turbo workspace has strict TypeScript (`tsconfig.base.json`), oxlint, and a product-boundary check (`scripts/check-product-boundaries.mjs`).
- Local infrastructure: `corepack pnpm infra:up` starts Postgres 16, Redis 7, MinIO (pinned `pgsty/silo`, SD-016), Gotenberg and the data gateway.
- Health: API `apps/api/src/core/health/health.controller.ts`; worker `apps/worker/src/worker-health.ts`; egress `/health/{live,ready}`.
- Env validation: `apps/api/src/common/env.validator.ts`; scraper keys in `.env.example` (`FEATURE_SCRAPER=false` by default).
- The scraper live fixture test existed but no script or workflow ran it (now `test:scraper:db` and the `scraper-fixture` CI job).

## Verification

Run from `document-platform/` with Node 22 and Corepack, Docker running.
Record each command's exit code and notable output in STATUS.md.

On the owner's Mac, Node 22 is keg-only: prefix commands with
`PATH=/opt/homebrew/opt/node@22/bin:$PATH`. Use disposable containers rather
than the dev stack for migrations and the fixture test (see
[TEST_MATRIX.md](../TEST_MATRIX.md)), and create the five `docconv-*` buckets
before checking API readiness. Use `corepack pnpm -r --no-bail --if-present run
test` to see every package's result, because `corepack pnpm test` stops at the
first failing package.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm infra:up
corepack pnpm db:generate
corepack pnpm db:migrate
corepack pnpm test:migrations
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm build
corepack pnpm test
docker compose -f docker-compose.scraper.yml --profile scraper config --quiet   # needs PLATFORM_IMAGE_SHA
```

Then start the stack (`corepack pnpm node:dev`, or `corepack pnpm docker:up`) and check:

- `GET /health/live` and `GET /health/ready` on the API return 200.
- Worker `GET /health/ready` on `WORKER_HEALTH_PORT` returns 200 `{"status":"ok"}` (its `isReady` check passes).
- With `FEATURE_SCRAPER=true` and the `scraper.access` entitlement granted to a local test org, `/app/products/scraper` loads real policy state from the API. While `SCRAPER_APPROVED_POLICY_VERSION` is unset, accepting the policy shows "awaiting approval"; that is the expected local result.
- The live fixture test, with services on 127.0.0.1:

```sh
PLATFORM_DATABASE_TEST_URL=postgresql://…@127.0.0.1:5432/… \
PLATFORM_REDIS_TEST_URL=redis://127.0.0.1:6379 \
PLATFORM_STORAGE_TEST_URL=http://127.0.0.1:9000 \
node --test apps/api/test/scraper-fixture.db.cjs
```

(Take the credentials from your local `.env`; never commit them.)

## Acceptance gate

All commands above exit 0, the health checks pass, and the live fixture test
passes. Then mark Phase 00 `COMPLETE` in STATUS.md with the evidence.

## Rollback

Documentation only so far: revert the commit. Wiring the fixture test into a
script is a one-line `package.json` change, reverted the same way.

## Open items

Resolved in run 2 (2026-12-16 to 2026-12-17):

- SD-016: Compose and CI use the pinned `pgsty/silo` image. `corepack pnpm infra:up` verified on an empty Docker daemon.
- SD-017: pinned pdf2docx environment (`apps/worker/requirements-pdf2docx.txt`) in the worker image and in CI; CI sets `WORKER_REQUIRE_NATIVE_TOOLS=1`. Hosts without the tools skip the three tests with a reason.
- SD-014: Redis kept; Valkey migration planned separately.

Remote CI: green on `2e0b5da` (Platform CI run 49875309677) after fixing a pre-existing build-order problem in the `affected` job. Phase 00 is `COMPLETE`.

## Progress log

- 2026-12-16: Repository inspected; owner chose to extend PLAN K (SD-001). Plan documents written. Verification not run (no Node, Docker stopped).
- 2026-12-16: Owner approved the architecture decisions and the environment changes. Installed Homebrew `node@22` (22.24.0) and started Docker Desktop. Ran the full verification against disposable Postgres 16, Redis 7.4.12 and Chainguard MinIO: install (working tree and fresh clone), migrations and migration paths, env validation (positive and negative), lint, typecheck, build (working tree and fresh clone), all tests (231/234 pass, 1 host-environment failure, 2 Poppler skips), API and worker health, scraper fixture test, and the web proxy check. Results in STATUS.md.
- 2026-12-16: The fixture test passed, so it was wired in: `test:scraper:db` in `apps/api/package.json` and the root `package.json`, plus the `scraper-fixture` job in `.github/workflows/platform-ci.yml`. The job's start, migrate and test steps were dry-run locally. Phase 00 is `INCOMPLETE` on the open items above.
- 2026-12-17: Run 2 (see STATUS.md). Fixed SD-016 and SD-017 in `docker-compose.yml`, `apps/worker/Dockerfile`, `apps/worker/requirements-pdf2docx.txt`, `apps/worker/test/pdf-extractor.test.cjs` (skip guards only, no assertion changes), `turbo.json` (test env) and `platform-ci.yml` (PDF tools in `affected`, pinned images and TCP readiness in `scraper-fixture`). Wrote the Valkey plan. All local gates pass, including a real-browser check. Remote CI pending.
- 2026-12-17: Pushed; CI fix `2e0b5da`; Platform CI green. Phase 00 COMPLETE.
