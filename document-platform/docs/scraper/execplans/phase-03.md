# Phase 03 execution plan: browser engine, dynamic acquisition and routing

Status: in progress (local only; commit and push wait for the owner's review).

## Baseline (verified 2026-12-17)

- Branch `feat/platform-core` at `f0ccbc6` (Phase 02 accepted; Platform CI run
  50009664909 green, secret scan green). Working tree clean.
- Registered engines: `plan-k-crawler`, `http-static`, `html-dom`,
  `structured-data`.
- Decisions in force: SD-010 (one browser contract), SD-021 (browser
  hardening criteria, open), SD-025 (revocable network access), SD-027
  (one acquisition per artifact), SD-033 (reserve-before-send bandwidth),
  SD-035 (diagnostics recommend, never launch), SD-036 (Phase 04 accounting).

## Existing browser implementation

`apps/worker/src/storefront-renderer.ts` (Blog Studio only) launches Puppeteer
with `--no-sandbox`, intercepts every request and answers it through
`safeRequest`, and points Chromium at a dead-end proxy so that WebSockets
and anything interception misses cannot connect. A Phase 01 test with real
Chromium shows that ten kinds of request reach nothing. It has no download
policy, no pooling, a fresh browser per render, and `networkidle2` readiness.
The Blog Studio renderer stays as it is; the scraper gets its own browser
subsystem through the shared contract below.

Verified on 2026-12-17 in the worker image (Chromium 156, Debian bookworm,
Docker 29.10, kernel 7.0 LinuxKit):

- Debian's Chromium ships no setuid `chrome-sandbox`; its sandbox needs
  unprivileged user namespaces.
- Docker's default seccomp profile allows `clone` only without namespace
  flags and `unshare`/`chroot` only with `CAP_SYS_ADMIN`/`CAP_SYS_CHROOT`, so
  Chromium stops with "No usable sandbox" unless `--no-sandbox` is passed.
- With a profile that adds only `clone` (any flags), `unshare` and `chroot`,
  Chromium starts **with its sandbox**, as the non-root `node` user, with
  `--cap-drop ALL`, `no-new-privileges` and a read-only root filesystem. Every
  renderer runs in its own user, PID and network namespace under seccomp
  filtering; with `--no-sandbox` none does (negative control).

## Architecture

```
scraper worker (crawler-control + scraper-data)
  └─ browser engine ──HTTP, token──▶ scraper-browser (crawler-control only)
                                       Chromium (sandboxed, non-root)
                                       every request ─▶ scraper-egress v2 ─▶ internet
```

- **`scraper-browser` service**: same worker image, command
  `node apps/worker/dist/scraper/browser/service.js`. Networks:
  `crawler-control` only (internal; no route to the database, Redis, storage
  or the internet). Runs as `node`, `cap_drop: ALL`, `no-new-privileges`,
  `read_only` with tmpfs for `/tmp` and the profile, the Chromium seccomp
  profile, memory, CPU and PID limits. No published ports, no debugging
  port (Playwright and Puppeteer use a pipe).
- **Provider contract (SD-010)**: `BrowserProvider` → `BrowserSession` →
  `BrowserContextHandle` → `BrowserPage`, implemented by
  `playwright-chromium` (Playwright `playwright-core`, primary) and
  `puppeteer-chromium` (existing Puppeteer dependency). Everything above the
  contract (routing, readiness, actions, snapshot) is provider-neutral and
  tested against both.
- **Browser manager**: one browser process, bounded contexts (default 2),
  one fresh context per task (never reused across tasks or workspaces),
  pages and contexts closed in `finally`, health checks, relaunch after a
  crash, recycling after N tasks or T minutes, deadline and cancellation that
  close the context and, if it does not close in time, kill the process.
- **Request router** (every request the page makes): only `http:`/`https:`;
  only GET and HEAD (anything else is aborted, so interactions cannot submit,
  buy, post or delete); per-task request, byte and redirect budgets; each
  request fetched through egress v2 (destination validation on every hop,
  no cookies or credentials sent, only allowlisted response headers, so no
  `Set-Cookie` reaches the browser); redirects returned to the browser and
  validated again; at most 3 egress calls in flight per service (the egress
  admits 4). WebSockets are refused, service workers blocked, downloads
  denied, popups closed; anything interception does not see hits the
  dead-end proxy, and the container has no other route out.
- **Acquisition engine `browser-chromium`** in the worker: robots.txt and
  challenge rules as `http-static`; reserves the task's byte budget before
  rendering (SD-033); turns the service's snapshot into a `PageArtifact`
  (`contentKind: html`) that the existing extractors read unchanged.
- **Snapshot**: a fixed serializer (no user code) flattens open shadow
  roots and inlines child frames (bounded depth and count), so `html-dom`
  and `structured-data` read the rendered page as one document.
- **Routing**: request option `acquisition: auto | static | browser`
  (default `auto`). `static` never launches a browser; `browser` fails with
  `CAPABILITY_UNAVAILABLE` when no browser engine is usable (no silent
  static fallback); `auto` runs `http-static` first and escalates once to
  the browser only when the static assessment recommends rendering and the
  static outcome was not a policy stop (robots, challenge, 401/403, 429).
  Both attempts are reported.
- **Interactions (03D)**: a typed, bounded action list (wait for selector,
  scroll, infinite scroll, load more, next page, expand, select option,
  screenshot); no user scripts; each action has step, time and record bounds.
- **Stored artifacts (§5)**: before persisting, an artifact's HTML is
  minimized: script bodies removed except JSON data blocks, which are parsed
  and stripped of secret-named keys; inline event handlers removed; values
  of password, hidden and CSRF fields and `csrf` meta tags removed. Cookies,
  storage, request headers and authorization never exist in the browser
  (egress strips them). Screenshots are opt-in, viewport-only, stored under
  the job's tenant prefix and covered by retention; nothing raw is served by
  the result endpoint.

## Milestones

| Milestone | Scope | Exit criteria |
|---|---|---|
| 03A | Plan; seccomp profile; compose service; provider contract; request router; download, popup, WebSocket and service-worker policy | Real-Chromium tests: sandbox active in the hardened container, every request through the egress stub, private and unsafe destinations refused, no download written, no cookie set, non-GET refused |
| 03B | Playwright and Puppeteer providers; manager, pool, contexts, health, crash recovery, deadlines, cancellation; headed mode (local only) | Both providers pass the same contract tests; killed browser recovers; deadline and cancel close everything; two tasks never share state |
| 03C | Navigation, readiness, snapshot, browser engine, routing modes, escalation | Dynamic fixture extracted; static fixture never launches a browser; policy stop never escalates |
| 03D | Typed actions, scrolling, load more, pagination, expandable content, select, response observation, iframes, shadow DOM, screenshots | Fixture per action with bounds and stop reasons |
| 03E | API options, UI mode and settings, diagnostics, exports | Real-browser UI test |
| 03F | Benchmarks, full regression, container tests, docs | All checks pass locally |

## Dependencies

- `playwright-core` 1.66.0 (Apache-2.0, no dependencies), worker only. It
  drives the system Chromium (`/usr/bin/chromium` in the image, Chrome or
  `PUPPETEER_EXECUTABLE_PATH` locally); it never downloads browsers.
- Puppeteer 25.11 is already a worker dependency.
- No paid service, proxy, browser host or CAPTCHA solver.

## Out of scope (deferred)

Bulk crawling, bandwidth settlement and free-only credit mode (Phase 04);
cross-engine fusion and independent accuracy verification (Phase 05); the
visual scraper; social connectors; local AI; OCR; scheduling; selector repair;
Valkey migration; authenticated sessions (stay disabled).

## Rollback

The browser engine registers only when `SCRAPER_BROWSER_URL` and its token
are configured; without them the worker behaves as in Phase 02 and `auto`
never escalates. `SCRAPER_DISABLED_ENGINES=browser-chromium` switches it off
at runtime. No migration is added for the browser itself.

## Progress log

- 2026-12-17: Baseline verified; browser architecture inspected; sandbox
  experiment in the worker image (above); plan written.
- 2026-12-17: **03A done locally.** `browser/` contract, launch options,
  router, Playwright and Puppeteer providers, manager, render, service;
  `security/seccomp-chromium.json`; `scraper-browser` Compose service.
  Found and fixed during testing: Chromium follows a fulfilled redirect
  without re-interception (now owned by the router, SD-037); macOS had no
  browser pid, so a "kill" left the process running (pid now taken from the
  launch); a refused robots.txt on an internal redirect target reported
  `ROBOTS_UNAVAILABLE` (now `UNSAFE_DESTINATION`). Real-Chromium tests 17/17,
  service tests 3/3, hardened container 14/14 for each provider, worker suite
  107 (104 pass, 3 skipped as before).
- 2026-12-17: **03B done locally** (both providers through one contract;
  bounded context pool with a waiting limit; recycle by task count and age;
  crash and kill recovery; deadline and cancellation close the page and
  release the context; headed mode only with `SCRAPER_BROWSER_HEADED=1` outside
  production).
- 2026-12-17: **03C done locally.** Routing (SD-039): `acquisition` auto,
  static or browser; one escalation after a static success or partial whose
  assessment recommends rendering, with at least 15 s left and its own
  sub-deadline; the rendered result is used only when it is better. Browser
  engine `browser-chromium` registered only when the browser service is
  configured; artifacts minimized before extraction and storage; all
  attempts' artifacts stored. Routing tests 8/8, pipeline tests 7/7 (both
  providers), config 4/4, API extraction 3/3.
- 2026-12-17: **03D done locally.** Seven bounded actions with stop reasons,
  frames (2 levels, 10 frames) and open shadow roots in the snapshot, records
  a virtualized list drops kept, opt-in screenshot and observed responses
  (SD-040). Actions tests 20/20 (both providers). Found and fixed: infinite
  scroll moved one viewport per step and collected only 10 rows.
- 2026-12-17: **03E done locally.** Scraper page: "Page loading" choice
  (Automatic, Static HTTP, Headless browser), collapsed "Advanced browser
  settings" (wait-for selector, readiness time, screenshot, observed
  responses, images, up to 10 steps), and "How the page was read" in the
  results. Checked by a separate agent against the region checklist (proved
  on a planted copy first); two rounds, all checklist items match. Open after
  the second round (not fixed a third time, by process): when a step's status
  and its stop reason are both unknown codes, the line reads "Stopped; it
  stopped." Web tests 35/35, typecheck clean.
- 2026-12-17: **03F.** B5 fixtures (`scraper-browser-fixtures.test.cjs`)
  found two defects, fixed (SD-041): a challenge page served as 200 without
  the egress flag was rendered and its scripts ran; a long-poll held
  readiness to its 15 s timeout. Benchmark in BENCHMARKS.md. Worker suite 149
  (146 pass, 3 skipped as before). Regression results in STATUS.md.
- 2026-12-17: **03G, final security review and remediation** (owner brief
  "Phase 03 — Final Security Review, Remediation and CI Acceptance").
  Mandatory CI job `scraper-browser` (hardened container per provider, every
  browser test in the image read-only with no network, the worker, core and
  engine suites in the image). Seccomp narrowed to user, PID and network
  namespaces (SD-042); the container test grew from 14 to 25 checks (private
  and metadata addresses from the page, frames and redirects; popups;
  service workers; tenant storage; busy loop; cancellation; kill recovery;
  namespace refusals). Found and fixed: both libraries disable Chromium's
  popup blocker by default (now kept, SD-042); a step could follow a link or
  submit a form to another origin, showing Chromium's error page (navigation
  scope, SD-044); the side-effect label list missed messages, account
  changes and money movement (broadened); `select` skipped the side-effect
  check. Stored static copies minimized in place (SD-043). Challenge
  regression across modes, providers and retries; disallowed-step tests;
  screenshot retention and export refusal; SD-038 reviewed (no fallback).
  UI: "Stopped; it stopped." replaced by one sentence per ending with a safe
  fallback; job errors as sentences; form fields fit 375 px (they overflowed
  inside the scroll area); visual review at 1280, 768 and 375 px of every
  state, keyboard order and focus rings (by the author; no separate checker
  agent this round). Benchmarks rerun. Results in STATUS.md.
- 2026-12-17: **Accepted.** Committed `bef8213`; [Platform CI run 50111997873](https://github.com/RamaniRanjanBarikdotcom/Fileeditor-Project/actions/runs/50111997873) passed all 7 jobs, including `scraper-browser`; secret scan passed. Status `COMPLETE` (STATUS.md).
