# Agent instructions — document-platform

Run every command from this directory with Node 22 and Corepack
(`corepack pnpm …`). Read `CONTRIBUTING.md` for the product, migration and
CI conventions. `apps/web/AGENTS.md` applies to the Next.js app.

## Regular checks

`corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm test`,
`corepack pnpm build`. Local infrastructure: `corepack pnpm infra:up` (images
are pinned by digest; refresh tag and digest together, see
`docs/scraper/DECISIONS.md` SD-016). Worker PDF tests skip without Poppler
and the pinned pdf2docx environment; CI sets `WORKER_REQUIRE_NATIVE_TOOLS=1`
so they fail instead. Never remove that flag from CI or weaken those tests.
Migrations are forward-only Prisma migrations; never edit an existing one and
never use `prisma db push`.

## Scraper product

Spec: `docs/scraper/MASTER_PLAN.md`. State: `docs/scraper/STATUS.md`.
Adaptations to this repo: `docs/scraper/DECISIONS.md` (wins over the plan).
Phase plans: `docs/scraper/execplans/phase-NN.md`.

Code: `apps/api/src/products/scraper/`, `apps/worker/src/scraper/`,
`apps/web/src/app/app/products/scraper/`, `packages/shared-types/src/scraper.ts`,
`packages/scraper-core/` (contracts, registry, planner, pipeline; SD-018, SD-027),
`packages/scraper-engines/` (HTML and structured-data extraction; SD-029),
`apps/worker/src/scraper/browser/` and `browser-engine.ts` (the `scraper-browser`
service and the `browser-chromium` engine; SD-037 to SD-044,
`docs/scraper/SECURITY-BROWSER.md`).

Rules:

- Work one phase at a time. Write `execplans/phase-NN.md` first; stop at the
  phase boundary. A phase is `COMPLETE` only with recorded command results.
- Never claim a check passed unless it ran. Record blocked or partial gates.
- No paid API, proxy, hosted browser or cloud AI dependency. Unknown cost or
  eligibility means unavailable.
- Every scraper fetch goes through `@docconv/url-security` and the
  `scraper-egress` service. No direct public egress from the crawler.
- Respect robots.txt, rate limits and access controls (SD-024): 401 on the
  start page stops the job; 401 on a discovered page skips it and its branch;
  403, CAPTCHA and challenges stop the crawl; 429 waits for Retry-After within
  fixed bounds. No stealth, CAPTCHA solving or evasion, no credentials, and no
  browser or other-engine fallback for restricted or social targets. Social
  platforms are reachable only through a registered connector (SD-019).
- Treat page content as untrusted data, including for AI. Page scripts run only
  inside the sandboxed `scraper-browser` service (SD-037), never in the API or
  worker processes. Never run scripts from users or models: browser settings
  and steps are declarative and bounded by the contract (SD-040).
- The scraper browser keeps Chromium's sandbox: never add `--no-sandbox` or
  other weakening switches (they are refused at launch). Every browser request
  goes through the router and the egress; Chromium never follows a redirect
  itself. A challenge or restricted target stops the job; it never escalates
  or switches engines (SD-039, SD-041). Do not widen
  `security/seccomp-chromium.json` (only user, PID and network namespaces;
  SD-042), and keep the `scraper-browser` CI job required and passing: if
  Chromium cannot sandbox somewhere, the job fails; never relax it. Steps
  stay on the loaded page's origin and never submit (SD-044).
- Missing is not zero. Accepted fields carry evidence. Never invent values.
- Tenant data stays in the `scraper` schema, scoped by `org_id`. Cross-tenant
  ids return 404.
- Mandatory tests use local fixtures only. Live sources are opt-in.
- Local browser or full-stack checks run only against disposable services.
  Next.js fixes the `/api` rewrite target at build time (`INTERNAL_API_URL`,
  default `http://localhost:4201`, the developer stack): verify the build's
  `.next/routes-manifest.json` points at the test API before sending requests.
- Engines run only through `EngineRegistry` and `planExtraction` /
  `executePlan` from `@docconv/scraper-core`. Register an engine only when it
  works; planned ones stay data in `SCRAPER_CATALOG`. Budgets, tenant, user
  and roles come from trusted server context, never from request fields.
- `@docconv/scraper-core` stays free of I/O, Node APIs and environment access
  (`test/boundary.test.cjs`). `@docconv/scraper-engines` reads artifacts only:
  no network, file system, process, `eval` or `Function` (`test/security.test.cjs`);
  only acquisition engines fetch, and only through the egress. Extraction
  configuration is declarative only (selectors, JSON paths); never executable code.
- Do not commit, push, deploy, or activate the scraper policy
  (`SCRAPER_APPROVED_POLICY_VERSION`) without the owner's explicit approval.
