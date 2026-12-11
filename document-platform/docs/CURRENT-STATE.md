# Current state inventory

Snapshot of `72ebb8e` before the platform restructuring. Package dependencies are direct manifest declarations. Environment entries identify names and ownership only.

## Workspace

| Workspace | Owner | Purpose | Runtime dependencies | Development and peer dependencies |
| --- | --- | --- | --- | --- |
| `apps/api` | core | NestJS platform API hosting accounts and product routes | `@docconv/blog-engine`, `@docconv/conversion-router`, `@docconv/file-validation`, `@docconv/invoice-engine`, `@docconv/invoice-templates`, `@docconv/logging`, `@docconv/pdf-render`, `@docconv/processing-core`, `@docconv/shared-types`, `@docconv/storage`, `@docconv/tool-registry`, `@docconv/url-security`, `@nestjs/bullmq`, `@nestjs/common`, `@nestjs/config`, `@nestjs/core`, `@nestjs/jwt`, `@nestjs/passport`, `@nestjs/platform-express`, `@nestjs/swagger`, `@nestjs/throttler`, `@prisma/client`, `axios`, `bcrypt`, `bullmq`, `cheerio`, `class-transformer`, `class-validator`, `cookie-parser`, `helmet`, `ioredis`, `multer`, `passport`, `passport-jwt`, `pino`, `razorpay`, `reflect-metadata`, `rxjs`, `sheetjs-style`, `stripe`, `uuid` | `@nestjs/cli`, `@nestjs/schematics`, `@nestjs/testing`, `@types/bcrypt`, `@types/cookie-parser`, `@types/express`, `@types/multer`, `@types/node`, `@types/passport-jwt`, `@types/uuid`, `mongodb`, `prisma`, `ts-node`, `ts-node-dev`, `typescript` |
| `apps/blog-studio-desktop` | blog | Electron editor, local projects and platform license client | `@docconv/blog-engine`, `electron-updater` | `electron`, `electron-builder` |
| `apps/web` | shared | Next.js hub, public tools and product interfaces | `@docconv/invoice-engine`, `@docconv/invoice-templates`, `@docconv/processing-core`, `@docconv/shared-types`, `@docconv/tool-registry`, `@fontsource-variable/geist`, `@monaco-editor/react`, `@tiptap/extension-color`, `@tiptap/extension-font-family`, `@tiptap/extension-image`, `@tiptap/extension-table`, `@tiptap/extension-text-align`, `@tiptap/extension-text-style`, `@tiptap/extension-underline`, `@tiptap/react`, `@tiptap/starter-kit`, `axios`, `class-variance-authority`, `clsx`, `date-fns`, `lucide-react`, `next`, `pdf-lib`, `pdfjs-dist`, `react`, `react-dom`, `react-pdf`, `tailwind-merge`, `tailwindcss`, `tailwindcss-animate` | `@tailwindcss/postcss`, `@types/node`, `@types/react`, `@types/react-dom`, `oxlint`, `typescript` |
| `apps/worker` | docs / scraper | BullMQ document conversion and isolated storefront rendering | `@docconv/blog-engine`, `@docconv/conversion-router`, `@docconv/logging`, `@docconv/shared-types`, `@docconv/storage`, `@docconv/url-security`, `@prisma/client`, `@types/pdf-parse`, `axios`, `bullmq`, `cheerio`, `docx`, `dotenv`, `form-data`, `ioredis`, `jszip`, `pdf-lib`, `pdf-parse`, `pdf2docx`, `pino`, `puppeteer`, `sheetjs-style` | `@types/node`, `ts-node-dev`, `typescript` |
| `packages/blog-engine` | blog / scraper | Blog generation providers, prompts and storefront extraction | `@docconv/url-security`, `cheerio` | — |
| `packages/conversion-router` | docs | Chooses conversion engines and queues | `@docconv/shared-types` | — |
| `packages/file-validation` | docs / shared | Validates input and archive safety | `@docconv/shared-types` | — |
| `packages/invoice-engine` | invoice | Calculates invoice and accounting values | — | — |
| `packages/invoice-templates` | invoice | Renders invoice HTML and template options | `@docconv/invoice-engine`, `qrcode` | `@types/qrcode` |
| `packages/logging` | shared | Structured service logging | `pino`, `pino-pretty` | — |
| `packages/pdf-render` | shared | Client for HTML and office rendering | — | — |
| `packages/processing-core` | docs | Defines processing capabilities and selection | `@docconv/shared-types`, `@docconv/tool-registry` | — |
| `packages/shared-types` | shared | DTOs and shared runtime rules | — | — |
| `packages/storage` | shared | S3-compatible storage and signed links | `@aws-sdk/client-s3`, `@aws-sdk/lib-storage`, `@aws-sdk/s3-request-presigner`, `@docconv/shared-types` | — |
| `packages/tool-registry` | docs | Free tool capabilities, format metadata and metering keys | `@docconv/shared-types` | — |
| `packages/url-security` | shared | Outbound URL checks, DNS pinning and fetch limits | `ipaddr.js` | `@types/node`, `typescript` |

## NestJS modules

| Module | Owner | Source |
| --- | --- | --- |
| `AiMemoryModule` | memory | `apps/api/src/ai-memory/ai-memory.module.ts` |
| `AiProviderModule` | shared | `apps/api/src/ai-memory/ai-provider.module.ts` |
| `AppModule` | core | `apps/api/src/app.module.ts` |
| `AuthModule` | core | `apps/api/src/auth/auth.module.ts` |
| `BlogStudioModule` | blog / scraper | `apps/api/src/blog-studio/blog-studio.module.ts` |
| `CapabilitiesModule` | docs | `apps/api/src/capabilities/capabilities.module.ts` |
| `CatalogModule` | commerce | `apps/api/src/catalog/catalog.module.ts` |
| `CommerceModule` | commerce | `apps/api/src/commerce/commerce.module.ts` |
| `PrismaModule` | shared | `apps/api/src/common/prisma.module.ts` |
| `ConversionsModule` | docs | `apps/api/src/conversions/conversions.module.ts` |
| `DownloadsModule` | core | `apps/api/src/downloads/downloads.module.ts` |
| `EventsModule` | docs | `apps/api/src/events/events.module.ts` |
| `FeatureFlagsModule` | core | `apps/api/src/feature-flags/feature-flags.module.ts` |
| `FilesModule` | docs | `apps/api/src/files/files.module.ts` |
| `HealthModule` | core | `apps/api/src/health/health.module.ts` |
| `InvoicingModule` | invoice | `apps/api/src/invoicing/invoicing.module.ts` |
| `LicensesModule` | core | `apps/api/src/licenses/licenses.module.ts` |
| `OrganizationsModule` | core | `apps/api/src/organizations/organizations.module.ts` |
| `PaymentsModule` | core | `apps/api/src/payments/payments.module.ts` |
| `PresetsModule` | docs | `apps/api/src/presets/presets.module.ts` |
| `SaasPlansModule` | core | `apps/api/src/saas-plans/saas-plans.module.ts` |
| `TemplatesModule` | docs | `apps/api/src/templates/templates.module.ts` |
| `ToolsModule` | docs | `apps/api/src/tools/tools.module.ts` |
| `UsersModule` | core | `apps/api/src/users/users.module.ts` |

## Prisma models

All existing models are in Postgres `public` at this snapshot.

| Model | Table | Owner |
| --- | --- | --- |
| `User` | `users` | core |
| `RefreshSession` | `refresh_sessions` | core |
| `EmailVerificationToken` | `email_verification_tokens` | core |
| `PasswordResetToken` | `password_reset_tokens` | core |
| `SubscriptionPlan` | `subscription_plans` | core |
| `Organization` | `organizations` | core |
| `OrganizationMember` | `organization_members` | core |
| `Subscription` | `subscriptions` | core |
| `SubscriptionEvent` | `subscription_events` | core |
| `Tool` | `tools` | docs |
| `QuotaReservation` | `quota_reservations` | docs |
| `Product` | `products` | commerce (platform sales catalog) |
| `Price` | `prices` | commerce (platform sales catalog) |
| `BlogDocument` | `blog_documents` | blog |
| `BlogGenerationJob` | `blog_generation_jobs` | blog |
| `BlogSource` | `blog_sources` | blog |
| `BlogImage` | `blog_images` | blog |
| `BlogExport` | `blog_exports` | blog |
| `BlogRevision` | `blog_revisions` | blog |
| `BlogProviderCredential` | `blog_provider_credentials` | blog |
| `BlogPromptTemplate` | `blog_prompt_templates` | blog |
| `BlogStudioSetting` | `blog_studio_settings` | blog |
| `BlogDestination` | `blog_destinations` | blog |
| `BlogCategoryMapping` | `blog_category_mappings` | blog |
| `BlogPublication` | `blog_publications` | blog |
| `BlogRemotePost` | `blog_remote_posts` | blog |
| `BlogSchedule` | `blog_schedules` | blog |
| `BlogScheduleRun` | `blog_schedule_runs` | blog |
| `BlogCsvImport` | `blog_csv_imports` | blog |
| `BlogProductCollection` | `blog_product_collections` | blog / scraper |
| `BlogProduct` | `blog_products` | blog / scraper |
| `BlogNotification` | `blog_notifications` | blog |
| `BlogStudioPermission` | `blog_studio_permissions` | blog |
| `SaasSubscription` | `saas_subscriptions` | core |
| `SaasPlan` | `saas_plans` | core |
| `SaasPlanPrice` | `saas_plan_prices` | core |
| `SaasUsageCounter` | `saas_usage_counters` | core |
| `SaasUsageWindow` | `saas_usage_windows` | core |
| `SaasUsageReservation` | `saas_usage_reservations` | core |
| `SaasUsageRecord` | `saas_usage_records` | core |
| `AiModelPrice` | `ai_model_prices` | core |
| `ProductRelease` | `product_releases` | core |
| `Cart` | `carts` | commerce (platform sales catalog) |
| `CartItem` | `cart_items` | commerce (platform sales catalog) |
| `Order` | `orders` | commerce (platform sales catalog) |
| `OrderItem` | `order_items` | commerce (platform sales catalog) |
| `Entitlement` | `entitlements` | core |
| `LicenseKey` | `license_keys` | core |
| `LicenseActivation` | `license_activations` | core |
| `DownloadLog` | `download_logs` | core |
| `WebhookEvent` | `webhook_events` | core |
| `StoredFile` | `stored_files` | docs |
| `ConversionJob` | `conversion_jobs` | docs |
| `ConversionEvent` | `conversion_events` | docs |
| `OutboxEvent` | `outbox_events` | shared (docs and blog) |
| `Template` | `templates` | docs |
| `ConversionPreset` | `conversion_presets` | docs |
| `ApiKey` | `api_keys` | core |
| `UsageRecord` | `usage_records` | docs |
| `AuditLog` | `audit_logs` | core |
| `AiProject` | `ai_projects` | memory |
| `AiConversation` | `ai_conversations` | memory |
| `AiMessage` | `ai_messages` | memory |
| `AiMemory` | `ai_memories` | memory |
| `AiSessionSummary` | `ai_session_summaries` | memory |
| `InvBusiness` | `inv_businesses` | invoice |
| `InvSeries` | `inv_series` | invoice |
| `InvContact` | `inv_contacts` | invoice |
| `InvItem` | `inv_items` | invoice |
| `InvDocument` | `inv_documents` | invoice |
| `InvDocumentLine` | `inv_document_lines` | invoice |
| `InvPayment` | `inv_payments` | invoice |
| `InvShareLink` | `inv_share_links` | invoice |
| `InvWarehouse` | `inv_warehouses` | invoice |
| `InvStockLevel` | `inv_stock_levels` | invoice |
| `InvStockMovement` | `inv_stock_movements` | invoice |
| `InvGoodsReceipt` | `inv_goods_receipts` | invoice |
| `InvRecurringProfile` | `inv_recurring_profiles` | invoice |

## Queues and scheduling

| Queue or scheduler | Owner | Producer and consumer |
| --- | --- | --- |
| `conversion-html` | Docs | API transactional outbox and conversion worker |
| `conversion-office` | Docs | API transactional outbox and conversion worker |
| `conversion-markdown` | Docs | API transactional outbox and conversion worker |
| `conversion-data` | Docs | API transactional outbox and conversion worker |
| `conversion-document` | Docs | API transactional outbox and conversion worker |
| `conversion-image` | Docs | API transactional outbox and conversion worker |
| `conversion-pdf` | Docs | API transactional outbox and conversion worker |
| `blog-studio-generation` | Blog | Blog outbox and delayed schedules, consumed by the API Blog Studio processor |
| `blog-scrape` | Scraper / blog | Blog Studio enqueues, worker consumes and invokes the optional isolated renderer |
| `ai-memory` | Memory | Per-message extraction, on-demand summaries and deduplicated daily retention cleanup |
| Conversion outbox interval | Docs | API polls durable outbox every two seconds |
| Temporary data cleanup | Docs | API expires stale jobs and stored files |
| Conversion recovery | Docs | Worker reconciles orphaned and overdue jobs every 30 seconds |
| Conversion cancellation and heartbeat | Docs | Worker polls each active job and periodically writes its health heartbeat |
| Blog outbox and cancellation polling | Blog | API dispatches durable generation records and watches in-flight requests |
| Blog scheduled publish | Blog | One-off delayed jobs use the Blog generation queue |
| Recurring invoices and payment reminders | Invoice | In-process automation service runs a configurable interval |
| Conversion progress SSE fallback | Docs | API polls job state if updates are absent |

## Environment variables

Names below come from application code, worker code, project scripts, Compose, Docker and workflows at the snapshot. Secret values are omitted.

### Blog and scraper

`BLOG_IMAGE_CREDITS`, `BLOG_IMAGE_MODEL`, `BLOG_RENDERER_CPUS`, `BLOG_RENDERER_MEM_LIMIT`, `BLOG_RENDERER_URL`, `BLOG_SCRAPER_MAX_BROWSERS`, `BLOG_STUDIO_ENCRYPTION_KEY`, `BLOG_STUDIO_LICENSE_PUBLIC_KEY`, `FEATURE_BLOG_DESKTOP_SALES`, `FEATURE_BLOG_STUDIO`, `FEATURE_BLOG_STUDIO_ANALYTICS`, `FEATURE_BLOG_STUDIO_BYOK`, `FEATURE_BLOG_STUDIO_CHECKOUT`, `FEATURE_BLOG_STUDIO_FULL_SUITE`, `FEATURE_BLOG_STUDIO_IMAGES`, `FEATURE_BLOG_STUDIO_PUBLISHING`, `FEATURE_BLOG_STUDIO_SCHEDULER`, `FEATURE_BLOG_STUDIO_SCRAPING`, `FEATURE_BLOG_STUDIO_SYNC`, `MONGODB_URI`, `TAVILY_API_KEY`.

### Build, release and diagnostics

`CI`, `GITHUB_STEP_SUMMARY`, `GITHUB_TOKEN`, `GITLEAKS_VERSION`, `PUPPETEER_EXECUTABLE_PATH`, `PUPPETEER_SKIP_DOWNLOAD`, `TEST_URL`.

### Docs and rendering

`CHROMIUM_NETWORK_IDLE`, `CHROMIUM_WAIT_DELAY`, `CLAMAV_CPUS`, `CLAMAV_ENABLED`, `CLAMAV_HOST`, `CLAMAV_MEM_LIMIT`, `CLAMAV_PORT`, `CONVERSION_QUEUE_RECOVERY_MS`, `CONVERSION_TIMEOUT_MS`, `DOCX_COMPATIBILITY_VALIDATION_REQUIRED`, `DOCX_VALIDATION_TIMEOUT_MS`, `FEATURE_ANONYMOUS_USAGE`, `FEATURE_PUBLIC_TOOLS`, `GOTENBERG_CPUS`, `GOTENBERG_MAX_RETRIES`, `GOTENBERG_MEM_LIMIT`, `GOTENBERG_URL`, `LIBREOFFICE_BIN`, `MAX_ANONYMOUS_UPLOAD_SIZE_BYTES`, `MAX_FREE_UPLOAD_SIZE_BYTES`, `MAX_PAID_UPLOAD_SIZE_BYTES`, `MAX_TRANSPORT_UPLOAD_SIZE_BYTES`, `MAX_UPLOAD_SIZE_BYTES`, `OCR_LANGUAGES`, `PDF2DOCX_BIN`, `PDF2DOCX_PYTHON`, `PDF_FIXED_DOCX_PYTHON`, `PDF_FIXED_DOCX_SCRIPT`, `PDF_OPS_PYTHON`, `PDF_OPS_TIMEOUT_MS`, `PDF_TO_DOCX_ENGINE`, `PROCESSING_BROWSER_ENABLED`, `PROCESSING_NATIVE_ENABLED`, `PROCESSING_NODE_ENABLED`, `TEMP_FILE_CLEANUP_INTERVAL_MS`, `TEMP_FILE_MAX_TTL_SECONDS`, `URL_CONVERSION_TIMEOUT_MS`, `URL_FETCH_TIMEOUT_MS`, `URL_MAX_DOWNLOAD_BYTES`, `URL_MAX_REDIRECTS`.

### Invoice

`FEATURE_INVENTORY`, `FEATURE_INVOICING`, `FEATURE_INVOICING_CHECKOUT`, `INVOICING_AUTOMATION`, `INVOICING_AUTOMATION_INTERVAL_MS`, `MAX_IMPORT_ROWS`.

### Licensing and desktop

`LICENSE_ENCRYPTION_KEY`, `LICENSE_SIGNING_PRIVATE_KEY`.

### Memory

`MEMORY_AUTO_EXTRACTION_ENABLED`, `MEMORY_BUDGET_CODE_CONTEXT`, `MEMORY_BUDGET_LONG_TERM`, `MEMORY_BUDGET_PROJECT_SUMMARY`, `MEMORY_BUDGET_RECENT_MESSAGES`, `MEMORY_BUDGET_SESSION_SUMMARY`, `MEMORY_BUDGET_TOTAL`, `MEMORY_CANDIDATE_LIMIT`, `MEMORY_CONFLICT_THRESHOLD`, `MEMORY_DELETED_RETENTION_DAYS`, `MEMORY_DUPLICATE_THRESHOLD`, `MEMORY_ENABLED`, `MEMORY_MINIMUM_IMPORTANCE`, `MEMORY_PROJECT_SUMMARIES_ENABLED`, `MEMORY_PROJECT_SUMMARY_REFRESH_MINUTES`, `MEMORY_RAW_MESSAGE_RETENTION_DAYS`, `MEMORY_RECENT_MESSAGE_LIMIT`, `MEMORY_RETRIEVED_LIMIT`, `MEMORY_SESSION_SUMMARIES_ENABLED`, `MEMORY_SESSION_SUMMARY_MESSAGE_INCREMENT`, `MEMORY_SESSION_SUMMARY_RETENTION_DAYS`, `MEMORY_SUMMARY_MESSAGE_THRESHOLD`, `MEMORY_WEIGHT_IMPORTANCE`, `MEMORY_WEIGHT_PINNED`, `MEMORY_WEIGHT_RECENCY`, `MEMORY_WEIGHT_SEMANTIC`, `MEMORY_WEIGHT_TASK`, `MEMORY_WEIGHT_USEFULNESS`.

### Platform and web

`ALLOW_ADMIN_SEED_IN_PRODUCTION`, `API`, `API_CPUS`, `API_MEM_LIMIT`, `API_URL`, `APPTOOLKITLAB_API_URL`, `APP_URL`, `AUTH_THROTTLE_PER_MINUTE`, `BASE_CSS`, `CHECKOUT_RETURN_ORIGINS`, `COOKIE_SECURE`, `CORS_ORIGIN`, `DEPLOYMENT_MODE`, `DOC_TEST_RESULT`, `E2E_API_URL`, `E2E_DATABASE_URL`, `E2E_ORIGIN`, `E2E_STORAGE_INTERNAL_ENDPOINT`, `EMAIL_FROM`, `ENCRYPTION_KEY`, `FEATURE_ADMIN_PORTAL`, `FEATURE_API_KEYS`, `FEATURE_TEAMS`, `FONT_STACK`, `INTERNAL_API_URL`, `IP_HMAC_SECRET`, `JOB_BACKEND`, `JWT_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `JWT_REFRESH_SECRET`, `JWT_SECRET`, `LOG_LEVEL`, `MARKDOWN_PRINT_CSS`, `MAX_CONVERSION_ATTEMPTS`, `MAX_FILENAME_LENGTH`, `MAX_OCR_PAGES`, `MAX_OUTPUT_SIZE_BYTES`, `MAX_PDF_IMAGE_PAGES`, `NEXT_PUBLIC_SITE_URL`, `NODE_ENV`, `ORG_ID`, `ORIGIN`, `PATH`, `PORT`, `PUBLIC_WEB_URL`, `RESEND_API_KEY`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SERVER_POPPLER_REQUIRED`, `SOFFICE_BIN`, `SWAGGER_ENABLED`, `TESSDATA_PREFIX`, `TMPDIR`, `TRUST_PROXY`.

### Platform billing and commerce

`FEATURE_RAZORPAY`, `FEATURE_STORE_CHECKOUT`, `FEATURE_STRIPE`, `FEATURE_SUBSCRIPTIONS`, `RAZORPAY_BLOG_STUDIO_PLAN_ID`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `STRIPE_BLOG_STUDIO_PRICE_ID`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.

### Shared AI

`AI_API_KEY`, `AI_BASE_URL`, `AI_CHAT_MODEL`, `AI_EMBEDDING_MODEL`, `AI_PROVIDER`, `AI_REQUEST_TIMEOUT_MS`.

### Shared infrastructure

`DATABASE_URL`, `DOCKER_DATABASE_URL`, `MINIO_ROOT_PASSWORD`, `MINIO_ROOT_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD`, `POSTGRES_USER`, `REDIS_ENABLED`, `REDIS_HOST`, `REDIS_PASSWORD`, `REDIS_PORT`, `REDIS_URL`, `STORAGE_ACCESS_KEY`, `STORAGE_BUCKET_INPUTS`, `STORAGE_BUCKET_OUTPUTS`, `STORAGE_BUCKET_PREVIEWS`, `STORAGE_BUCKET_QUARANTINE`, `STORAGE_BUCKET_TEMPLATES`, `STORAGE_ENDPOINT`, `STORAGE_FORCE_PATH_STYLE`, `STORAGE_PUBLIC_ENDPOINT`, `STORAGE_REGION`, `STORAGE_SECRET_KEY`, `WORKER_CPUS`, `WORKER_MEM_LIMIT`.

## Outbound integrations

| Integration | Owner | Current use |
| --- | --- | --- |
| Stripe and Razorpay | Core billing | Checkout, SaaS subscriptions, webhooks and payment status |
| Resend | Core email | Transactional authentication email and invoice notifications |
| OpenAI and compatible HTTP APIs, Anthropic, Google and configurable BYOK endpoints | Shared AI / blog / memory | Text generation, image generation, embeddings and provider validation |
| Tavily | Blog | Website research |
| Shopify and WooCommerce | Blog / scraper | Public product catalog and storefront extraction |
| Configured publishing destinations | Blog | Publish, sync and remote-post management |
| Public URL hosts | Docs / scraper | Bounded HTTP and renderer requests through validated network paths |
| Gotenberg and ClamAV | Shared infrastructure | Rendering and upload scanning |
| S3-compatible storage | Shared infrastructure | Assets, signed download URLs and multipart storage |
| Postgres and Redis | Shared infrastructure | Durable application state, queues, progress and quotas |
| GitHub releases and the AppToolkitLab API | Desktop / licensing | Application updates, downloads and license validation |
| MongoDB | Blog import | Optional one-time legacy importer in the API workspace |

MongoDB is an API workspace development dependency. The legacy importer still uses it. Remove it only after retiring that import path. See [legacy import](LEGACY_MONGO_IMPORT.md).

The [outbound security audit](../PROGRESS.md) lists individual transport call sites.
