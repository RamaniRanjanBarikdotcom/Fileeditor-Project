# Platform operations

Enable FEATURE_PLATFORM_OBSERVABILITY and set PLATFORM_METRICS_TOKEN for an
internal collector. Read the rolling UTC-hour counters over authenticated HTTPS
at /api/v1/metrics. The response includes request and job histograms summarized
by product, current queue depth and failures, and month-to-date usage by
entitlement key. p95 is an upper histogram bound. An overflow bucket indicates
a p95 above 60 seconds. Redis retains the current and previous hour.

Set OTEL_EXPORTER_OTLP_LOGS_ENDPOINT to the approved collector's full logs
endpoint to receive rate-limited operational errors over OTLP HTTP JSON.
OTEL_LOGS_BEARER_TOKEN is optional for collectors that require it. The payload
contains the event type and product. Pino records request and job context
locally. Use the request ID returned in the response header for correlation.

API and standalone Blog Studio expose /health/live and /health/ready and their /api/v1 aliases.
Web and the storefront renderer expose /health/live and /health/ready.
Set WORKER_HEALTH_PORT to expose the same worker probes. Worker readiness
requires running consumers, Redis connectivity, and the engines required by
native document workers. The health listener defaults to loopback.

## Managed cost limits

Enable FEATURE_COST_GUARDS after choosing both global and per-organization
monthly AI budgets. Set the three operation cost estimates to conservative
maximum prices in USD. Price text requests using up to 128,000 input bytes and
8,192 completion tokens per request, embedding requests using up to 128,000
input bytes, and images using the most expensive supported single image size.
The operator must verify these maximums whenever the provider or model changes.
Requests reserve the full estimate before transmission and retain it on failed
provider responses. BYOK traffic uses the customer's own provider account.
Counters reset at the start of each UTC month. Threshold logs fire once per
organization or global budget at 80% and when the next request would exceed
the budget or usage reaches 100%. Managed AI declines requests when Redis or
the required cost settings are unavailable.

## Public read cache and cursor paging

FEATURE_PLATFORM_READ_CACHE enables 30-second caches for public tools,
products, the product registry, and platform pricing. Entitlements use the
existing organization-scoped versioned cache. Product creation changes the
catalog cache generation. After publishing or editing tool, catalog or plan
metadata through an approved offline operator process, rotate the corresponding
generation. Use the approved Redis connection for these commands.

```sh
redis-cli -u "$REVIEWED_REDIS_URL" SET platform:public-cache:tools:version "$(uuidgen)"
redis-cli -u "$REVIEWED_REDIS_URL" SET platform:public-cache:catalog:version "$(uuidgen)"
redis-cli -u "$REVIEWED_REDIS_URL" SET platform:public-cache:plans:version "$(uuidgen)"
redis-cli -u "$REVIEWED_REDIS_URL" SET platform:public-cache:registry:version "$(uuidgen)"
```

With FEATURE_CURSOR_PAGINATION enabled, request the first page with
`after=start` and pass the returned `nextCursor` for the next page. Sizes from
1 to 100 are supported. Docs files, conversions and Memory records accept
`pageSize`. Catalog, storefront order and license records, Blog Studio, other
Memory collections, and Invoice collections accept `limit`. Legacy callers
continue with their existing query and response shapes. A change to filters or
sort order starts a new cursor sequence. Whole-selection reports, such as the
stock-level summary, retain their aggregate response.

FEATURE_STREAM_TEXT_OUTPUT enables output validation and spooling on disk for
text formats. The worker streams each validated file to storage and removes
the temporary directory after success, timeout or failure. Parsers that need
random access retain bounded buffering. Gotenberg manages reusable Chromium and
LibreOffice processes. The isolated storefront renderer uses a fresh browser
per request.
