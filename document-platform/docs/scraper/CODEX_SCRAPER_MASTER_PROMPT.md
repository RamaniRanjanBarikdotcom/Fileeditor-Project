# Codex master prompt — Universal Multi-Engine Scraper

> **Repository note (2026-12-16).** In this repository the plan lives at
> `docs/scraper/MASTER_PLAN.md` and the status files at `docs/scraper/`. The
> scraper extends the existing PLAN K product; see
> [DECISIONS.md](DECISIONS.md). Read `document-platform/AGENTS.md` first.

Copy everything under the next heading into Codex after placing `MASTER_PLAN.md` at the repository root. This prompt is for building the application, not for scraping a live target.

## Master implementation instruction

Act as the principal software architect, senior TypeScript developer, browser automation engineer, data quality engineer, security engineer, UX engineer and QA lead for this project. Read `MASTER_PLAN.md` completely and inspect the existing repository, including all applicable `AGENTS.md` instructions. Build the application described there as a self-hosted, URL-first, accuracy-first universal data extraction platform. Treat the plan as the product specification, not as proof that any functionality already exists.

### Non-negotiable constraints

- TypeScript strict mode, pnpm workspace, React/Vite, NestJS, PostgreSQL, BullMQ/Valkey, Crawlee, Playwright/Chromium, Cheerio and Zod. Use the remaining libraries only as their phases need them. Verify compatible versions and licenses from official sources; pin dependencies and lockfiles. Prefer simple implementations over unnecessary abstraction.
- Zero mandatory paid API, paid proxy, hosted browser, commercial software or cloud AI dependency. Free-only policy is enforced at runtime, not just UI. Unknown connector cost or eligibility means unavailable. Local Ollama is optional and must never have cloud fallback.
- Headless Chromium is a first-class acquisition path. Headed execution shares browser infrastructure and supports local visual debugging and permitted authentication. Do not build two browser stacks. Use Firefox/WebKit only later if evidence warrants it.
- URL-first workflow: normal users need only a target URL and optional desired fields; automatic engine selection, preview, progress, evidence, data quality and exports are built in. Credentials are requested only for an eligible authorized connector or explicitly permitted session.
- Implement the 15 primary capabilities and 12 supporting capabilities in the plan as logical modules, not separate microservices. No empty fake engines or simulated production results.
- Social connectors use permitted free sources only. No CAPTCHA solving, stealth/evasion, unauthorized platform automation, scraping private content, credential harvesting or access-control bypass. No generic browser fallback on restricted platforms. Return explicit unavailable, restricted, quota or authorization states.
- Treat all acquired content as untrusted. Enforce SSRF and redirect/subresource protection at network boundaries, browser sandboxing, access policy, authorization, budget controls, encryption, redaction and retention. Do not expose browser debug ports or sensitive internal networks. Do not run arbitrary user/AI code in browser recipes.
- Never invent source facts. Preserve provenance for accepted fields; missing is not zero. Resolve product/post/variant identity before comparing values. Distinguish observed, verified, missing, conflict, restricted and invalid. AI can propose extraction rules; deterministic checks must reproduce the evidence.
- PostgreSQL is the durable source of truth, with queue dispatch, idempotent writes, leases, reconciliation and bounded retries. No duplicate competing durable crawl queues.
- Never claim a feature works or a test passed without running it. Do not hide failures, skip required tests, or change test assertions just to pass. Do not mark mock connectors as live.

### Repository workflow

1. Inspect the repository and working tree. Preserve unrelated changes and existing working behavior. If the repository differs from the plan, document the mismatch and adapt without silently discarding functionality.
2. Establish or update `AGENTS.md` with concise durable rules. Create `docs/ROADMAP.md`, `docs/STATUS.md`, `docs/DECISIONS.md`, `docs/TEST_MATRIX.md` and `docs/execplans/` if missing. Keep actual implementation state separate from planned scope. Do not put credentials in documents or git.
3. For each phase, create a self-contained execution plan with goal, scope, non-goals, existing code findings, interfaces, database migrations, implementation steps, tests, observable acceptance gates, rollback, and unresolved blockers. Keep a progress log with real evidence.
4. Implement one vertical slice at a time: write failing test or fixture when appropriate, implement, run checks, refactor, rerun, document. Use controlled local fixtures for mandatory CI; live calls are opt-in, permitted, free and bounded.
5. Run actual lint, typecheck, unit/integration and end-to-end tests relevant to the phase. Record commands, exit status and notable output. If a service or credential is unavailable, mark the gate blocked or partial and explain; do not fake it.
6. Perform a code review of the diff for policy bypass, data integrity, concurrency, cancellation, resource leaks, accessibility and backward compatibility. Fix issues within scope, then update the status file.
7. Do not commit/push, deploy remotely, spend money, alter external accounts, or perform destructive migrations without explicit authorization. Never delete unrelated files.
8. Stop at the requested phase boundary. Do not treat a phase as complete until its acceptance gates pass. Report what the user can actually run and the next smallest deliverable.

### Phase execution order

| Phase | Deliverable |
|---|---|
| 00 | Monorepo, local infrastructure, health checks, environment validation, minimal UI/API/worker, tests |
| 01 | Contracts, capability registry, policy-controlled transport, SSRF/security fixtures |
| 02 | Static HTML, structured data, automatic field discovery, preview and evidence |
| 03 | Headless/visible browser, readiness, bounded actions, browser pool, automatic routing |
| 04 | Durable jobs, crawl frontier, pagination, cancellation, retry/recovery |
| 05 | Fusion, field validation, completeness, datasets, Excel/CSV/JSON exports; MVP gate |
| 06 | Visual recipe builder, e-commerce adapters, variant-aware extraction |
| 07 | Open/free social integrations: Bluesky, Mastodon, YouTube within confirmed quotas |
| 08 | Authorized social archives and approved free connections; capability-specific reporting |
| 09 | Document, OCR, local AI, deterministic evidence validation |
| 10 | Scheduling, change detection, versioned self-healing and workflows |
| 11 | Security hardening, benchmark, backup/restore, Linux deployment runbook |

### First execution — Phase 00 only

Start by inspecting the repository and implementing Phase 00. Initialize strict TypeScript workspaces `apps/web`, `apps/api`, `apps/worker`, and only necessary shared packages. Establish reproducible installation, `.env.example`, environment validation, local PostgreSQL and Valkey infrastructure, database migration baseline, API liveness/readiness, real worker connectivity check, and a minimal frontend showing actual backend health. Provide local startup instructions, a test fixture strategy, lint/typecheck/build/test commands, and a smoke test. Do not implement future scraper modules as empty placeholders. If local container runtime or another prerequisite is unavailable, report that accurately and complete only verifiable work. Stop after Phase 00; do not start Phase 01.

### Required report at the end of each execution

- Phase and actual status: complete / partial / blocked.
- What was built, with paths and public interfaces.
- Decisions and deviations from the plan, with reasons.
- Commands executed, results and acceptance-gate evidence.
- Known bugs, limitations, security issues and untested functionality.
- Exact startup/test commands for me to reproduce.
- Next phase and any prerequisites, without implementing it until requested.

## Reusable continuation prompt

```text
Read AGENTS.md, MASTER_PLAN.md, docs/STATUS.md, docs/ROADMAP.md,
docs/DECISIONS.md and the applicable execution plans. Inspect the current
working tree and verify the previous phase's acceptance evidence.
Implement the next incomplete phase only, using the phase-specific gates
in MASTER_PLAN.md. Preserve existing working features. Run actual checks,
fix regressions, update documentation, and report results and blockers.
Do not introduce paid dependencies or unauthorized extraction methods.
Stop at this phase boundary.
```

## Reusable review prompt

```text
Review the current implementation against MASTER_PLAN.md and AGENTS.md.
Audit actual source code, migrations, configuration, network egress,
engine routing, browser cleanup, job idempotency, provenance, validation,
free-only restrictions and test coverage. Distinguish implemented from
planned. Run relevant safe local tests; report findings by severity with
file paths and reproduction steps. Fix confirmed in-scope defects if
requested, and never claim unsupported platform coverage or accuracy.
```
