# AppToolkitLab architecture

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
