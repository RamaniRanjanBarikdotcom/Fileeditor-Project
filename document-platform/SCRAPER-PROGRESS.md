# Scraper program progress

Phase A branch `feat/scraper-a` starts from `1dbb870` on `feat/platform-core`.
The existing Scraper foundation is in platform task K (`de7c402`).
The latest attachment supplies the execution order and the Scraper UX
specification.

| Task | Phase | Status | Commit | Tests | Notes |
| --- | --- | --- | --- | --- | --- |
| Verify FIXES security prerequisites 1–8 | P0 | DONE | See [FIXES progress](PROGRESS.md) | Workspace suites and the existing loopback Scraper fixture passed. Compose rendered successfully. | The existing FIXES record contains all eight commits and their individual evidence. |
| Scaffold and validate configuration | A | BLOCKED | | Phase acceptance pending | The workspace and available attachments lack SCRAPER-PLAN.md, SCRAPER-PRODUCT.md, SCRAPER-CONFIG.md and SCRAPER-MASTER.md. Phase A needs its acceptance criteria and the configuration types, ranges and locked values in SCRAPER-CONFIG.md. |
| Intake and SSRF | B | TODO | | | Requires a green Phase A gate. |
| Frontier and budget | C | TODO | | | Requires a green Phase B gate. |
| Pipeline | D | TODO | | | Requires a green Phase C gate. |
| Politeness | E | TODO | | | Requires a green Phase D gate. |
| Routing | F | TODO | | | Requires a green Phase E gate. |
| Browser pool and fixture site | G | TODO | | | Requires a green Phase F gate. |
| Extraction | H | TODO | | | Requires a green Phase G gate. |
| Authentication | I | TODO | | | Requires a green Phase H gate. |
| Recorder | J | TODO | | | Requires a green Phase I gate. |
| Connectors | K | TODO | | | Requires a green Phase J gate. |
| Product and limits | L | TODO | | | Requires a green Phase K gate. |
| Observability | M | TODO | | | Requires a green Phase L gate. |
| Product screens | UI | TODO | | | Build after the engine phases the screens use are green. |

## Foundation baseline

Frozen offline install, typecheck, lint, test and build passed. The workspace
suite reported 245 passes and two host Poppler skips. Both skipped cases
passed in the cached worker image with networking disabled. The existing
Scraper integration passed in 4.76 seconds against synthetic loopback
services. This is the test case duration, including test setup and worker
startup. The Phase A fixture gate is pending. The current integration starts
its fixture inside [the API test](apps/api/test/scraper-fixture.db.cjs).
The planned fixture directory is `apps/scraper/test-fixtures/server`.

The current Scraper worker sends page requests to its configured internal
egress service. The egress service calls the shared DNS-pinned HTTP client
with redirects disabled. The crawl engine checks same-origin redirects,
robots rules and challenge responses before continuing. The scoped source
and dependency scan found no stealth plugin, fingerprint spoofing or CAPTCHA
solver. The foundation uses HTTP crawling. Browser context isolation and
`contextsPerJob = 1` belong to the later browser-pool acceptance gate.

## Needs human

Provide `SCRAPER-PLAN.md`, `SCRAPER-PRODUCT.md`, `SCRAPER-CONFIG.md` and
`SCRAPER-MASTER.md` as attachments or workspace paths. Resume with Phase A
using the supplied acceptance criteria and locked configuration rules.

Policy and launch review remains listed in the
[platform progress register](PLATFORM-PROGRESS.md) and
[Scraper policy draft](docs/SCRAPER-POLICY-DRAFT.md).
