# Scraper browser: security architecture and artifact guarantees (Phase 03)

Decisions: SD-037 (isolation), SD-038 (Blog Studio renderer, open), SD-039
(routing), SD-040 (interactions and artifacts), SD-041 (access stops),
SD-042 (CI and seccomp), SD-043 (stored static copies), SD-044 (step safety).
Evidence is listed per control; a control without a test is marked so.

Chromium's sandbox is one layer, not complete isolation. The layers below
work together; none of them is claimed to be sufficient alone.

## Mandatory CI coverage

Platform CI job `scraper-browser` runs on every push and may not fail:
the hardened-container test for Playwright and for Puppeteer (25 checks
each), every browser test file inside the worker image under the production
hardening (read-only root, no network, no capabilities, no-new-privileges,
Chromium seccomp profile, uid 1000), and the worker, scraper-core and
scraper-engines suites inside the image with nothing skipped. The `affected`
job also runs the browser tests on the runner with Google Chrome, sandbox on.

## Layers

1. **Process isolation.** `scraper-browser` is its own container: user
   `node` (uid 1000), `cap_drop: ALL`, `no-new-privileges`, read-only root,
   tmpfs `/tmp` and `/home/node`, memory, CPU and PID limits, no published
   port, internal `crawler-control` network only. Chromium runs **with its
   sandbox**: `security/seccomp-chromium.json` is Docker's default profile
   plus `clone` and `unshare` restricted to user, PID and network namespaces,
   and `chroot`, so renderers get their own user, PID and network namespaces
   and a seccomp filter (see *Seccomp review*). Switches that weaken this
   (`--no-sandbox`, `--disable-setuid-sandbox`, debugging ports,
   `--disable-web-security`, `--user-data-dir`) are refused at launch. Without
   a usable sandbox Chromium does not start and the service answers
   `BROWSER_UNAVAILABLE`; it never falls back.
   *Evidence:* `scripts/test-scraper-browser-container.mjs` (25 checks, both
   providers, in CI), default-seccomp negative control (no Chromium process).
2. **Network.** Every request the page makes is intercepted and either refused
   or sent through `scraper-egress` (egress v2): GET and HEAD only, http(s)
   only, task budgets for requests, bytes and redirects, a per-response cap.
   Redirects are followed by the service, never by Chromium; main-frame hops
   go through classification and robots.txt again. Media, fonts, manifests,
   beacons, event streams and (unless asked) images are not fetched.
   WebSockets are closed, service workers blocked. Behind interception a
   dead-end proxy catches anything not intercepted; the container network
   has no route out. DNS is never resolved by Chromium for a page request:
   the egress resolves and checks every address at connection time
   (url-security), so a name that points at a private, loopback or metadata
   address is refused there. Frames, `fetch`, XHR, beacons, workers and
   popups are routed the same way (Playwright routes the whole context;
   Puppeteer intercepts the page, and anything it does not see meets the
   dead-end proxy and the network).
   *Evidence:* `apps/worker/test/scraper-browser-security.test.cjs`
   (19 real-Chromium tests, both providers, plus a negative control that
   weakens the boundary and is caught): loopback, decimal-encoded loopback,
   `localhost`, `[::1]`, 10/8, 172.16/12, 192.168/16 and 169.254.169.254 from
   `fetch`, XHR, frames, images, scripts, styles, workers and redirects; in
   the container test the same from inside the hardened container. Only
   synthetic destinations are used: no real metadata service or internal
   host is contacted.
3. **Tenant isolation.** One fresh browser context per task, closed after it,
   never reused; no profile directory; a lease can only be released by the
   workspace that holds it. Cookies, storage and cache die with the context.
   *Evidence:* "each task gets a fresh context" and "a lease can only be
   released" tests (both providers).
4. **Downloads and popups.** Downloads are denied in the context; navigations
   to non-page content are refused before the browser sees a byte. Chromium's
   own popup blocker stays on (`--disable-popup-blocking`, which both
   libraries add by default, is removed and refused), so `window.open`
   without a user gesture fails; a popup opened by a click is closed. The
   popup count in diagnostics can miss a popup that opens just as the render
   ends; the popup itself goes with its context either way. *Evidence:* download tests (no file in the downloads folder,
   temp folder or working directory; in the container, none in `/tmp` or
   `/home/node`).
5. **Time and resources.** Per-task deadline and cancellation close the page
   and release the context; a renderer stuck in a script is killed with its
   browser; the pool is bounded (2 contexts, 8 waiting) and the browser is
   recycled after 50 tasks or 30 minutes. *Evidence:* deadline, cancellation,
   kill-recovery and manager tests.
6. **Service access.** `POST /render` needs a dedicated bearer token
   (compared in constant time); bodies are limited to 64 KiB and validated
   (task, limits, selectors) before anything is fetched. The worker validates
   the service's answer with a strict schema: a compromised browser container
   cannot hand the worker an arbitrary artifact shape.
7. **Access stops.** robots.txt (on every main-frame hop), restricted and
   social targets stop navigation. A page that presents an access challenge
   (the egress flag, challenge markers, or captcha text on 403/429, the same
   rule as the HTTP engine) is recorded and handed to Chromium empty: its
   scripts never run, nothing tries to solve or pass it, no artifact is kept,
   and the job stops as restricted without switching engines (SD-041). No
   CAPTCHA service is used or supported.
   Automatic mode never starts a browser after a challenge, asking again
   gives the same stop, both providers stop the same way, and scraper jobs
   have no queue retries (`attempts` unset); the HTTP engine retries a 429
   only when it is not a challenge.
   *Evidence:* robots/restricted tests in the security suite; the challenge
   fixture in `scraper-browser-fixtures.test.cjs` and the end-to-end
   challenge test in `scraper-browser-pipeline.test.cjs` (both providers).
   **Limits:** detection is heuristic: the egress flag, known challenge
   markers and titles, and captcha text on 403/429. A challenge that looks
   like an ordinary page is not recognised; it is then read like one (its
   scripts run only in the browser modes, under every other layer). No claim
   of universal detection is made.

## Seccomp review

| Rule added to Docker's default | Why Chromium needs it | Constraint |
|---|---|---|
| `clone` | The zygote starts renderers in new user, PID and network namespaces. | Allowed only when the flags hold none of `CLONE_NEWNS`, `CLONE_NEWCGROUP`, `CLONE_NEWUTS`, `CLONE_NEWIPC`. |
| `unshare` | Moves a process into a new user namespace. | Same flag mask. |
| `chroot` | Chroots sandboxed processes into an empty directory. | Only usable inside the new user namespace (no `CAP_SYS_CHROOT` in the container). |

`clone3` stays `ENOSYS` (its flags live in memory and cannot be filtered;
glibc falls back to `clone`). Everything Docker's profile reserves for
`CAP_SYS_ADMIN` and other capabilities (`mount`, `umount2`, `pivot_root`,
`setns`, `bpf`, `keyctl`, `ptrace` of other processes, …) stays refused,
also inside a new user namespace, because the filter is inherited. The
container test checks this: user, PID and network namespaces can be
created; mount, UTS, IPC and cgroup namespaces cannot; `mount` fails even as
root of a new user namespace. **Trade-off:** unprivileged user namespaces
widen the kernel surface reachable from this one container.

**Deployment (`docker-compose.scraper.yml`, `scraper-browser`):** user
`node`, `cap_drop: ALL`, `no-new-privileges`, read-only root, tmpfs `/tmp`
(256 MiB) and `/home/node` (64 MiB, mode 0700), `mem_limit: 2g`, `cpus: 2`,
`pids_limit: 512`, `shm_size: 256m`, the seccomp profile above, network
`crawler-control` only (internal). It is not on `scraper-data`, so it has no
route to Postgres, Redis or object storage, and it has no published port.
The container test runs the image with exactly these settings.

## Provider capabilities

Both providers run behind one contract and pass the same real-Chromium tests.

| Capability | Playwright (`playwright-core` 1.66.0) | Puppeteer 25.11 |
|---|---|---|
| Headless execution | yes (tests, CI, container) | yes (tests, CI, container) |
| Headed local execution | yes, verified on macOS (`SCRAPER_BROWSER_HEADED=1`, not production) | yes, verified on macOS (same switch) |
| Navigation, JavaScript rendering, readiness | yes | yes |
| Infinite scroll, pagination, load more | yes | yes |
| Dropdown selection | yes | yes |
| Network response observation | yes | yes |
| Frame extraction (2 levels, 10 frames) | yes | yes |
| Open shadow DOM (closed stays closed) | yes | yes |
| Screenshots (viewport, opt-in) | yes | yes |
| Cancellation, deadline | yes | yes |
| Crash recovery | yes | yes |

Headed windows need a display and are refused in production and in
containers. `browser-chromium` is registered only when `SCRAPER_BROWSER_URL`
and a token of at least 24 characters are set; otherwise the four Phase 02
engines stay as they were.

## Interactions

Interactions are declarative steps (`wait-for`, `scroll`, `infinite-scroll`,
`load-more`, `paginate`, `expand`, `select`), at most 10 per task, each with
a bound from the contract and the task deadline, each reporting why it
stopped. Controls are refused when they look like side effects: submit
buttons, buttons in forms, disabled controls, and labels naming a purchase,
a message, a publication, an account change or money movement (buy,
checkout, add to cart or wishlist, order, pay, subscribe, sign in or out,
register, delete, post, send, message, reply, comment, share, follow, like,
vote, review, save, update, edit, settings, account, password, confirm,
cancel, transfer, donate, …). `select` passes the same checks. Once the page
has loaded, only `paginate` may move it, only within its origin; links to
another origin are refused before the click, and any other navigation a
step or a script starts is refused before a fetch, leaving the page in
place (SD-044). No script from users, pages or models is ever run; steps
cannot carry one.

**Limits:** the label check is a list of words, not an understanding of the
page; a control that performs a side effect without saying so could be
clicked. Every request it causes is still a GET or HEAD through the egress
(a POST, PUT or DELETE is refused), so a click cannot submit data to the
site; a site that changes state on a GET within its own origin is the
residual case. *Evidence:* the disallowed-step test in
`scraper-browser-actions.test.cjs` (both providers).

## What is stored, and what is removed first

The rendered snapshot becomes the artifact that extractors read and that is
stored as `artifact.json` under the job's tenant prefix for the retention
period (24 hours after completion, SD-032), with the other attempt's artifact
as `artifact-1.json` in automatic mode and an opt-in `screenshot.png`. The API
never serves these objects; results and exports are the only outputs.

Before storage and extraction the worker removes or blanks, **in the rendered
snapshot**:

- executable scripts and style elements;
- in JSON data blocks (`application/json`, `application/ld+json`, observed
  responses), values under keys that look like credentials (token, secret,
  password, api key, auth, session, cookie, csrf, xsrf, credential, private
  key, signature, bearer); a block that does not parse is emptied;
- values of password and hidden inputs;
- the content of meta tags whose names look like credentials;
- `data-*` attributes whose names look like credentials, and event handlers.

Nothing is fetched with credentials: no cookies are kept between tasks, no
`Set-Cookie` reaches the browser, no authorization header is sent, and
authenticated sessions stay disabled. Screenshots are taken only when asked,
of the visible viewport, of a page seen without any login.

**Limits (not universal secret detection):** redaction works on known shapes.
A secret in page text, in an attribute with an ordinary name, in an inline
value under an innocuous key, or in a URL query string is kept as the page
shows it. A screenshot shows whatever the public page shows. Use the scraper
only on pages you may collect.

**Static copies are minimized in place (SD-043).** A page acquired as served
is extracted from the full source in memory, so JSON-LD, embedded JSON and
state assignments are read as before. The stored copy keeps every element,
so every evidence locator still resolves: executable scripts and styles are
emptied (and lose `src`, `nonce` and `integrity`), JSON data blocks and
JSON-literal `window.X = …` assignments stay with sensitive keys redacted,
and the same values are cleared as in a rendered snapshot. The artifact keeps
the source's `contentHash` and `byteLength` (what evidence cites) and adds
`stored` with the copy's own hash and size. A page that cannot be minimized
is not stored. JSON, XML, feed and text artifacts are stored as read.

## Screenshots

Off by default; taken only when the request asks for one, of the visible
viewport (at most 3 MiB), of a page seen without any login (authenticated
capture is disabled). Stored as `scraper/<org>/<job>/screenshot.png` under
the job's tenant prefix and deleted with the job by the retention sweep. The
API serves no screenshot: they are **operator-only diagnostic artifacts**
today, and the result page only says one was kept. No user-viewable
screenshot evidence is offered. *Evidence:* the pipeline screenshot test,
the retention test (screenshot deleted, another workspace's untouched), the
fixture test (no `png`, `screenshot` or `artifact` export), the real-browser
UI check (stored under the job prefix, absent from the result).

## Not covered

- The Blog Studio storefront renderer still uses `--no-sandbox` (SD-038):
  a separate service and code path; the scraper has no fallback to it.
- Bandwidth is reserved per render (8 MiB) and not settled; see STATUS.
- Inside `crawler-control` the browser container can reach the scraper worker
  and the egress at the network level; both require tokens.
- Per-host delays apply to the start host; a page's subresources on other
  hosts are bounded by the task's request and byte budgets, not by host slots.
