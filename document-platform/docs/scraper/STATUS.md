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
| 02 Static acquisition, multi-engine extraction | **COMPLETE** | 2026-12-17 | Checks 1–9 pass locally on the final code, and [Platform CI run 50006707672](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/50006707672) (`dc2956e`) and [Platform CI run 50008063613](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/50008063613) (`818dab5`) passed all 6 jobs, with the secret scan passing on each. The first run, on `e019bf7`, found a slow test, fixed in `dc2956e` (section below). Final verification below. |
| 03 Browser acquisition, routing, interactions | **COMPLETE** | 2026-12-17 | Checks 1–9 pass locally on the final code, and [Platform CI run 50111997873](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/50111997873) passed all 7 jobs on `bef8213`, including the required `scraper-browser` job (hardened container and in-image tests, both providers, sandbox on); the secret scan passed on it. Limitations below; not production-ready, policy not activated. |
| 04–11 | NOT STARTED | — | Phase 04 starts only when the owner asks. |

## Phase 03 (2026-12-17): browser acquisition, routing and interactions

Plan: [execplans/phase-03.md](execplans/phase-03.md). Baseline `f0ccbc6`
(Phase 02 accepted; [Platform CI run 50009664909](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/50009664909)
passed on it). Decisions SD-037 to SD-044; security architecture, seccomp
review, provider capabilities and stored content:
[SECURITY-BROWSER.md](SECURITY-BROWSER.md). Implemented, then a final
security review and remediation round (owner brief "Phase 03 — Final
Security Review, Remediation and CI Acceptance").

### What exists now

- `scraper-browser`: a separate, sandboxed browser service (Compose profile
  `scraper-browser`, same worker image) with Playwright and Puppeteer behind
  one provider contract, a bounded context pool, crash recovery, deadlines,
  Chromium's popup blocker kept, and every request routed through egress v2
  (SD-037, SD-042).
- `browser-chromium`: an acquisition engine registered only when the browser
  service is configured (`SCRAPER_BROWSER_URL`, `SCRAPER_BROWSER_TOKEN`).
  Engines registered with it configured: 5 (`plan-k-crawler`,
  `http-static`, `browser-chromium`, `html-dom`, `structured-data`); 4
  without it, as in Phase 02.
- Routing (SD-039): automatic (default), static HTTP or headless browser;
  automatic escalates once, only when the static page shows it needs a
  browser. Interactions and artifacts (SD-040); challenge stop and readiness
  beside long-lived requests (SD-041); steps kept on the page's origin
  (SD-044); stored static copies minimized in place (SD-043).
- Mandatory CI job `scraper-browser` (SD-042), with
  `security/seccomp-chromium.json` narrowed to user, PID and network
  namespaces.
- The scraper page: "Page loading", collapsed "Advanced browser settings",
  "How the page was read" in the results, one sentence per step ending and
  per job error.

### Final review findings and fixes

| Area | Finding | Change |
|---|---|---|
| Sandbox, seccomp (§3–4) | The profile allowed `clone` and `unshare` with any namespace flag | Mount, UTS, IPC and cgroup namespaces refused by a flag mask; checked in the container test (SD-042) |
| Popups (§3) | Playwright and Puppeteer both launch Chromium with `--disable-popup-blocking` | Removed from the defaults and refused as a switch; `window.open` fails in both providers and in the container |
| Navigation (§10) | A step could follow a link or submit a form to another origin; Chromium then showed its own error page | Steps keep the page on its origin; only `paginate` moves it; refused navigations answered without a fetch (SD-044) |
| Step safety (§10) | The side-effect label list missed messages, account changes and money movement; `select` skipped the check | Label list broadened; `select` checked too; tests for each class |
| Stored static copy (§7) | Stored as served, scripts included | Minimized in place; locators, hashes and extraction unchanged (SD-043) |
| UI (§13–14) | "Stopped; it stopped."; job errors as codes; form fields overflowed at 375 px inside the scroll area | One sentence per ending with a safe fallback; errors as sentences; fields fit |

Reviewed, nothing to change: egress and private-range refusal (§5, already
covered, now also from inside the container); challenge across fallback,
provider switch and retries (§6: no escalation, no switch, no queue retry);
screenshots (§8: opt-in, tenant prefix, 3 MiB, retention; operator-only, no
API); accounting (§11: one atomic reservation per render, before it starts;
a refused reservation starts no render; a challenge starts none, so reserves
nothing; scraper jobs are not retried by the queue; the Redis reservation
script holds under 20 parallel callers, `cost-budget.redis.cjs`);
Blog Studio renderer (§12, SD-038: no fallback from the scraper).

### Gate evidence (local, Node 22.24.0, pnpm 11.24.0, Chromium 160.0.8195.44, after the final code change)

| # | Check | Command or method | Result |
|---|---|---|---|
| 1 | Baseline | `git log`, `git status`, CI API | `f0ccbc6` = `origin/feat/platform-core`; run 50009664909 `completed/success` |
| 2 | Install | `corepack pnpm install --frozen-lockfile --offline` | Pass (exit 0), no peer warnings. One new dependency: `playwright-core` 1.66.0 (Apache-2.0), worker only |
| 3 | Static checks | `corepack pnpm db:generate`, `corepack pnpm lint` (oxlint and the product-boundary check) | Pass (exit 0), no findings |
| 4 | Affected workspaces | `turbo run lint typecheck test build --filter="...[f0ccbc6]" --force` | Pass, 53/53 tasks: api 99/99, web 35/35, worker 160 (157 pass, 3 skipped: Poppler and pdf2docx are not installed on the Mac; they run in check 8), scraper-core 52/52, scraper-engines 44/44, other packages 14/14 |
| 5 | Infrastructure | root `node --test` (the five CI files); `git diff --check f0ccbc6`; trailing-space scan of new files; `docker compose -f docker-compose.scraper.yml --profile scraper --profile scraper-browser config --quiet` | Pass: 9/9; no whitespace errors; Compose valid |
| 6 | Migrations | `pnpm db:migrate` on the throwaway database of check 7 | Pass; Phase 03 adds no migration and changes no Prisma schema |
| 7 | Full stack | `corepack pnpm test:scraper:db` against throwaway Postgres, Redis and the pinned silo image on 127.0.0.1 (CI's images), removed afterwards | Pass (1/1), including the stored-copy, result-view and export assertions |
| 8 | Hardened image (the `scraper-browser` CI job, reproduced) | `docker build --target runtime`; `scripts/test-scraper-browser-container.mjs` per provider; every `scraper-browser-*` test file in the image with `--read-only`, `--network none`, `--cap-drop ALL`, `no-new-privileges`, Chromium seccomp, uid 1000, `WORKER_REQUIRE_NATIVE_TOOLS=1`; worker, scraper-core and scraper-engines suites in the image | Pass (every step exit 0): hardened container 25/25 Playwright and 25/25 Puppeteer; browser tests in the read-only image 73/73, 0 skipped; worker 160/160, 0 skipped (real sandboxed Chromium, Poppler, pdf2docx); scraper-core 52/52; scraper-engines 44/44. Negative control earlier in the phase: with Docker's default seccomp the service starts no Chromium (`BROWSER_UNAVAILABLE`). Throwaway image and containers removed afterwards |
| 9 | Real browser (UI) | Headless Chromium against `next start` (scratch clone plus the current page, its `/api` proxy verified to target 127.0.0.1:4811); the working-tree API, worker and browser service; a synthetic egress; throwaway Postgres, Redis and silo, all removed afterwards; no account in the development database | Pass, 38 checks (twice). Adds to the first round: the stored static copy has no executable script; step and challenge sentences; empty, queued, result and error states; keyboard order and focus rings; overflow at 1280, 768 and 375 px measured on the page and inside scroll areas. Screenshots reviewed by eye at the three widths |
| 10 | Remote CI | push `bef8213`, GitHub Actions REST API | Pass: [Platform CI run 50111997873](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/50111997873) `completed/success`, 7 of 7 jobs (affected, scraper-fixture, scraper-browser with every step passing, containers api, web, worker, blog-studio-api); Secret scan run 50111997893 success. The job logs need repository admin rights through the API, so the step results are the evidence: each browser step fails, not skips, without a working sandbox |

Browser suites (real Chromium, both providers): security 19, actions 23, B5 fixtures 6, pipeline 11, manager 5, service 3, config 6 (73, each file also run alone in the hardened image); routing 8 in scraper-core. Benchmark rerun on
the final code: [BENCHMARKS.md](BENCHMARKS.md#browser-acquisition-phase-03-2026-12-17).
The visual and keyboard review was done by the author of the page (no
separate checker agent in this round).

Defects found and fixed in the implementation round: Chromium follows a
fulfilled redirect without re-interception (redirects now owned by the
router); macOS "kill" left the browser running (pid tracked from launch);
robots refusal on an internal redirect target reported the wrong code; the
pool could exceed its limit when releases interleaved; infinite scroll
collected one viewport per step; a challenge page served as 200 without the
egress flag was rendered and its scripts ran; a long-poll held readiness to
its timeout. Final round: see the findings table.

### Policy activation and operator controls (section 16; nothing changed)

`SCRAPER_APPROVED_POLICY_VERSION` stays empty, and no feature flag or
entitlement was changed. What each control does, as the code reads it:

- **`public-crawl-v1`** (`SCRAPER_POLICY_VERSION`,
  `packages/shared-types/src/scraper.ts`) is the acceptable-use policy text in
  `docs/SCRAPER-POLICY-DRAFT.md`, still a draft.
- **Operator approval:** setting `SCRAPER_APPROVED_POLICY_VERSION=public-crawl-v1`
  on the API states that the policy was approved and published. It is a
  human decision (NEEDS HUMAN), not a technical step.
- **API enforcement:** with any other value the API answers 503 ("The scraper
  policy is awaiting approval.") to `POST /scraper/policy` and
  `POST /scraper/jobs`. Without a workspace's stored acceptance of the same
  version, job creation answers 403.
- **Workspace acceptance:** stored per workspace and version
  (`scraper.policy_acceptances`). The worker reads only this stored
  acceptance, not the variable; a job whose workspace has not accepted is
  rejected by the planner.
- **Browser enable and disable:** `browser-chromium` exists only while the
  worker has `SCRAPER_BROWSER_URL` and `SCRAPER_BROWSER_TOKEN`. Without them,
  or with `SCRAPER_DISABLED_ENGINES=browser-chromium`, automatic mode stays
  static and a browser-mode job fails with `ENGINE_UNAVAILABLE` (the engine
  set is read when the worker starts, so restart the worker).

**Stopping the scraper** (no single variable stops every job):

1. *Prevent new jobs:* unset `SCRAPER_APPROVED_POLICY_VERSION` on the API
   (503 for new jobs and acceptances), or set `FEATURE_SCRAPER=false` and
   restart the API (the scraper routes are not mounted). Jobs already queued
   are not affected by either.
2. *Cancel jobs that exist:* there is no cancel endpoint yet (Phase 04). A
   queued job runs only while its row's status is `queued` or `running`
   (`apps/worker/src/scraper/worker.ts`), so an operator marks the rows
   `failed` in `scraper.jobs`; the worker then drops each job when it comes up.
   A job already running stops at its deadline (`QUEUE_SCRAPER_CRAWL_TIMEOUT_MS`, 120 s by default) or
   when its worker stops. Reserved credits and bandwidth are not returned
   (no settlement until Phase 04).
3. *Revoke the browser's network access:* stop `scraper-egress` (every
   request, static or browser, then fails; the browser has no other route),
   or remove the browser from the worker (above).
4. *Disable the browser service:* `docker compose -f docker-compose.scraper.yml
   --profile scraper-browser stop scraper-browser`. The worker then reports
   the browser unavailable (`BROWSER_UNAVAILABLE`); nothing falls back.
5. *Drain the worker:* set `FEATURE_SCRAPER=false` on the worker (or leave
   `scraper:crawl` out of its queues) and restart it. On `SIGTERM` the worker
   closes its scraper queue consumer and waits for running jobs; queued jobs
   stay in Redis until a worker with the scraper enabled starts again.

**Rolling back queued jobs:** after the steps above, jobs still in the queue
are inert as long as their rows are not `queued` or `running`, or no scraper
worker runs.

### Known limitations and remaining risks

- Chromium's sandbox is one layer, not complete isolation; the container
  allows unprivileged user, PID and network namespaces, which widens the
  kernel surface reachable from that one container (SECURITY-BROWSER.md).
- Bandwidth is reserved for each render up front (8 MiB) and not settled or
  refunded until Phase 04 (SD-036): a workspace's monthly allowance counts
  about 120 renders per GB, whatever the pages really used. The reservation
  applies only with `FEATURE_COST_GUARDS=true`; the 200 MB allowance in the
  test stacks is a test value, not a product limit.
- Challenge detection is heuristic; a challenge that looks like an ordinary
  page is not recognised (SECURITY-BROWSER.md).
- Step safety is a label check plus GET-only egress; a site that changes
  state on a same-origin GET is the residual case.
- Redaction is by known shapes only; it is not universal secret detection.
- Screenshots are operator-only diagnostics; no user-viewable screenshot
  evidence exists.
- The benchmark fixtures were written in this phase: the figures show the
  fixtures behave as designed, not real-world accuracy.
- The Blog Studio renderer still uses `--no-sandbox` (SD-038); a separate
  service, not used by the scraper.
- A variant's price is read from the page after the choice; binding it to a
  variant ID is Phase 05/06.
- UI, left as found: after a job is queued the form keeps the "Extraction
  queued." note until the next submission (Phase 02 behaviour); the sidebar
  outside this page highlights two products on this route (not this page's
  code).

### Open items blocking `COMPLETE`

None. Phase 03 is `COMPLETE` with the limitations above. `SCRAPER_APPROVED_POLICY_VERSION` stays unset (NEEDS HUMAN); the platform is not declared production-ready. Phase 04 starts only when the owner asks.

## Phase 02 (2026-12-17): static acquisition and multi-engine extraction

Plan: [execplans/phase-02.md](execplans/phase-02.md). Baseline `679b8c8`
(Phase 01 accepted; branch `feat/platform-core`). Decisions SD-027 to SD-036.
Benchmark method: [BENCHMARKS.md](BENCHMARKS.md).

### What exists now

- **Pipeline** (`packages/scraper-core/src/pipeline.ts`, SD-027): one
  acquisition engine fetches the page once; every eligible extraction engine
  reads the same `PageArtifact`; evidence on every value names the artifact and
  its content hash. Crawl mode is unchanged (PLAN K).
- **Four registered engines:** `plan-k-crawler` (complete), `http-static`
  (acquisition, `apps/worker/src/scraper/http-engine.ts`), `html-dom` and
  `structured-data` (extraction, new package `@docconv/scraper-engines`).
- **HTTP acquisition** over egress protocol v2 (SD-028) with the status
  handling, retries, redirect classification, robots.txt checks and shared
  budgets of SD-033. Content type is sniffed from the first 1,024 bytes; the
  charset comes from the BOM, header, meta tag, XML declaration, or UTF-8
  validity, falling back to windows-1252.
- **HTML extraction:** custom CSS fields (text, attribute, HTML, link, image,
  number, boolean; first match or every match; required fields), repeated
  records, metadata with conflicting candidates kept, main article text, links,
  images (lazy attributes, `srcset`, `<picture>`), headings, tables (spans,
  observed or generated headers), forms (structure only, never values),
  sanitised HTML fragments, field discovery, rendering signals.
- **Structured data:** JSON-LD (multiple blocks, `@graph`, `@id` references,
  malformed blocks reported), microdata, RDFa Lite, Open Graph, Twitter cards,
  embedded application state (keys only; JSON paths for custom fields).
  Schema.org types mapped to record groups: Product, ProductGroup, Offer,
  AggregateOffer, AggregateRating and Rating, Review, Article (and NewsArticle,
  BlogPosting), Organization, LocalBusiness (and subtypes), Person,
  BreadcrumbList, ItemList, FAQPage, Event (and subtypes), WebPage. Other types
  are listed in a `STRUCTURED_TYPES_NOT_MAPPED` notice.
- **Extract jobs** (SD-031) on `POST /scraper/jobs` with `mode: 'extract'`,
  and `GET /scraper/jobs/:id/result`. One page costs one credit. Results,
  the artifact and JSON/CSV/XLSX exports are stored for 24 hours, then deleted by
  the retention sweep (SD-032), which now also deletes expired crawl exports.
- **Web page:** choose crawl or extract; field rows (name, source, locator,
  read mode, attribute, every match, required); repeated-item selector;
  results view with outcome, assessment, missing required fields, notes, each
  group with values, status and source locator; suggested fields that can be
  added; downloads.
- **Migration** `20261217010000_scraper_extraction`: `mode`, `request_json`,
  `outcome`, `purged_at` and an index, with CHECK constraints (extract jobs are
  single-page; stored request at most 64 KiB); idempotent and listed for
  adoption in `scripts/adopt-migrations.mjs`.

### Final review (2026-12-17, owner-authorized)

- **One fetch.** The pipeline runs exactly one acquisition engine and passes
  its `PageArtifact` to every extractor. Extractors have no network access
  (package boundary test). The fixture and the browser test both see the egress
  asked for robots.txt and the page only.
- **Security.** Pages are fetched through the egress with no cookies or
  authorization headers (asserted against the real egress). No scripts run.
  JSON is parsed with `JSON.parse` under size and depth limits, with no remote
  JSON-LD contexts. Selectors are validated, and `dangerouslySetInnerHTML` is
  not used. Logs carry no page text (fixture assertion). The stored artifact
  keeps the decoded page as served to an anonymous visitor, so it can contain
  whatever that page embeds, including state or tokens a site exposes publicly.
  It is kept under the workspace's prefix for the retention period and is
  served by no endpoint: only `result.json` (result endpoint) and the exports
  are served. Keys named like secrets are redacted from structured data, but
  that is a name rule, **not** secret detection, and values elsewhere are not
  scanned.
- **Retention (SD-032).** The sweep now lives in
  `apps/worker/src/scraper/retention.ts`. A failure on one job does not stop
  the others. A job is marked purged only after a final listing shows its own
  prefix empty, and only once. Running and queued jobs are never selected. Five
  unit tests cover this, and the fixture checks that an unexpired crawl job
  keeps its objects and its export.
- **Bandwidth and billing.** A crawl request reserves about 0.5 MiB and an
  extract page about 2.5 MiB, kept for Phase 02 (SD-033). One credit per page and
  the existing billing are kept. Measured accounting, settlement and the
  free-only mode are Phase 04 requirements (SD-036).
- **Benchmark.** BENCHMARKS.md now documents the main-content method and its
  failure cases, and requires an independent, unseen page set before any
  accuracy is claimed.
- **UI.** The only fix needed: the Recent jobs heading is no longer shown
  when there are no jobs, as on the commerce page.

### Phase 01 synthetic accounts removed (2026-12-17, owner-authorized)

The two accounts from the Phase 01 incident were removed from the development
database: `docconv` on the `docconv-postgres` container, which the
development API's `DATABASE_URL` names.

| Account | User id | Workspace id (slug) |
|---|---|---|
| `p01-owner-1e5374c7-c488-4ec4-af26-c6c6de07d36a@fixture.invalid` | `99e616a5-35aa-4868-be82-ae8b0999e411` | `0cbad1f7-0d8a-41bf-b3ed-e9eb6ef010ba` (`org-99e616a5`) |
| `p01-owner-5d630513-da20-45bd-9ec7-d607de0ed3f9@fixture.invalid` | `19154acd-5def-4298-babc-3be38e91adf1` | `65ad2edb-22a2-4b14-bce3-b2c0389e659c` (`org-19154acd`) |

**Before deleting:**

- These were the only `@fixture.invalid` users in the database.
- Each workspace had one member, its owner, and no other members.
- Every text, uuid and JSON column in the schema (546 columns) was searched
  for the four ids, both emails and both slugs. The only references were the
  users, the organizations, the two memberships and one refresh session per
  user (ids `3ebff900-…-6b7638b09bca` and `9a75ad13-…-5eb8bd86b8e3`).
- There were no files, jobs, usage, credits, audit entries or storage records,
  so there were no storage objects to remove.

**Deletion:** one transaction deleted exactly those 8 rows by id. Each
statement checked its row count, and the transaction would abort on any
other count.

**After:** users 10 → 8, organizations 10 → 8, memberships 10 → 8, refresh
sessions 29 → 27, every difference explained by the deleted rows. The
546-column search finds no reference left. Both development containers stayed
up and healthy. The SQL files were scratch files and are not in the
repository.

### Gate evidence (local, Node 22.24.0, pnpm 11.24.0, after the final code change)

| # | Check | Command or method | Result |
|---|---|---|---|
| 1 | Baseline | `git log`, `git status` before any change | `679b8c8` on `feat/platform-core`; [Platform CI run 49967863743](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/49967863743) passed all 6 jobs on it |
| 2 | Install | `corepack pnpm install --frozen-lockfile --offline` | Pass. Lockfile: the new importer and the worker's workspace link only; no new third-party package version |
| 3 | Static checks | `corepack pnpm db:generate`, `corepack pnpm lint` | Pass (exit 0); lint reports no findings |
| 4 | Affected workspaces | `corepack pnpm exec turbo run lint typecheck test build --filter="...[679b8c8]" --force` (as CI's `affected` job), re-run on the final code | Pass, 53/53 tasks. Tests: api 98/98, web 35/35, worker 84 pass + 3 skipped (Poppler and pdf2docx are not installed on the Mac; see 8), scraper-core 44/44, scraper-engines 44/44, other packages 14/14 |
| 5 | Infrastructure | root `node --test tests/*.test.mjs` (the five CI files); `git diff --check 679b8c8`; the same whitespace rules over all 59 new files | Pass: 9/9; no whitespace errors |
| 6 | Migrations | `corepack pnpm test:migrations` against a throwaway `postgres:16-alpine` on 127.0.0.1:55433 (explicit `DATABASE_URL`, which `.env` cannot override), removed afterwards | Pass: "Fresh and adopted database migration paths passed." |
| 7 | Full stack | `corepack pnpm test:scraper:db` against throwaway Postgres, Redis and the pinned silo image on 127.0.0.1, removed afterwards | Pass (1/1): every Phase 01 assertion plus the Phase 02 extract-job and retention assertions (TEST_MATRIX) |
| 8 | Worker image | `docker build --target runtime -f apps/worker/Dockerfile .`, then the worker tests in the image with `--network none`, `WORKER_REQUIRE_NATIVE_TOOLS=1` and `tests/fixtures` mounted read-only; the engine tests in the same image; API and web images built | Pass: worker 87/87, 0 skipped (real Chromium, Poppler, pdf2docx; includes the retention tests); scraper-engines 43/43; API and web images build. Images removed afterwards |
| 9 | Real browser (UI) | Headless Chromium against `next start` from a scratch clone at `679b8c8` plus the new page, built with its `/api` proxy verified to target the test API (127.0.0.1:4811) before start; the working-tree API and worker; a synthetic egress (v1 and v2); throwaway Postgres, Redis and silo, all removed afterwards | Pass, 24 checks: sign-in redirect; sign-in; policy; extract mode shows a one-credit cost; every form control has a label; job created with 1 credit; completed as partial; egress asked only for robots.txt and the page (v2); results show the outcome, "Not found: colour", custom values with method and selector, structured data with its JSON-LD path, the publisher-claims notice and the static assessment; CSV (formula neutralised), JSON (evidence names the artifact) and XLSX (sheet per group plus Evidence) downloads; a suggested field is added without any fetch; a challenge page served with 200 shows "failed · BOT_CHALLENGE" and stores no result; crawl mode still completes over egress v1; credits 5 → 2 for the three jobs; another workspace gets 404 for the result; the page at 375 px wide; no unexpected console errors |
| 10 | Remote CI | push `feat/platform-core`, GitHub Actions | `e019bf7`: [Platform CI run 50004404130](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/50004404130) failed in `affected` (scraper-engines; see below). `dc2956e`: [Platform CI run 50006707672](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/50006707672) passed all 6 jobs (affected, scraper-fixture; worker, api, web and blog-studio-api containers). `818dab5`: [Platform CI run 50008063613](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/50008063613) passed all 6. The secret scan passed on all three commits |

Bugs found and fixed by these checks: a new extract job was always refused as
a request-ID conflict, because `jsonb` reorders keys (fixed with an
order-independent comparison; found only by check 7); `author` was treated as
a secret key; empty selectors and css-what's non-standard `<` combinator were
accepted; JSON-LD blocks with a foreign `@context` were read as schema.org; a
run whose extractors hit a limit reported `success`; formula-like text such as
`=1+1` was read as the number 1.

Found by remote CI ([Platform CI run 50004404130](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/50004404130),
`e019bf7`): the `affected` job failed in the scraper-engines tests.
`scraper-fixture` passed, and the container builds were skipped because they
depend on `affected`. The secret scan passed. The job log needs sign-in, so the
cause was found locally. A clean Linux checkout passed. Profiling showed the
layout-product heuristic comparing every price element with every other one
(quadratic). The large-document test took 4.9 s on the Mac against its 15 s
limit, which a loaded two-core runner can exceed. The pairwise search became
an ancestor walk with the same result: the test now takes 0.3 s, and the
15 s limit is unchanged.

Re-running the full-stack fixture after that fix exposed a race in the test.
It read the expired crawl job's `purged_at` as soon as the objects were gone,
but the sweep sets `purged_at` only after confirming the prefix is empty. The
test now waits for `purged_at` and then checks that no objects remain, with
the same assertions. It passed twice in a row.

### Final verification (2026-12-17)

- **Price check.** The linear filter keeps the same elements as the
  pairwise one. A scratch comparison over the 13 fixture pages and 2,000
  generated pages (1,536 with nested price elements) found no difference. A
  new engine test covers nested and separate prices, and it fails when the
  outermost filter is removed. The gold benchmark is unchanged and passes. The
  3,000-card test takes 0.3 s locally, down from 4.9 s; its 15 s limit is
  unchanged.
- **Retention fixture.** The wait for `purged_at` is bounded (60 polls,
  500 ms apart). After it, the test still requires the job's prefix to be
  empty. With the built sweep broken on purpose, the fixture failed both times:
  marking jobs purged without deleting failed "expired crawl exports are
  deleted", and failing every deletion failed "the retention sweep ran". The
  built worker was restored afterwards and the fixture passed again.
- **Nothing weakened.** Since `e019bf7` the only code changes are the
  price filter, the new test and the fixture wait. No security control, limit
  or assertion was removed or relaxed.

### Known limitations and remaining risks

- Accuracy is measured on 12 local pages written alongside the engines
  (BENCHMARKS.md). The perfect scores say nothing about arbitrary websites.
- Pages that need JavaScript are only detected and reported with
  `browser-rendering` recommended; nothing renders them until Phase 03.
- One extract page reserves about 2.5 MiB of the workspace's monthly bandwidth
  before it is fetched (SD-033); unused bytes are not returned.
- The stored artifact keeps the decoded page text for the 24-hour retention
  period, under the workspace's prefix. It is never served, but it can hold
  anything the page embeds for anonymous visitors. Nothing scans it for secrets
  (Final review above).
- Retention is fixed by the operator (`SCRAPER_RETENTION_HOURS`). An
  administrator setting is a future enhancement (SD-032).
- Bandwidth is reserved, not measured, and not settled (SD-033). Phase 04
  requirements are in SD-036.
- Extract jobs run one page each; there is no bulk or scheduled extraction
  (Phases 04 and 10).
- Readability is not used (SD-030); main-content scoring is heuristic.
- Values found by different engines stay in separate records (for example a
  JSON-LD product and an HTML heading); merging them into one entity is
  Phase 05.

### Open items blocking `COMPLETE`

None. Phase 03 has not started.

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
step. The two accounts (and the workspace each sign-up creates) were removed
with the owner's approval during the Phase 02 final review (Phase 02 section). The harness now refuses to start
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
- 2026-12-17: Phase 02 implemented and verified locally (checks 1–9). Decisions SD-027 to SD-035; BENCHMARKS.md added. `INCOMPLETE` pending owner approval to commit and push, and the CI run.
- 2026-12-17: Phase 02 final review: retention sweep hardened and tested, SD-032 approved, SD-036 added, BENCHMARKS.md extended, UI empty state fixed. The Phase 01 synthetic accounts were removed from the development database. Checks 1–9 re-run and passing. Owner authorized commit and push.
- 2026-12-17: Pushed `e019bf7`; CI found a quadratic price check too slow for the runner, fixed with a fixture race in `dc2956e`; Platform CI run 50006707672 green. Phase 02 `COMPLETE`.
- 2026-12-17: Final verification: CI run 50008063613 green on `818dab5`; nested-price test added; price-filter equivalence and retention negative controls run; checks re-run on the final code.
- 2026-12-17: Phase 03 final security review and remediation (SD-042 to SD-044): mandatory `scraper-browser` CI job, seccomp narrowed, popup blocker kept, step navigation scope, stored static copies minimized, step and error sentences, mobile form overflow fixed; checks 1–9 pass locally on the final code. Owner authorized commit and push; remote CI pending.
- 2026-12-17: Pushed `bef8213`; Platform CI run 50111997873 green on all 7 jobs including `scraper-browser`; secret scan green. Phase 03 `COMPLETE`.
