# API access route map

Generated from Nest controller metadata by `apps/api/test/access-route-coverage.test.cjs`.

| Method | Path | Rule | Keys or resolver | Handler |
|---|---|---|---|---|
| GET | `/api/v1/ai/conversations/:conversationId` | permission (all) | `assistant.chat.use` | `ConversationsController.get` |
| PATCH | `/api/v1/ai/conversations/:conversationId` | permission (all) | `assistant.chat.use` | `ConversationsController.update` |
| POST | `/api/v1/ai/conversations/:conversationId/messages` | permission (all) | `assistant.chat.use` | `ConversationsController.respond` |
| GET | `/api/v1/ai/memories` | permission (all) | `assistant.memories.read` | `MemoriesController.list` |
| POST | `/api/v1/ai/memories` | permission (all) | `assistant.memories.manage` | `MemoriesController.create` |
| DELETE | `/api/v1/ai/memories/:memoryId` | permission (all) | `assistant.memories.manage` | `MemoriesController.remove` |
| GET | `/api/v1/ai/memories/:memoryId` | permission (all) | `assistant.memories.read` | `MemoriesController.get` |
| PATCH | `/api/v1/ai/memories/:memoryId` | permission (all) | `assistant.memories.manage` | `MemoriesController.update` |
| POST | `/api/v1/ai/memories/:memoryId/archive` | permission (all) | `assistant.memories.manage` | `MemoriesController.archive` |
| POST | `/api/v1/ai/memories/search` | permission (all) | `assistant.memories.read` | `MemoriesController.search` |
| GET | `/api/v1/ai/projects` | permission (all) | `assistant.projects.read` | `AiProjectsController.list` |
| POST | `/api/v1/ai/projects` | permission (all) | `assistant.projects.manage` | `AiProjectsController.create` |
| GET | `/api/v1/ai/projects/:projectId` | permission (all) | `assistant.projects.read` | `AiProjectsController.get` |
| PATCH | `/api/v1/ai/projects/:projectId` | permission (all) | `assistant.projects.manage` | `AiProjectsController.update` |
| GET | `/api/v1/ai/projects/:projectId/conversations` | permission (all) | `assistant.chat.use` | `ConversationsController.list` |
| POST | `/api/v1/ai/projects/:projectId/conversations` | permission (all) | `assistant.chat.use` | `ConversationsController.create` |
| GET | `/api/v1/ai/projects/:projectId/session-summaries` | permission (all) | `assistant.projects.read` | `AiProjectsController.summaries` |
| POST | `/api/v1/ai/projects/:projectId/summary/rebuild` | permission (all) | `assistant.projects.manage` | `AiProjectsController.rebuild` |
| POST | `/api/v1/auth/forgot-password` | public | — | `AuthController.forgotPassword` |
| POST | `/api/v1/auth/login` | public | — | `AuthController.login` |
| POST | `/api/v1/auth/logout` | authenticated, refresh session accepted, impersonation blocked | — | `AuthController.logout` |
| GET | `/api/v1/auth/me` | authenticated | — | `AuthController.me` |
| POST | `/api/v1/auth/refresh` | public | — | `AuthController.refresh` |
| POST | `/api/v1/auth/register` | public | — | `AuthController.register` |
| POST | `/api/v1/auth/reset-password` | public | — | `AuthController.resetPassword` |
| POST | `/api/v1/auth/switch-tenant` | authenticated, impersonation blocked | — | `AuthController.switchTenant` |
| POST | `/api/v1/auth/verify-email/confirm` | public | — | `AuthController.confirmEmailVerification` |
| POST | `/api/v1/auth/verify-email/request` | authenticated, impersonation blocked | — | `AuthController.requestEmailVerification` |
| GET | `/api/v1/blog-studio/admin/overview` | permission (all) | `platform.blog.overview` | `BlogStudioController.adminOverview` |
| GET | `/api/v1/blog-studio/analytics` | permission (all) | `blog.analytics.read` | `BlogStudioController.getAnalytics` |
| GET | `/api/v1/blog-studio/blogs` | permission (all) | `blog.posts.read` | `BlogStudioController.list` |
| DELETE | `/api/v1/blog-studio/blogs/:blogId/images/:imageId` | permission (all) | `blog.images.manage` | `BlogStudioController.deleteImage` |
| POST | `/api/v1/blog-studio/blogs/:blogId/images/:imageId/featured` | permission (all) | `blog.images.manage` | `BlogStudioController.setFeaturedImage` |
| DELETE | `/api/v1/blog-studio/blogs/:id` | permission (all) | `blog.posts.delete` | `BlogStudioController.remove` |
| GET | `/api/v1/blog-studio/blogs/:id` | permission (all) | `blog.posts.read` | `BlogStudioController.get` |
| PATCH | `/api/v1/blog-studio/blogs/:id` | permission (all) | `blog.posts.edit` | `BlogStudioController.update` |
| POST | `/api/v1/blog-studio/blogs/:id/exports` | permission (all) | `blog.posts.export` | `BlogStudioController.export` |
| POST | `/api/v1/blog-studio/blogs/:id/images` | permission (all) | `blog.images.generate` | `BlogStudioController.image` |
| POST | `/api/v1/blog-studio/blogs/:id/publish` | permission (all) | `blog.publish` | `BlogStudioController.publishBlog` |
| POST | `/api/v1/blog-studio/blogs/:id/regenerate` | permission (all) | `blog.generate` | `BlogStudioController.regenerate` |
| GET | `/api/v1/blog-studio/destinations` | permission (all) | `blog.destinations.read` | `BlogStudioController.listDestinations` |
| POST | `/api/v1/blog-studio/destinations` | permission (all) | `blog.destinations.manage` | `BlogStudioController.createDestination` |
| DELETE | `/api/v1/blog-studio/destinations/:id` | permission (all) | `blog.destinations.manage` | `BlogStudioController.deleteDestination` |
| PATCH | `/api/v1/blog-studio/destinations/:id` | permission (all) | `blog.destinations.manage` | `BlogStudioController.updateDestination` |
| GET | `/api/v1/blog-studio/destinations/:id/categories` | permission (all) | `blog.destinations.read` | `BlogStudioController.listCategories` |
| POST | `/api/v1/blog-studio/destinations/:id/categories` | permission (all) | `blog.destinations.manage` | `BlogStudioController.createCategory` |
| POST | `/api/v1/blog-studio/destinations/:id/category-mappings` | permission (all) | `blog.destinations.manage` | `BlogStudioController.upsertCategoryMapping` |
| DELETE | `/api/v1/blog-studio/destinations/:id/category-mappings/:mappingId` | permission (all) | `blog.destinations.manage` | `BlogStudioController.deleteCategoryMapping` |
| POST | `/api/v1/blog-studio/destinations/:id/sync` | permission (all) | `blog.destinations.manage` | `BlogStudioController.syncDestination` |
| POST | `/api/v1/blog-studio/destinations/:id/test` | permission (all) | `blog.destinations.manage` | `BlogStudioController.testDestination` |
| GET | `/api/v1/blog-studio/exports/:id` | permission (all) | `blog.posts.read` | `BlogStudioController.exportStatus` |
| POST | `/api/v1/blog-studio/generations` | permission (all) | `blog.generate` | `BlogStudioController.create` |
| GET | `/api/v1/blog-studio/generations/:id` | permission (all) | `blog.posts.read` | `BlogStudioController.generation` |
| POST | `/api/v1/blog-studio/generations/:id/cancel` | permission (all) | `blog.generate` | `BlogStudioController.cancel` |
| GET | `/api/v1/blog-studio/generations/:id/events` | permission (all) | `blog.posts.read` | `BlogStudioController.events` |
| GET | `/api/v1/blog-studio/images` | permission (all) | `blog.posts.read` | `BlogStudioController.listImages` |
| GET | `/api/v1/blog-studio/logs` | permission (all) | `blog.logs.read` | `BlogStudioController.logs` |
| GET | `/api/v1/blog-studio/notifications` | permission (all) | `blog.notifications.read` | `BlogStudioController.notifications` |
| POST | `/api/v1/blog-studio/notifications/:id/read` | permission (all) | `blog.notifications.read` | `BlogStudioController.markNotificationRead` |
| GET | `/api/v1/blog-studio/product-collections` | permission (all) | `blog.products.read` | `BlogStudioController.listCollections` |
| POST | `/api/v1/blog-studio/product-collections` | permission (all) | `blog.products.manage` | `BlogStudioController.createCollection` |
| DELETE | `/api/v1/blog-studio/product-collections/:collectionId/products/:productId` | permission (all) | `blog.products.manage` | `BlogStudioController.deleteProduct` |
| DELETE | `/api/v1/blog-studio/product-collections/:id` | permission (all) | `blog.products.manage` | `BlogStudioController.deleteCollection` |
| GET | `/api/v1/blog-studio/product-collections/:id/products` | permission (all) | `blog.products.read` | `BlogStudioController.listProducts` |
| POST | `/api/v1/blog-studio/product-collections/:id/products` | permission (all) | `blog.products.manage` | `BlogStudioController.addProduct` |
| POST | `/api/v1/blog-studio/product-collections/:id/scrape` | permission (all) | `blog.products.manage` | `BlogStudioController.scrapeProducts` |
| GET | `/api/v1/blog-studio/prompts` | permission (all) | `blog.prompts.read` | `BlogStudioController.listPrompts` |
| POST | `/api/v1/blog-studio/prompts` | permission (all) | `blog.prompts.manage` | `BlogStudioController.createPrompt` |
| GET | `/api/v1/blog-studio/providers` | permission (all) | `blog.providers.read` | `BlogStudioController.listProviders` |
| POST | `/api/v1/blog-studio/providers` | permission (all) | `blog.providers.manage` | `BlogStudioController.createProvider` |
| DELETE | `/api/v1/blog-studio/providers/:id` | permission (all) | `blog.providers.manage` | `BlogStudioController.deleteProvider` |
| PATCH | `/api/v1/blog-studio/providers/:id` | permission (all) | `blog.providers.manage` | `BlogStudioController.updateProvider` |
| POST | `/api/v1/blog-studio/providers/:id/test` | permission (all) | `blog.providers.manage` | `BlogStudioController.testProvider` |
| GET | `/api/v1/blog-studio/publishing` | permission (all) | `blog.posts.read` | `BlogStudioController.listPublishing` |
| GET | `/api/v1/blog-studio/remote-posts` | permission (all) | `blog.remote_posts.read` | `BlogStudioController.listRemotePosts` |
| DELETE | `/api/v1/blog-studio/remote-posts/:id` | permission (all) | `blog.remote_posts.manage` | `BlogStudioController.deleteRemotePost` |
| GET | `/api/v1/blog-studio/remote-posts/:id` | permission (all) | `blog.remote_posts.read` | `BlogStudioController.getRemotePost` |
| PATCH | `/api/v1/blog-studio/remote-posts/:id` | permission (all) | `blog.remote_posts.manage` | `BlogStudioController.updateRemotePost` |
| GET | `/api/v1/blog-studio/schedules` | permission (all) | `blog.schedules.read` | `BlogStudioController.listSchedules` |
| POST | `/api/v1/blog-studio/schedules` | permission (all) | `blog.schedules.manage` | `BlogStudioController.createSchedule` |
| DELETE | `/api/v1/blog-studio/schedules/:id` | permission (all) | `blog.schedules.manage` | `BlogStudioController.deleteSchedule` |
| PATCH | `/api/v1/blog-studio/schedules/:id` | permission (all) | `blog.schedules.manage` | `BlogStudioController.updateSchedule` |
| POST | `/api/v1/blog-studio/schedules/:id/cancel` | permission (all) | `blog.schedules.manage` | `BlogStudioController.cancelSchedule` |
| POST | `/api/v1/blog-studio/schedules/import` | permission (all) | `blog.schedules.manage` | `BlogStudioController.importSchedules` |
| GET | `/api/v1/blog-studio/settings` | permission (all) | `blog.settings.read` | `BlogStudioController.getSettings` |
| PATCH | `/api/v1/blog-studio/settings` | permission (all) | `blog.settings.manage` | `BlogStudioController.updateSettings` |
| GET | `/api/v1/blog-studio/subscription` | permission (all) | `tenant.billing.read` | `SaasSubscriptionsController.current` |
| POST | `/api/v1/blog-studio/subscription/cancel` | permission (all) | `tenant.billing.manage` | `SaasSubscriptionsController.cancel` |
| POST | `/api/v1/blog-studio/subscription/checkout` | permission (all) | `blog.billing.checkout` | `SaasSubscriptionsController.checkout` |
| POST | `/api/v1/blog-studio/subscription/portal` | permission (all) | `tenant.billing.manage` | `SaasSubscriptionsController.portal` |
| POST | `/api/v1/blog-studio/subscription/resume` | permission (all) | `tenant.billing.manage` | `SaasSubscriptionsController.resume` |
| GET | `/api/v1/blog-studio/usage` | permission (all) | `blog.usage.read` | `BlogStudioController.usage` |
| GET | `/api/v1/capabilities` | public | — | `CapabilitiesController.getCapabilities` |
| DELETE | `/api/v1/cart` | permission (all) | `store.cart.use` | `CartController.clearCart` |
| GET | `/api/v1/cart` | permission (all) | `store.cart.use` | `CartController.getCart` |
| POST | `/api/v1/cart/items` | permission (all) | `store.cart.use` | `CartController.addItem` |
| DELETE | `/api/v1/cart/items/:id` | permission (all) | `store.cart.use` | `CartController.removeItem` |
| GET | `/api/v1/conversions` | permission (all) | `tools.conversions.read` | `ConversionsController.list` |
| POST | `/api/v1/conversions` | permission (all) | `tools.conversions.create` | `ConversionsController.create` |
| GET | `/api/v1/conversions/:id` | permission (all) | `tools.conversions.read` | `ConversionsController.getStatus` |
| POST | `/api/v1/conversions/:id/cancel` | permission (all) | `tools.conversions.cancel` | `ConversionsController.cancel` |
| POST | `/api/v1/conversions/:id/download-url` | permission (all) | `tools.conversions.read` | `ConversionsController.getDownloadUrl` |
| GET | `/api/v1/conversions/:id/events` | permission (all) | `tools.conversions.read` | `ConversionsController.events` |
| POST | `/api/v1/downloads/:productId/sign` | permission (all) | `store.downloads.use` | `DownloadsController.getSignedDownloadUrl` |
| GET | `/api/v1/downloads/library` | permission (all) | `store.downloads.use` | `DownloadsController.getMyLibrary` |
| GET | `/api/v1/feature-flags` | public | — | `FeatureFlagsController.getFeatureFlags` |
| GET | `/api/v1/files` | permission (all) | `tools.files.read` | `FilesController.list` |
| DELETE | `/api/v1/files/:id` | permission (all) | `tools.files.delete` | `FilesController.delete` |
| GET | `/api/v1/files/:id` | permission (all) | `tools.files.read` | `FilesController.getFile` |
| GET | `/api/v1/files/:id/download` | permission (all) | `tools.files.read` | `FilesController.download` |
| POST | `/api/v1/files/paste` | permission (all) | `tools.files.upload` | `FilesController.paste` |
| POST | `/api/v1/files/upload` | permission (all) | `tools.files.upload` | `FilesController.upload` |
| GET | `/api/v1/health` | public | — | `HealthController.check` |
| GET | `/api/v1/health/live` | public | — | `HealthController.live` |
| GET | `/api/v1/health/liveness` | public | — | `HealthController.liveness` |
| GET | `/api/v1/health/ready` | public | — | `HealthController.ready` |
| POST | `/api/v1/inventory/adjustments` | permission (all) | `inventory.stock.adjust` | `InventoryController.adjust` |
| GET | `/api/v1/inventory/levels` | permission (all) | `inventory.stock.read` | `InventoryController.levels` |
| GET | `/api/v1/inventory/movements` | permission (all) | `inventory.stock.read` | `InventoryController.movements` |
| GET | `/api/v1/inventory/receipts` | permission (all) | `inventory.receipts.read` | `InventoryController.receipts` |
| POST | `/api/v1/inventory/receipts` | permission (all) | `inventory.receipts.manage` | `InventoryController.receive` |
| POST | `/api/v1/inventory/receipts/:id/cancel` | permission (all) | `inventory.receipts.cancel` | `InventoryController.cancelReceipt` |
| GET | `/api/v1/inventory/reconcile` | permission (all) | `inventory.stock.reconcile` | `InventoryController.reconcile` |
| POST | `/api/v1/inventory/transfers` | permission (all) | `inventory.stock.transfer` | `InventoryController.transfer` |
| GET | `/api/v1/inventory/warehouses` | permission (all) | `inventory.warehouses.read` | `InventoryController.warehouses` |
| POST | `/api/v1/inventory/warehouses` | permission (all) | `inventory.warehouses.manage` | `InventoryController.createWarehouse` |
| DELETE | `/api/v1/inventory/warehouses/:id` | permission (all) | `inventory.warehouses.manage` | `InventoryController.archiveWarehouse` |
| PATCH | `/api/v1/inventory/warehouses/:id` | permission (all) | `inventory.warehouses.manage` | `InventoryController.updateWarehouse` |
| GET | `/api/v1/invites/:token` | public | — | `PublicInvitesController.preview` |
| POST | `/api/v1/invites/:token/accept` | authenticated, impersonation blocked | — | `PublicInvitesController.accept` |
| GET | `/api/v1/invoicing/businesses` | permission (all) | `invoice.businesses.read` | `InvoicingController.listBusinesses` |
| POST | `/api/v1/invoicing/businesses` | permission (all) | `invoice.businesses.manage` | `InvoicingController.createBusiness` |
| DELETE | `/api/v1/invoicing/businesses/:id` | permission (all) | `invoice.businesses.manage` | `InvoicingController.archiveBusiness` |
| GET | `/api/v1/invoicing/businesses/:id` | permission (all) | `invoice.businesses.read` | `InvoicingController.getBusiness` |
| PATCH | `/api/v1/invoicing/businesses/:id` | permission (all) | `invoice.businesses.manage` | `InvoicingController.updateBusiness` |
| POST | `/api/v1/invoicing/businesses/:id/logo` | permission (all) | `invoice.businesses.manage` | `InvoicingController.logo` |
| POST | `/api/v1/invoicing/businesses/:id/signature` | permission (all) | `invoice.businesses.manage` | `InvoicingController.signature` |
| GET | `/api/v1/invoicing/contacts` | permission (all) | `invoice.contacts.read` | `InvoicingController.listContacts` |
| POST | `/api/v1/invoicing/contacts` | permission (all) | `invoice.contacts.manage` | `InvoicingController.createContact` |
| DELETE | `/api/v1/invoicing/contacts/:id` | permission (all) | `invoice.contacts.manage` | `InvoicingController.archiveContact` |
| GET | `/api/v1/invoicing/contacts/:id` | permission (all) | `invoice.contacts.read` | `InvoicingController.getContact` |
| PATCH | `/api/v1/invoicing/contacts/:id` | permission (all) | `invoice.contacts.manage` | `InvoicingController.updateContact` |
| GET | `/api/v1/invoicing/contacts/export` | permission (all) | `invoice.contacts.export` | `InvoicingController.exportContacts` |
| POST | `/api/v1/invoicing/contacts/import` | permission (all) | `invoice.contacts.import_export` | `InvoicingController.importContacts` |
| GET | `/api/v1/invoicing/documents` | permission (all) | `invoice.documents.read` | `DocumentsController.list` |
| POST | `/api/v1/invoicing/documents` | permission (all) | `invoice.documents.create` | `DocumentsController.create` |
| DELETE | `/api/v1/invoicing/documents/:id` | permission (all) | `invoice.documents.create` | `DocumentsController.remove` |
| GET | `/api/v1/invoicing/documents/:id` | permission (all) | `invoice.documents.read` | `DocumentsController.get` |
| PUT | `/api/v1/invoicing/documents/:id` | permission (all) | `invoice.documents.create` | `DocumentsController.update` |
| POST | `/api/v1/invoicing/documents/:id/convert` | permission (all) | `invoice.documents.create` | `DocumentsController.convert` |
| POST | `/api/v1/invoicing/documents/:id/email` | permission (all) | `invoice.documents.email` | `DocumentsController.emailDocument` |
| GET | `/api/v1/invoicing/documents/:id/html` | permission (all) | `invoice.documents.read` | `DocumentsController.html` |
| POST | `/api/v1/invoicing/documents/:id/issue` | permission (all) | `invoice.documents.issue` | `DocumentsController.issue` |
| GET | `/api/v1/invoicing/documents/:id/original` | permission (all) | `invoice.documents.read` | `DocumentsController.original` |
| POST | `/api/v1/invoicing/documents/:id/payments` | permission (all) | `invoice.payments.record` | `DocumentsController.addPayment` |
| DELETE | `/api/v1/invoicing/documents/:id/payments/:paymentId` | permission (all) | `invoice.payments.delete` | `DocumentsController.deletePayment` |
| GET | `/api/v1/invoicing/documents/:id/pdf` | permission (all) | `invoice.documents.read` | `DocumentsController.pdf` |
| GET | `/api/v1/invoicing/documents/:id/share-links` | permission (all) | `invoice.documents.read` | `DocumentsController.shareLinks` |
| POST | `/api/v1/invoicing/documents/:id/share-links` | permission (all) | `invoice.documents.share` | `DocumentsController.share` |
| DELETE | `/api/v1/invoicing/documents/:id/share-links/:linkId` | permission (all) | `invoice.documents.share` | `DocumentsController.revoke` |
| POST | `/api/v1/invoicing/documents/:id/void` | permission (all) | `invoice.documents.void` | `DocumentsController.void` |
| POST | `/api/v1/invoicing/documents/preview` | permission (all) | `invoice.documents.create` | `DocumentsController.preview` |
| GET | `/api/v1/invoicing/documents/summary` | permission (all) | `invoice.documents.read` | `DocumentsController.summary` |
| GET | `/api/v1/invoicing/items` | permission (all) | `invoice.items.read` | `InvoicingController.listItems` |
| POST | `/api/v1/invoicing/items` | permission (all) | `invoice.items.manage` | `InvoicingController.createItem` |
| DELETE | `/api/v1/invoicing/items/:id` | permission (all) | `invoice.items.manage` | `InvoicingController.archiveItem` |
| GET | `/api/v1/invoicing/items/:id` | permission (all) | `invoice.items.read` | `InvoicingController.getItem` |
| PATCH | `/api/v1/invoicing/items/:id` | permission (all) | `invoice.items.manage` | `InvoicingController.updateItem` |
| GET | `/api/v1/invoicing/items/export` | permission (all) | `invoice.items.export` | `InvoicingController.exportItems` |
| POST | `/api/v1/invoicing/items/import` | permission (all) | `invoice.items.import_export` | `InvoicingController.importItems` |
| GET | `/api/v1/invoicing/items/lookup` | permission (all) | `invoice.items.read` | `InvoicingController.lookupItem` |
| GET | `/api/v1/invoicing/meta` | permission (all) | `invoice.businesses.read` | `InvoicingController.meta` |
| GET | `/api/v1/invoicing/recurring` | permission (all) | `invoice.recurring.read` | `InvoicingController.listRecurring` |
| POST | `/api/v1/invoicing/recurring` | permission (all) | `invoice.recurring.manage` | `InvoicingController.createRecurring` |
| DELETE | `/api/v1/invoicing/recurring/:id` | permission (all) | `invoice.recurring.manage` | `InvoicingController.deleteRecurring` |
| PATCH | `/api/v1/invoicing/recurring/:id` | permission (all) | `invoice.recurring.manage` | `InvoicingController.updateRecurring` |
| POST | `/api/v1/invoicing/recurring/:id/run` | permission (all) | `invoice.recurring.manage` | `InvoicingController.runRecurring` |
| GET | `/api/v1/invoicing/reports/gstr1` | permission (all) | `invoice.reports.read` | `InvoicingController.gstr1` |
| GET | `/api/v1/invoicing/reports/receivables` | permission (all) | `invoice.reports.read` | `InvoicingController.receivables` |
| GET | `/api/v1/invoicing/reports/vat` | permission (all) | `invoice.reports.read` | `InvoicingController.vatReport` |
| GET | `/api/v1/invoicing/usage` | permission (all) | `invoice.usage.read` | `InvoicingController.usage` |
| POST | `/api/v1/licenses/activate` | public | — | `LicensesController.activateLicense` |
| DELETE | `/api/v1/licenses/activations/:activationId` | permission (all) | `store.licenses.manage_devices` | `LicensesController.deactivate` |
| GET | `/api/v1/licenses/certificate-public-key` | public | — | `LicensesController.getCertificatePublicKey` |
| GET | `/api/v1/licenses/my-licenses` | permission (all) | `store.licenses.read` | `LicensesController.getMyLicenses` |
| POST | `/api/v1/licenses/validate` | public | — | `LicensesController.validate` |
| GET | `/api/v1/me/access` | authenticated | — | `MeController.getAccess` |
| GET | `/api/v1/me/activity` | authenticated | — | `MeController.activity` |
| GET | `/api/v1/me/tenants` | authenticated | — | `MeController.listTenants` |
| GET | `/api/v1/notes` | permission (all) | `notes.notes.read` | `NotesController.list` |
| POST | `/api/v1/notes` | permission (all) | `notes.notes.manage` | `NotesController.create` |
| DELETE | `/api/v1/notes/:id` | permission (all) | `notes.notes.delete` | `NotesController.remove` |
| GET | `/api/v1/notes/:id` | permission (all) | `notes.notes.read` | `NotesController.get` |
| PATCH | `/api/v1/notes/:id` | permission (all) | `notes.notes.manage` | `NotesController.update` |
| GET | `/api/v1/orders` | permission (all) | `store.orders.read` | `OrdersController.getMyOrders` |
| GET | `/api/v1/orders/:id` | permission (all) | `store.orders.read` | `OrdersController.getOrder` |
| POST | `/api/v1/orders/checkout` | permission (all) | `store.orders.read`, `store.cart.use` | `OrdersController.createCheckout` |
| POST | `/api/v1/orders/verify-razorpay` | permission (all) | `store.orders.read`, `store.cart.use` | `OrdersController.verifyRazorpayPayment` |
| GET | `/api/v1/platform/apps` | permission (all) | `platform.catalog.read` | `PlatformCatalogController.apps` |
| GET | `/api/v1/platform/audit-logs` | permission (all) | `platform.audit.read` | `PlatformLogsController.audit` |
| GET | `/api/v1/platform/audit-logs/export` | permission (all) | `platform.audit.export` | `PlatformLogsController.export` |
| GET | `/api/v1/platform/feature-flags` | permission (all) | `platform.feature_flags.read` | `PlatformCatalogController.flagsSnapshot` |
| GET | `/api/v1/platform/impersonations` | permission (all) | `platform.impersonate` | `PlatformImpersonationController.list` |
| POST | `/api/v1/platform/impersonations` | permission (all) | `platform.impersonate` | `PlatformImpersonationController.start` |
| POST | `/api/v1/platform/impersonations/:id/end` | permission (all) | `platform.impersonate` | `PlatformImpersonationController.end` |
| GET | `/api/v1/platform/permissions` | permission (all) | `platform.catalog.read` | `PlatformCatalogController.permissions` |
| PATCH | `/api/v1/platform/role-templates/:key` | permission (all) | `platform.role_templates.manage` | `PlatformStaffController.template` |
| GET | `/api/v1/platform/roles` | permission (all) | `platform.staff.read` | `PlatformStaffController.roles` |
| POST | `/api/v1/platform/roles` | permission (all) | `platform.staff.manage` | `PlatformStaffController.create` |
| DELETE | `/api/v1/platform/roles/:id` | permission (all) | `platform.staff.manage` | `PlatformStaffController.remove` |
| GET | `/api/v1/platform/roles/:id` | permission (all) | `platform.staff.read` | `PlatformStaffController.role` |
| PATCH | `/api/v1/platform/roles/:id` | permission (all) | `platform.staff.manage` | `PlatformStaffController.update` |
| PUT | `/api/v1/platform/staff/:userId/roles` | permission (all) | `platform.staff.manage` | `PlatformStaffController.assign` |
| GET | `/api/v1/platform/system/blog-logs` | permission (all) | `platform.system_logs.read` | `PlatformLogsController.blog` |
| GET | `/api/v1/platform/system/conversion-events` | permission (all) | `platform.system_logs.read` | `PlatformLogsController.conversions` |
| GET | `/api/v1/platform/system/outbox` | permission (all) | `platform.system_logs.read` | `PlatformLogsController.outbox` |
| GET | `/api/v1/platform/system/queues` | permission (all) | `platform.system_logs.read` | `PlatformLogsController.queues` |
| GET | `/api/v1/platform/system/webhook-events` | permission (all) | `platform.system_logs.read` | `PlatformLogsController.webhooks` |
| GET | `/api/v1/platform/tenants` | permission (all) | `platform.tenants.read` | `PlatformTenantsController.list` |
| POST | `/api/v1/platform/tenants` | permission (all) | `platform.tenants.create` | `PlatformTenantsController.create` |
| GET | `/api/v1/platform/tenants/:id` | permission (all) | `platform.tenants.read` | `PlatformTenantsController.detail` |
| PATCH | `/api/v1/platform/tenants/:id` | permission (all) | `platform.tenants.update` | `PlatformTenantsController.rename` |
| GET | `/api/v1/platform/tenants/:id/apps` | permission (all) | `platform.tenant_apps.read` | `PlatformTenantsController.apps` |
| PUT | `/api/v1/platform/tenants/:id/apps/:appKey` | permission (all) | `platform.tenant_apps.manage` | `PlatformTenantsController.changeApp` |
| GET | `/api/v1/platform/tenants/:id/ceiling` | permission (all) | `platform.tenant_apps.read` | `PlatformTenantsController.ceiling` |
| POST | `/api/v1/platform/tenants/:id/delete-request` | permission (all) | `platform.tenants.delete` | `PlatformTenantsController.requestDeletion` |
| GET | `/api/v1/platform/tenants/:id/members` | permission (all) | `platform.tenant_members.read` | `PlatformTenantsController.members` |
| GET | `/api/v1/platform/tenants/:id/members/:membershipId/effective-permissions` | permission (all) | `platform.tenant_members.read` | `PlatformTenantsController.memberPermissions` |
| PUT | `/api/v1/platform/tenants/:id/members/:membershipId/roles` | permission (all) | `platform.tenant_members.manage` | `PlatformTenantsController.changeRoles` |
| PUT | `/api/v1/platform/tenants/:id/permission-overrides` | permission (all) | `platform.tenant_apps.manage` | `PlatformTenantsController.changeCeiling` |
| POST | `/api/v1/platform/tenants/:id/reactivate` | permission (all) | `platform.tenants.suspend` | `PlatformTenantsController.reactivate` |
| POST | `/api/v1/platform/tenants/:id/suspend` | permission (all) | `platform.tenants.suspend` | `PlatformTenantsController.suspend` |
| GET | `/api/v1/platform/users` | permission (all) | `platform.users.read` | `PlatformStaffController.users` |
| GET | `/api/v1/platform/users/:id` | permission (all) | `platform.users.read` | `PlatformStaffController.user` |
| POST | `/api/v1/platform/users/:id/reactivate` | permission (all) | `platform.users.manage` | `PlatformStaffController.reactivate` |
| POST | `/api/v1/platform/users/:id/sign-out` | permission (all) | `platform.users.manage` | `PlatformStaffController.signOut` |
| POST | `/api/v1/platform/users/:id/suspend` | permission (all) | `platform.users.manage` | `PlatformStaffController.suspend` |
| GET | `/api/v1/products` | public | — | `ProductsController.getProducts` |
| POST | `/api/v1/products` | permission (all) | `platform.store.manage` | `ProductsController.createProduct` |
| GET | `/api/v1/products/:slug` | public | — | `ProductsController.getProductBySlug` |
| GET | `/api/v1/public/invoices/:token` | public | — | `PublicInvoicesController.view` |
| GET | `/api/v1/public/invoices/:token/pdf` | public | — | `PublicInvoicesController.pdf` |
| POST | `/api/v1/saas/:productSlug/cancel` | permission (all) | `tenant.billing.manage` | `SaasPlansController.cancel` |
| POST | `/api/v1/saas/:productSlug/checkout` | permission (all) | `tenant.billing.manage` | `SaasPlansController.checkout` |
| GET | `/api/v1/saas/:productSlug/plans` | public | — | `SaasPlansController.plans` |
| POST | `/api/v1/saas/:productSlug/portal` | permission (all) | `tenant.billing.manage` | `SaasPlansController.portal` |
| POST | `/api/v1/saas/:productSlug/resume` | permission (all) | `tenant.billing.manage` | `SaasPlansController.resume` |
| GET | `/api/v1/saas/:productSlug/subscription` | permission (all) | `tenant.billing.read` | `SaasPlansController.subscription` |
| GET | `/api/v1/tenant` | permission (all) | `tenant.settings.read` | `TenantController.settings` |
| PATCH | `/api/v1/tenant` | permission (all) | `tenant.settings.update` | `TenantController.update` |
| GET | `/api/v1/tenant/apps` | permission (all) | `tenant.apps.read` | `TenantController.apps` |
| GET | `/api/v1/tenant/audit-logs` | permission (all) | `tenant.audit.read` | `TenantController.auditLogs` |
| GET | `/api/v1/tenant/audit-logs/export` | permission (all) | `tenant.audit.export` | `TenantController.exportLogs` |
| POST | `/api/v1/tenant/delete-request` | permission (all) | `tenant.delete` | `TenantController.requestDeletion` |
| GET | `/api/v1/tenant/invites` | permission (all) | `tenant.members.read` | `TenantInvitesController.list` |
| POST | `/api/v1/tenant/invites` | permission (all) | `tenant.members.invite` | `TenantInvitesController.create` |
| DELETE | `/api/v1/tenant/invites/:id` | permission (all) | `tenant.members.invite` | `TenantInvitesController.revoke` |
| POST | `/api/v1/tenant/invites/:id/resend` | permission (all) | `tenant.members.invite` | `TenantInvitesController.resend` |
| POST | `/api/v1/tenant/leave` | authenticated, impersonation blocked | — | `TenantController.leave` |
| GET | `/api/v1/tenant/members` | permission (all) | `tenant.members.read` | `TenantController.members` |
| DELETE | `/api/v1/tenant/members/:membershipId` | permission (all) | `tenant.members.remove` | `TenantController.remove` |
| GET | `/api/v1/tenant/members/:membershipId` | permission (all) | `tenant.members.read` | `TenantController.member` |
| GET | `/api/v1/tenant/members/:membershipId/effective-permissions` | permission (all) | `tenant.members.read` | `TenantController.effectivePermissions` |
| GET | `/api/v1/tenant/members/:membershipId/grants` | permission (all) | `tenant.members.assign_roles` | `TenantController.memberGrants` |
| PUT | `/api/v1/tenant/members/:membershipId/overrides` | permission (all) | `tenant.members.assign_roles` | `TenantController.changeOverrides` |
| POST | `/api/v1/tenant/members/:membershipId/reactivate` | permission (all) | `tenant.members.suspend` | `TenantController.reactivate` |
| PUT | `/api/v1/tenant/members/:membershipId/roles` | permission (all) | `tenant.members.assign_roles` | `TenantController.changeRoles` |
| POST | `/api/v1/tenant/members/:membershipId/suspend` | permission (all) | `tenant.members.suspend` | `TenantController.suspend` |
| POST | `/api/v1/tenant/ownership-transfer` | permission (all) | `tenant.ownership.transfer` | `TenantController.transfer` |
| GET | `/api/v1/tenant/permissions` | permission (all) | `tenant.roles.read` | `TenantController.permissions` |
| GET | `/api/v1/tenant/roles` | permission (all) | `tenant.roles.read` | `TenantController.roles` |
| POST | `/api/v1/tenant/roles` | permission (all) | `tenant.roles.manage` | `TenantController.createRole` |
| DELETE | `/api/v1/tenant/roles/:id` | permission (all) | `tenant.roles.manage` | `TenantController.deleteRole` |
| PATCH | `/api/v1/tenant/roles/:id` | permission (all) | `tenant.roles.manage` | `TenantController.editRole` |
| GET | `/api/v1/tools` | public | — | `ToolsController.getTools` |
| GET | `/api/v1/tools/:slug` | public | — | `ToolsController.getToolBySlug` |
| POST | `/api/v1/tools/:slug/execute` | dynamic, optional auth | `ToolPermissionResolver` | `ToolsController.executeAnonymousTool` |
| GET | `/api/v1/tools/categories` | public | — | `ToolsController.getCategories` |
| GET | `/api/v1/tools/jobs/:jobId` | permission (all), optional auth | `tools.conversions.read` | `ToolsController.getAnonymousJob` |
| POST | `/api/v1/tools/jobs/:jobId/cancel` | permission (all), optional auth | `tools.conversions.cancel` | `ToolsController.cancelAnonymousJob` |
| POST | `/api/v1/tools/jobs/:jobId/download-url` | permission (all), optional auth | `tools.conversions.read` | `ToolsController.getAnonymousDownloadUrl` |
| GET | `/api/v1/tools/jobs/:jobId/events` | permission (all), optional auth | `tools.conversions.read` | `ToolsController.streamJobEvents` |
| GET | `/api/v1/tools/quota/anonymous` | public, optional auth | — | `ToolsController.checkAnonymousQuota` |
| PATCH | `/api/v1/users/preferences` | authenticated | — | `UsersController.updatePreferences` |
| GET | `/api/v1/users/profile` | authenticated | — | `UsersController.getProfile` |
| PATCH | `/api/v1/users/profile` | authenticated, impersonation blocked | — | `UsersController.updateProfile` |
| POST | `/api/v1/webhooks/razorpay` | public | — | `WebhooksController.handleRazorpayWebhook` |
| POST | `/api/v1/webhooks/stripe` | public | — | `WebhooksController.handleStripeWebhook` |
