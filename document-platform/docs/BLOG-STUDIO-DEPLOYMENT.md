# Blog Studio deployment

Start the standalone workspace from the platform root after installation,
Prisma generation and a normal workspace build.

```sh
corepack pnpm build
FEATURE_BLOG_STUDIO=true BLOG_CORE_API_URL=http://127.0.0.1:4201 \
  corepack pnpm --filter @docconv/blog-studio-api start
curl -fsS http://127.0.0.1:4203/api/v1/health/live
```

Set `FEATURE_BLOG_STUDIO_EXTERNAL=true` in the core API configuration.
Keep `FEATURE_BLOG_STUDIO=true` in both services so core feature discovery
and billing routes stay available. Set `BLOG_STUDIO_API_URL` in the web build
environment to route product requests to the standalone service. Keep the
core API origin in `INTERNAL_API_URL`. The two services use the same
identity and session configuration. The Blog API passes the caller's
existing authorization to the configured core API for PDF and DOCX exports.

The Blog API hosts the generation consumer, scheduling and publishing.
Set `WORKER_QUEUES=blog:scrape-storefront` on a conversion-worker image for
storefront work on an approved deployment target. Keep the existing
isolated renderer configured on that worker.

[Next.js proxy rewrite configuration](https://nextjs.org/docs/app/api-reference/config/next-config-js/rewrites)
