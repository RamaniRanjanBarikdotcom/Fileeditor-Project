# AppToolkitLab target architecture

AppToolkitLab has one platform core and independently deployable products.
The core owns identity, organizations, billing, entitlements, usage, credits,
notifications, feature flags, admin and audit. Products use the
`@docconv/platform-sdk` contract for these services. Product code owns its routes,
data and worker lifecycle.

| Product | Data schema | Runtime |
| --- | --- | --- |
| Public document tools | `docs` | Next.js landing pages and browser tools, docs API and conversion workers |
| Blog Studio | `blog` | Opt-in API and generation workers |
| Invoice Studio | `invoice` | Opt-in API and scheduled automation |
| AI memory | `memory` | Opt-in API and maintenance workers |
| Scraper | `scraper` | Isolated API queue, worker and filtered egress |
| Commerce Seller Tools | `commerce` | Opt-in connectors, tenant sync workers and signed exports |
| Platform core | `platform` | NestJS API, billing events and shared SDK services |

The product registry describes routes, flags and access entitlements for the
launcher. PostgreSQL holds durable state, Redis carries queues and caches, and
S3-compatible storage holds files and time-limited exports. Products exchange
organization and user IDs through core contracts. Queue ownership, tenant
fairness and resource ceilings are deployment settings.

## Decisions

- [ADR 001 Hub-and-spoke core](adr/001-platform-core.md)
- [ADR 002 Entitlements](adr/002-entitlements.md)
- [ADR 003 Postgres schemas](adr/003-postgres-schemas.md)
- [ADR 004 Queue ownership and fairness](adr/004-queues.md)
- [ADR 005 Scraper isolation](adr/005-scraper-isolation.md)
- [ADR 006 Commerce deployment](adr/006-commerce-deployment.md)

## Current deployment

See [the baseline inventory](CURRENT-STATE.md) for existing ownership and
[Docker networks](NETWORKS.md) for the verified local topology. The following
runtime details apply during the transition.

AppToolkitLab is a pnpm workspace. The Next.js web app handles local tools in the
browser and calls the NestJS API for accounts, files, server conversion, optional
Blog Studio and AI memory, and commerce. The Electron Blog Studio desktop app
uses the API for licensing and updates. The BullMQ conversion worker executes
server conversions. An optional isolated renderer handles dynamic storefront
pages for the worker.

## Packages

- `shared-types`, `tool-registry` and `processing-core` describe formats, tools
  and processing capabilities. `conversion-router` maps formats to engines and queues.
- `file-validation`, `url-security`, `storage` and `logging` provide input
  checks, bounded outbound HTTP, object storage and structured logs.
- `blog-engine` handles generation and storefront extraction. `invoice-engine`,
  `invoice-templates` and `pdf-render` provide invoice and PDF rendering logic.

## Services and queues

Postgres stores accounts, entitlements, job status and usage. Prisma handles
schema and data access. Redis carries BullMQ jobs and progress notifications.
Conversion queues are split by engine family. The API writes jobs and outbox
events to Postgres, the worker claims deliveries atomically, and a recovery loop
restores missing deliveries. See [Conversion jobs](CONVERSION_JOBS.md).

S3-compatible storage holds quarantine, conversion and generated assets. ClamAV
scans uploads. Gotenberg provides Chromium and LibreOffice rendering. Pandoc,
Poppler, Tesseract and PDF-to-DOCX tools run in the conversion worker. Native deployments need a Pandoc build with embedded
data files for sandboxed DOCX output. Blog
generation, storefront scraping and memory jobs register when their products
are enabled. See [Docker networks](NETWORKS.md) for service connectivity.

## Deployment modes

| Mode | Runtime |
| --- | --- |
| `DOCKER_NATIVE` | Compose runs the web, API, worker and local backing services. Native conversions run in the worker. |
| `HYBRID` | Run the web, API and worker on the host with Docker backing services. Supply native engines and explicitly enable native capabilities. |
| `HOSTINGER` | Run the web and API on a Node host. With Redis disabled, the API serves browser tools and rejects server conversions before job creation. |

Compose uses `DOCKER_DATABASE_URL` for a database override. The native
`DATABASE_URL` can point to the host without changing Compose DNS routing.
