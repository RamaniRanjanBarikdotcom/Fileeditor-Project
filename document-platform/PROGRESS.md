# FIXES progress

Branch `fix/security-hardening`. The initial checkout contained local edits in
Compose, the web workspace and documentation. The task commits exclude those
unrelated edits. The encrypted-PDF fixture generated for P3 contains synthetic
data.

## Verification

| Check | Baseline | Final |
| --- | --- | --- |
| `corepack pnpm install` | Passed using Node 24 and Corepack. | Passed with the frozen lockfile. |
| `corepack pnpm typecheck` | Clean install needed workspace build output. Passed after build. | Passed. |
| `corepack pnpm lint` | Passed. | Passed. |
| `corepack pnpm test` | Existing web test required a missing encrypted-PDF fixture. Native tests needed PyMuPDF and python-docx on the host. | 182 passed and two Poppler cases skipped on the host after restoring the fixture. |
| `corepack pnpm build` | Passed. | Passed. |
| Compose configuration, startup and smoke | Configuration parsed. Docker Desktop needed to start before accessing the daemon. | Configuration, image builds, local startup and both PDF smoke flows passed. Chromium isolation and host web access passed in live Docker checks. |

## Tasks

| Task | Status | Commit | Tests added | Files and notes |
| --- | --- | --- | --- | --- |
| 1. Pinned outbound HTTP | DONE | `92f0a55` | DNS answer changes, mixed answers, redirects and streamed cap | `packages/url-security` pins OS resolver results and enforces timeouts. |
| 2. IP coverage | DONE | `46e8882` | Address and hostname tables | `packages/url-security` rejects private, reserved and IPv6 transition ranges. |
| 3. Redacted URL errors | DONE | `cf19c21` | API error response | API exception filter and worker error messages. Warnings retain blocked addresses on the server. |
| 4. Outbound request audit | DONE | `20a2d2a`, `798a2b5`, `a9f3d02` | Cross-origin credentials, page base and image localization | API safe Axios transport, Blog Studio, worker URL capture and AI providers. See the audit below. |
| 5. Scraper worker | DONE | `c5774a7` | Browser request denial and existing product extraction tests | API queue client, Blog engine extraction, worker consumer and Docker images. |
| 6. Docker segmentation | DONE | `baa9468`, `1d351d1` | Compose configuration and live Chromium denial | Isolated renderer, fixed loopback relays and network documentation. Chromium and container DNS could not reach Postgres, Redis or MinIO. |
| 7. Production startup secrets | DONE | `29f848b`, `9b9ab83` | Secret, decoded DB password and secure cookie cases | Shared validator runs before API and worker startup. |
| 8. Tier upload limits | DONE | `ea63392` | 30 MiB anonymous multipart rejection | Upload interceptor, plan access, worker capture, shared limits and Compose defaults. Anonymous 20 MiB, free 25 MiB and paid 100 MiB. |
| 9. Resources and timeouts | DONE | `1fd6c3f` | Child-process deadline test | Compose memory/CPU limits, process-group termination, job deadlines and abortable storage. |
| 10. Worker dependencies | DONE | `8e42e97` | Compose configuration | Worker waits for its own infrastructure. |
| 11. Queue-disabled mode | DONE | `1422c5f` | Startup and conversion rejection | Verified the API already rejected server conversions before creating jobs. Native capabilities and scraper configuration now fail closed explicitly. |
| 12. Job state and recovery | DONE | `bc2b72c` | Competing delivery and terminal transition tests | Worker claims, atomic output/usage settlement, recovery and API cancellation/expiry. |
| 13. Multi-instance progress | DONE | `7139272` | Two API instances receive the same Redis notification | Worker publisher, API subscribers and polling fallback. |
| 14. Repository hygiene | DONE | `8075ef8`, `3d41124`, `30dfaa7` | Gitleaks scan and ignore checks | Root ignore, hook configuration and GitHub Actions. Removed three tracked generated entries from the index. |
| 15. MongoDB dependency | DONE | `59538d1` | Frozen install, syntax and no-organization guard | MongoDB is a dev dependency of the API importer. Import logic was aligned with the current schema. |
| 16. Feature defaults | DONE | `7877dae` | Module and route metadata checks | Compose and API defaults are opt-in. Disabled products and routes are excluded from registration. |
| 17. Quality level | DONE | `37808be` | Format mapping and API status response | Shared quality labels, API results, workspace and public converter warnings. |
| 18. Architecture documentation | DONE | `8603e35` | Links and diff checks | Architecture reference and both original blueprint notices. |
| P3. URL security tests | DONE | `e7718fe` | Real HTTP redirect fixture | The test exercises the production URL policy while redirect responses come from loopback. |
| P3. File validation tests | DONE | `799b40c` | Renamed executable, ZIP ratio, macros, SVG, malformed PDF, traversal and size | File-validation package and API upload validation. Restored the existing encrypted-PDF fixture. |
| P3. Worker lifecycle tests | DONE | `bc2b72c`, `1fd6c3f`, `b0d0e90` | Delivery, process timeout and temp cleanup | Tests cover success, failure and timeout cleanup. |
| P3. Startup validator tests | DONE | `29f848b` | Production startup config matrix | Covered by Task 7. |

## Outbound request audit

The audit covers HTTP call sites, network-capable converters, and SDKs used by
the API and worker. Paths are relative to `document-platform/`.

| Call site | Protection |
| --- | --- |
| `packages/url-security/src/safe-request.ts` Node HTTP and HTTPS transport | Safe client. Direct sockets use validated OS resolver answers. |
| `apps/api/src/files/url-inspector.service.ts` URL metadata | Safe client. HEAD inspection checks redirect targets and advertised size. |
| `apps/worker/src/adapters/web-content.ts` HTML capture and DOCX image localization | Safe client with upload-tier cap for page capture and bounded image localization. PDF rendering consumes the captured HTML. |
| `packages/blog-engine/src/storefront.ts` Shopify and WooCommerce catalogs, JSON-LD, storefront and product pages | Safe client for static fetches. Dynamic pages use the isolated renderer. |
| `apps/worker/src/storefront-renderer.ts` Puppeteer navigation and subresources | Guarded by interception. Intercepted GET and HEAD traffic is fulfilled through the safe client. Other traffic is aborted or directed to a closed proxy. |
| `apps/api/src/blog-studio/blog-website-context.service.ts` brand websites | Safe client via the outbound Axios adapter. |
| `apps/api/src/blog-studio/blog-research.service.ts` Tavily endpoint | Safe client via Axios. Result URLs are validated before use as reference links. |
| `apps/api/src/blog-studio/blog-ai.adapter.ts` AI generation and custom endpoints | Safe client via Axios. Provider calls carry credentials with redirects disabled. |
| `apps/api/src/blog-studio/blog-providers.service.ts` BYOK model discovery and provider tests | Safe client via Axios with redirects disabled. |
| `packages/blog-engine/src/providers.ts` exported provider connectivity test | Safe client with redirects disabled. |
| `apps/api/src/blog-studio/blog-images.service.ts` generation and provider-returned image URLs | Safe client for both calls. |
| `apps/api/src/blog-studio/blog-publishing.service.ts` publishing, destination verification, sync and remote post operations | Safe client via Axios with redirects disabled. |
| `apps/api/src/ai-memory/ai-provider.service.ts` chat and embedding requests | Safe client with redirects disabled. |
| `apps/worker/src/storefront-worker.ts` worker-to-renderer RPC | Internal-only deployment URL. The user URL is request data. |
| `apps/worker/src/adapters/gotenberg.ts`, `packages/pdf-render/src/index.ts`, API health and capability controllers | Internal-only configured Gotenberg endpoints. Gotenberg guards renderer and LibreOffice asset requests with its DNS-pinning proxy and private-network deny flags. |
| `apps/worker/src/adapters/pandoc.ts` document reader/writer | Sandboxed. Webpage images for DOCX are fetched by the safe client before Pandoc runs. |
| `scripts/loopback-relay.mjs` TCP forwarding | Internal-only fixed upstreams. Host ports bind to loopback. |
| `packages/storage/src/index.ts` S3 SDK | Deployment-configured bucket endpoint. Request inputs supply object keys. |
| `apps/api/src/auth/transactional-email.service.ts` Resend API | Fixed external provider endpoint. |
| API payment and authentication SDK clients | Fixed provider endpoints or operator configuration. Customer requests supply operation data. |
| `apps/web/src/lib/api.ts`, `apps/web/src/app/i/[token]/page.tsx` | Browser calls to first-party API routes. |
| `apps/blog-studio-desktop/src/main.cjs`, `apps/blog-studio-desktop/scripts/embed-license-key.mjs` | Desktop client/build-time calls to the configured platform endpoint. Calls run on the desktop or at build time. |

## Needs human

- The repository was reported public. The owner should decide whether to make
  it private and review past exposure of the Blog Studio encryption key removed
  from the example. Rotate or migrate any live key that used that example.
- If the owner chooses to rewrite history, coordinate it first and run
  `git filter-repo --path .pnpm-store/ --path .DS_Store --invert-paths` on a fresh
  clone. That command removes the two tracked junk paths. Review past secret
  exposure independently.
- Activate the local hook where Gitleaks and Lefthook are installed with
  `lefthook install`. The GitHub Actions scanner runs from the repository root.

## Follow-ups

- URL-to-PDF renders a bounded HTML capture in Gotenberg. Sites that depend on
  their original page origin for authenticated requests can render differently.
- Some native worker PDF image tests skip when Poppler is absent on the host.
  The final Docker worker passed the visual DOCX and PNG/JPG page-archive checks.
