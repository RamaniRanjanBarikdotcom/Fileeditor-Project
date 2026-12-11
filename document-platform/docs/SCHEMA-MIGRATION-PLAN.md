# Existing Postgres table relocation

**NEEDS HUMAN.** The deployed migration only creates schemas. This review draft
describes possible table moves. Keep the migration, generator changes, privilege
updates, and application cutover together in an owner-approved maintenance window.

## Inventory and candidate statements

C1 applies zero rows of this table. The chosen destination for existing Blog
Studio scraper inputs is `blog` because those records represent Blog Studio
collections. The shared legacy outbox has a core destination. New scraper
jobs will have their own storage.

| Current table | Proposed destination | Candidate SQL |
| --- | --- | --- |
| `public.users` | `platform.users` | `ALTER TABLE public.users SET SCHEMA platform;` |
| `public.refresh_sessions` | `platform.refresh_sessions` | `ALTER TABLE public.refresh_sessions SET SCHEMA platform;` |
| `public.email_verification_tokens` | `platform.email_verification_tokens` | `ALTER TABLE public.email_verification_tokens SET SCHEMA platform;` |
| `public.password_reset_tokens` | `platform.password_reset_tokens` | `ALTER TABLE public.password_reset_tokens SET SCHEMA platform;` |
| `public.subscription_plans` | `platform.subscription_plans` | `ALTER TABLE public.subscription_plans SET SCHEMA platform;` |
| `public.organizations` | `platform.organizations` | `ALTER TABLE public.organizations SET SCHEMA platform;` |
| `public.organization_members` | `platform.organization_members` | `ALTER TABLE public.organization_members SET SCHEMA platform;` |
| `public.subscriptions` | `platform.legacy_subscriptions` | `ALTER TABLE public.subscriptions RENAME TO legacy_subscriptions; ALTER TABLE public.legacy_subscriptions SET SCHEMA platform;` |
| `public.subscription_events` | `platform.subscription_events` | `ALTER TABLE public.subscription_events SET SCHEMA platform;` |
| `public.tools` | `docs.tools` | `ALTER TABLE public.tools SET SCHEMA docs;` |
| `public.quota_reservations` | `docs.quota_reservations` | `ALTER TABLE public.quota_reservations SET SCHEMA docs;` |
| `public.products` | `commerce.legacy_products` | `ALTER TABLE public.products RENAME TO legacy_products; ALTER TABLE public.legacy_products SET SCHEMA commerce;` |
| `public.prices` | `commerce.prices` | `ALTER TABLE public.prices SET SCHEMA commerce;` |
| `public.blog_documents` | `blog.blog_documents` | `ALTER TABLE public.blog_documents SET SCHEMA blog;` |
| `public.blog_generation_jobs` | `blog.blog_generation_jobs` | `ALTER TABLE public.blog_generation_jobs SET SCHEMA blog;` |
| `public.blog_sources` | `blog.blog_sources` | `ALTER TABLE public.blog_sources SET SCHEMA blog;` |
| `public.blog_images` | `blog.blog_images` | `ALTER TABLE public.blog_images SET SCHEMA blog;` |
| `public.blog_exports` | `blog.blog_exports` | `ALTER TABLE public.blog_exports SET SCHEMA blog;` |
| `public.blog_revisions` | `blog.blog_revisions` | `ALTER TABLE public.blog_revisions SET SCHEMA blog;` |
| `public.blog_provider_credentials` | `blog.blog_provider_credentials` | `ALTER TABLE public.blog_provider_credentials SET SCHEMA blog;` |
| `public.blog_prompt_templates` | `blog.blog_prompt_templates` | `ALTER TABLE public.blog_prompt_templates SET SCHEMA blog;` |
| `public.blog_studio_settings` | `blog.blog_studio_settings` | `ALTER TABLE public.blog_studio_settings SET SCHEMA blog;` |
| `public.blog_destinations` | `blog.blog_destinations` | `ALTER TABLE public.blog_destinations SET SCHEMA blog;` |
| `public.blog_category_mappings` | `blog.blog_category_mappings` | `ALTER TABLE public.blog_category_mappings SET SCHEMA blog;` |
| `public.blog_publications` | `blog.blog_publications` | `ALTER TABLE public.blog_publications SET SCHEMA blog;` |
| `public.blog_remote_posts` | `blog.blog_remote_posts` | `ALTER TABLE public.blog_remote_posts SET SCHEMA blog;` |
| `public.blog_schedules` | `blog.blog_schedules` | `ALTER TABLE public.blog_schedules SET SCHEMA blog;` |
| `public.blog_schedule_runs` | `blog.blog_schedule_runs` | `ALTER TABLE public.blog_schedule_runs SET SCHEMA blog;` |
| `public.blog_csv_imports` | `blog.blog_csv_imports` | `ALTER TABLE public.blog_csv_imports SET SCHEMA blog;` |
| `public.blog_product_collections` | `blog.blog_product_collections` | `ALTER TABLE public.blog_product_collections SET SCHEMA blog;` |
| `public.blog_products` | `blog.blog_products` | `ALTER TABLE public.blog_products SET SCHEMA blog;` |
| `public.blog_notifications` | `blog.blog_notifications` | `ALTER TABLE public.blog_notifications SET SCHEMA blog;` |
| `public.blog_studio_permissions` | `blog.blog_studio_permissions` | `ALTER TABLE public.blog_studio_permissions SET SCHEMA blog;` |
| `public.saas_subscriptions` | `platform.saas_subscriptions` | `ALTER TABLE public.saas_subscriptions SET SCHEMA platform;` |
| `public.saas_plans` | `platform.saas_plans` | `ALTER TABLE public.saas_plans SET SCHEMA platform;` |
| `public.saas_plan_prices` | `platform.saas_plan_prices` | `ALTER TABLE public.saas_plan_prices SET SCHEMA platform;` |
| `public.saas_usage_counters` | `platform.saas_usage_counters` | `ALTER TABLE public.saas_usage_counters SET SCHEMA platform;` |
| `public.saas_usage_windows` | `platform.saas_usage_windows` | `ALTER TABLE public.saas_usage_windows SET SCHEMA platform;` |
| `public.saas_usage_reservations` | `platform.saas_usage_reservations` | `ALTER TABLE public.saas_usage_reservations SET SCHEMA platform;` |
| `public.saas_usage_records` | `platform.saas_usage_records` | `ALTER TABLE public.saas_usage_records SET SCHEMA platform;` |
| `public.ai_model_prices` | `platform.ai_model_prices` | `ALTER TABLE public.ai_model_prices SET SCHEMA platform;` |
| `public.product_releases` | `platform.product_releases` | `ALTER TABLE public.product_releases SET SCHEMA platform;` |
| `public.carts` | `commerce.carts` | `ALTER TABLE public.carts SET SCHEMA commerce;` |
| `public.cart_items` | `commerce.cart_items` | `ALTER TABLE public.cart_items SET SCHEMA commerce;` |
| `public.orders` | `commerce.legacy_orders` | `ALTER TABLE public.orders RENAME TO legacy_orders; ALTER TABLE public.legacy_orders SET SCHEMA commerce;` |
| `public.order_items` | `commerce.legacy_order_items` | `ALTER TABLE public.order_items RENAME TO legacy_order_items; ALTER TABLE public.legacy_order_items SET SCHEMA commerce;` |
| `public.entitlements` | `platform.entitlements` | `ALTER TABLE public.entitlements SET SCHEMA platform;` |
| `public.license_keys` | `platform.license_keys` | `ALTER TABLE public.license_keys SET SCHEMA platform;` |
| `public.license_activations` | `platform.license_activations` | `ALTER TABLE public.license_activations SET SCHEMA platform;` |
| `public.download_logs` | `platform.download_logs` | `ALTER TABLE public.download_logs SET SCHEMA platform;` |
| `public.webhook_events` | `platform.webhook_events` | `ALTER TABLE public.webhook_events SET SCHEMA platform;` |
| `public.stored_files` | `docs.stored_files` | `ALTER TABLE public.stored_files SET SCHEMA docs;` |
| `public.conversion_jobs` | `docs.conversion_jobs` | `ALTER TABLE public.conversion_jobs SET SCHEMA docs;` |
| `public.conversion_events` | `docs.conversion_events` | `ALTER TABLE public.conversion_events SET SCHEMA docs;` |
| `public.outbox_events` | `platform.outbox_events` | `ALTER TABLE public.outbox_events SET SCHEMA platform;` |
| `public.templates` | `docs.templates` | `ALTER TABLE public.templates SET SCHEMA docs;` |
| `public.conversion_presets` | `docs.conversion_presets` | `ALTER TABLE public.conversion_presets SET SCHEMA docs;` |
| `public.api_keys` | `platform.api_keys` | `ALTER TABLE public.api_keys SET SCHEMA platform;` |
| `public.usage_records` | `docs.usage_records` | `ALTER TABLE public.usage_records SET SCHEMA docs;` |
| `public.audit_logs` | `platform.audit_logs` | `ALTER TABLE public.audit_logs SET SCHEMA platform;` |
| `public.ai_projects` | `memory.ai_projects` | `ALTER TABLE public.ai_projects SET SCHEMA memory;` |
| `public.ai_conversations` | `memory.ai_conversations` | `ALTER TABLE public.ai_conversations SET SCHEMA memory;` |
| `public.ai_messages` | `memory.ai_messages` | `ALTER TABLE public.ai_messages SET SCHEMA memory;` |
| `public.ai_memories` | `memory.ai_memories` | `ALTER TABLE public.ai_memories SET SCHEMA memory;` |
| `public.ai_session_summaries` | `memory.ai_session_summaries` | `ALTER TABLE public.ai_session_summaries SET SCHEMA memory;` |
| `public.inv_businesses` | `invoice.inv_businesses` | `ALTER TABLE public.inv_businesses SET SCHEMA invoice;` |
| `public.inv_series` | `invoice.inv_series` | `ALTER TABLE public.inv_series SET SCHEMA invoice;` |
| `public.inv_contacts` | `invoice.inv_contacts` | `ALTER TABLE public.inv_contacts SET SCHEMA invoice;` |
| `public.inv_items` | `invoice.inv_items` | `ALTER TABLE public.inv_items SET SCHEMA invoice;` |
| `public.inv_documents` | `invoice.inv_documents` | `ALTER TABLE public.inv_documents SET SCHEMA invoice;` |
| `public.inv_document_lines` | `invoice.inv_document_lines` | `ALTER TABLE public.inv_document_lines SET SCHEMA invoice;` |
| `public.inv_payments` | `invoice.inv_payments` | `ALTER TABLE public.inv_payments SET SCHEMA invoice;` |
| `public.inv_share_links` | `invoice.inv_share_links` | `ALTER TABLE public.inv_share_links SET SCHEMA invoice;` |
| `public.inv_warehouses` | `invoice.inv_warehouses` | `ALTER TABLE public.inv_warehouses SET SCHEMA invoice;` |
| `public.inv_stock_levels` | `invoice.inv_stock_levels` | `ALTER TABLE public.inv_stock_levels SET SCHEMA invoice;` |
| `public.inv_stock_movements` | `invoice.inv_stock_movements` | `ALTER TABLE public.inv_stock_movements SET SCHEMA invoice;` |
| `public.inv_goods_receipts` | `invoice.inv_goods_receipts` | `ALTER TABLE public.inv_goods_receipts SET SCHEMA invoice;` |
| `public.inv_recurring_profiles` | `invoice.inv_recurring_profiles` | `ALTER TABLE public.inv_recurring_profiles SET SCHEMA invoice;` |


## Review and execution

The proposed `legacy_` names avoid collisions with the new platform subscription
and commerce synchronization models. Review whether each gap is better resolved
by migrating records into a new model. Existing public enum types, functions,
views and Prisma migration history need a separate dependency review. Examine
foreign keys and raw SQL in all apps, workers, scripts and operational queries.
A table's attached indexes and constraints move with it. Independent SQL
objects and deployment configuration may need separate changes.

1. Set `REVIEWED_DATABASE_URL` to the separately approved maintenance
   connection string. Rehearse the full change and rollback on a restored copy.
2. Put reviewed statements, lock timeouts, and role grants into
   `reviewed-table-relocation.sql`. Update Prisma model mappings and any qualified
   SQL as part of the coordinated release.
3. Pause application writers and workers, obtain a fresh backup and verify
   its inventory, then use the approved window and deployment runbook.

```sh
pg_dump --format=custom --file=platform-before-relocation.dump "$REVIEWED_DATABASE_URL"
pg_restore --list platform-before-relocation.dump
psql "$REVIEWED_DATABASE_URL" --set ON_ERROR_STOP=1 --single-transaction --file reviewed-table-relocation.sql
```
