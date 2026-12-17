# Scraper roadmap

Phase order and gates come from [MASTER_PLAN.md](MASTER_PLAN.md) §18 and §30.
This file maps each phase onto this repository. It is a plan, not a record of
progress; see [STATUS.md](STATUS.md) for that.

**MVP = Phases 00–05.** Work one phase at a time; each phase gets
`execplans/phase-NN.md` before code is written.

| Phase | Deliverable | Where it lands in this repo | Starts from (PLAN K) | Decisions to settle |
|---|---|---|---|---|
| 00 | Foundations verified | Existing monorepo, `docker-compose.yml`, health endpoints | Everything already present | — |
| 01 | Contracts (shared Zod schemas), capability registry, policy transport, SSRF fixtures, local fixture server | `packages/scraper-core` (SD-018); `packages/url-security`; `apps/worker/src/scraper/plan-k-engine.ts`; API pre-check in `apps/api/src/products/scraper/` | `safeRequest`, egress service, robots parser | SD-011, SD-013 |
| 02 | HTTP + Cheerio + JSON-LD extraction, generic schema, evidence, preview, CSV/JSON export | `packages/scraper-engines` (HTML and structured-data engines, SD-029); `apps/worker/src/scraper/http-engine.ts` (acquisition over egress v2, SD-028); extract jobs on the existing `POST /scraper/jobs` plus `GET /scraper/jobs/:id/result` instead of the two endpoints first listed here (SD-031); scraper web page | `crawl.ts` (titles only today), existing exports | SD-027 to SD-035 |
| 03 | Browser adapter contract with Playwright (preferred, new work) and Puppeteer (existing) engines; pooling, isolated contexts, readiness, typed read-only actions, automatic routing | Isolated `scraper-browser` service behind `scraper-egress` (`apps/worker/src/scraper/browser/`, `browser-engine.ts`, `security/seccomp-chromium.json`); mandatory CI job `scraper-browser` | Blog Studio's Puppeteer use (not shared: SD-038) | SD-010; SD-021 criteria resolved by SD-037; SD-039 to SD-044 |
| 04 | Durable frontier, outbox, pagination, sitemap, bulk, SSE progress, cancel/resume; configurable page/time/rate/resource budgets (tiers: preview 1–5, quick 10, standard 50, deep 100); self-hosted free-only mode with quotas and accounting but no credit purchase | New `scraper` schema tables (`crawl_frontier`, `job_tasks`, `outbox`), `product-queues.ts` | `ScraperJob`, per-host Redis slot, 50-page cap, credit reservation | SD-012, SD-015; SD-036 (reservation, measurement, settlement and release of resources; free-only mode with quotas kept), including browser renders, which reserve 8 MiB each (about 120 per GB) with no refund until then; administrator-configurable retention (SD-032) |
| 05 | Normalization, identity, fusion (including merging values that different engines found for one entity), field states, review, XLSX export; MVP E2E; extraction benchmark extended with independently written, previously unseen pages (BENCHMARKS.md) | `scraper` schema (`entities`, `field_candidates`, `resolved_fields`, `evidence`, `review_actions`) | xlsx export format already declared | — |
| 06 | Visual recipe builder; Shopify/Woo/JTL/Magento adapters; variants | Web builder over sanitized snapshots; adapter modules | — | — |
| 07 | Free connectors: Bluesky, Mastodon, YouTube quota adapter; feeds | Connector registry and capability/quota UI | — | SD-019: connectors register as `social-extraction` engines; the API pre-check must consult deployed connectors; no generic fallback |
| 08 | Archive importers (LinkedIn/X), approved account connections | Import pipeline, credential envelopes (reuse the commerce AES-GCM pattern) | — | SD-019 (as Phase 07); SD-024: never supply or bypass credentials outside an approved account connection |
| 09 | Documents, OCR, optional local Ollama | Reuse `packages/processing-core` and existing OCR paths where possible | — | — |
| 10 | Schedules, change monitoring, selector repair | Scheduler on BullMQ repeatable jobs | — | — |
| 11 | Hardening, benchmark, backup/restore, runbook; free-only deployment profile | `docker-compose.scraper.yml`, `docs/SCRAPER-POLICY-DRAFT.md` | Isolated egress topology | SD-014 ([Valkey migration](execplans/valkey-migration.md)), SD-015 |

Phase 01 may start only when Phase 00 is `COMPLETE` in
[STATUS.md](STATUS.md). The Valkey migration
([execplans/valkey-migration.md](execplans/valkey-migration.md)) is a separate
plan to finish before Phase 11.

Activation outside local fixtures stays **NEEDS HUMAN** throughout: the
acceptable-use policy (`public-crawl-v1`) must be approved before
`SCRAPER_APPROVED_POLICY_VERSION` is set, and each social connector needs
confirmed free eligibility from its provider.
