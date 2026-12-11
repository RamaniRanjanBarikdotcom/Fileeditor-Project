# Docker networks

| Network | Services |
| --- | --- |
| `data` (internal) | Postgres, Redis, S3-compatible storage, API, conversion worker, database and storage init jobs, data relay |
| `convert` (internal) | Gotenberg, ClamAV, API, conversion worker, data relay |
| `frontend` (internal) | Next.js web, API and web relay |
| `egress` | API, conversion worker and Gotenberg |
| `blog-render` (internal) | Conversion worker and optional isolated Blog Studio renderer |
| `browser-egress` | Optional Blog Studio renderer |
| `local-data-access` | Fixed loopback port relay for the named data services and ClamAV |
| `local-web-access` | Fixed loopback port relay to the web service |

Enable the storefront renderer with the `blog-scraping` Compose profile and set
`FEATURE_BLOG_STUDIO`, `FEATURE_BLOG_STUDIO_FULL_SUITE`, and
`FEATURE_BLOG_STUDIO_SCRAPING` to `true`. The browser runs in the renderer container.
It receives HTTP(S) responses from the shared Node client via Puppeteer request
interception. Chromium's default proxy points to a closed local endpoint so
requests outside the interception path fail closed. The renderer has no Docker
network membership with Postgres, Redis, S3 storage, ClamAV or Gotenberg.

Gotenberg uses its built-in DNS-pinning proxy and private-IP deny flags for
Chromium and LibreOffice outbound requests. It shares the conversion network with
the API, worker and ClamAV and has no membership in the data network.

Native storefront workers can use `BLOG_RENDERER_URL` for a separately deployed
renderer. The Compose topology is required for container-level browser isolation.

The two relays publish only host loopback ports. Their listeners bind the
separate host-facing interfaces. Data services keep their internal networks,
and the web container keeps its application network. The data relay preserves
host access for signed downloads and HYBRID development.
