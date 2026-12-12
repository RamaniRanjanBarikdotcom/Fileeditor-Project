import { docsEnabled, invoiceEnabled } from '@docconv/platform-sdk';
import { AssetsModule } from './core/assets.module';
import { AiProviderModule } from './core/ai-provider.module';
import { DocsProductModule } from './products/docs/docs-product.module';
import { featureEnabled } from '@docconv/shared-types';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { BullModule } from '@nestjs/bullmq';
import { APP_GUARD } from '@nestjs/core';

import { PrismaModule } from './common/prisma.module';
import { PlatformRuntimeModule } from './core/platform-data/platform-runtime.module';
import { AuthModule } from './core/auth/auth.module';
import { UsersModule } from './core/users/users.module';
import { OrganizationsModule } from './core/organizations/organizations.module';
import { HealthModule } from './core/health/health.module';
import { FeatureFlagsModule } from './core/feature-flags/feature-flags.module';
import { CatalogModule } from './core/catalog/catalog.module';
import { CommerceModule } from './core/commerce/commerce.module';
import { BillingCheckoutModule } from './core/billing/billing-checkout.module';
import { BillingEventsModule } from './core/billing/billing-events.module';
import { PaymentsModule } from './core/payments/payments.module';
import { LicensesModule } from './core/licenses/licenses.module';
import { DownloadsModule } from './core/downloads/downloads.module';
import { PlatformRolesGuard } from './common/guards/platform-roles.guard';
import { CsrfOriginGuard } from './common/guards/csrf-origin.guard';
import { AiMemoryModule } from './products/memory/ai-memory.module';
import { FeatureFlagsGuard } from './core/feature-flags/feature-flags.guard';
import { BlogStudioModule } from './products/blog-studio/blog-studio.module';
import { SaasPlansModule } from './core/saas-plans/saas-plans.module';
import { InvoicingModule } from './products/invoice/invoicing.module';

const blogEnabled = featureEnabled(process.env.FEATURE_BLOG_STUDIO);
const memoryEnabled = featureEnabled(process.env.MEMORY_ENABLED);
const invoiceOn = invoiceEnabled(process.env);
const redisQueuesEnabled = process.env.REDIS_ENABLED !== 'false';
const platformBillingEnabled = featureEnabled(process.env.FEATURE_SUBSCRIPTIONS) &&
  featureEnabled(process.env.FEATURE_PLATFORM_ENTITLEMENTS) && redisQueuesEnabled;

@Module({
  imports: [
    // ─── Configuration ──────────────────────────────────────
    ConfigModule.forRoot({
      isGlobal: true,
      // The repository-level file is canonical in native Node mode. Keep the
      // package-local fallback for backwards compatibility with older setups.
      envFilePath: ['../../.env', '.env'],
    }),

    // ─── Rate Limiting ──────────────────────────────────────
    ThrottlerModule.forRoot([
      {
        name: 'short',
        ttl: 1000, // 1 second
        limit: 20, // 20 requests per second
      },
      {
        name: 'medium',
        ttl: 60000, // 1 minute
        limit: 200, // 200 requests per minute
      },
    ]),

    // ─── BullMQ Queues ──────────────────────────────────────
    ...(redisQueuesEnabled
      ? [
          BullModule.forRoot({
            connection: process.env.REDIS_URL
              ? { url: process.env.REDIS_URL }
              : {
                  host: process.env.REDIS_HOST || 'localhost',
                  port: parseInt(process.env.REDIS_PORT || '6379', 10),
                  password: process.env.REDIS_PASSWORD || undefined,
                },
          }),
        ]
      : []),

    // ─── Database ───────────────────────────────────────────
    PrismaModule,

    // ─── Core Platform Modules ──────────────────────────────
    FeatureFlagsModule,
    CatalogModule,
    CommerceModule,
    PaymentsModule,
    ...(platformBillingEnabled ? [BillingEventsModule, BillingCheckoutModule] : []),
    LicensesModule,
    DownloadsModule,
    AuthModule,
    ...(featureEnabled(process.env.FEATURE_PLATFORM_ENTITLEMENTS) ? [PlatformRuntimeModule] : []),
    UsersModule,
    OrganizationsModule,
    HealthModule,
    ...(docsEnabled(process.env) ? [DocsProductModule] : []),
    ...(blogEnabled || invoiceOn ? [AssetsModule] : []),
    ...(blogEnabled || memoryEnabled ? [AiProviderModule] : []),
    ...(memoryEnabled ? [AiMemoryModule] : []),
    ...(blogEnabled ? [BlogStudioModule] : []),
    SaasPlansModule,
    ...(invoiceOn ? [InvoicingModule] : []),
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: FeatureFlagsGuard,
    },
    {
      provide: APP_GUARD,
      useClass: CsrfOriginGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PlatformRolesGuard,
    },
  ],
})
export class AppModule {}
