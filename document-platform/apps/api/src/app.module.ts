import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { BullModule } from '@nestjs/bullmq';
import { APP_GUARD, DiscoveryModule } from '@nestjs/core';

import { PrismaModule } from './common/prisma.module';
import { AccessModule } from './access/access.module';
import { AuditModule } from './audit/audit.module';
import { AuthenticationGuard } from './access/guards/authentication.guard';
import { PermissionGuard } from './access/guards/permission.guard';
import { TenantContextGuard } from './access/guards/tenant-context.guard';
import { MeModule } from './me/me.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { PlatformModule } from './platform/platform.module';
import { TenancyModule } from './tenancy/tenancy.module';
import { FilesModule } from './files/files.module';
import { ConversionsModule } from './conversions/conversions.module';
import { TemplatesModule } from './templates/templates.module';
import { PresetsModule } from './presets/presets.module';
import { HealthModule } from './health/health.module';
import { EventsModule } from './events/events.module';
import { FeatureFlagsModule } from './feature-flags/feature-flags.module';
import { ToolsModule } from './tools/tools.module';
import { CatalogModule } from './catalog/catalog.module';
import { CommerceModule } from './commerce/commerce.module';
import { PaymentsModule } from './payments/payments.module';
import { LicensesModule } from './licenses/licenses.module';
import { DownloadsModule } from './downloads/downloads.module';
import { PlatformRolesGuard } from './common/guards/platform-roles.guard';
import { CsrfOriginGuard } from './common/guards/csrf-origin.guard';
import { CapabilitiesModule } from './capabilities/capabilities.module';
import { AiMemoryModule } from './ai-memory/ai-memory.module';
import { FeatureFlagsGuard } from './feature-flags/feature-flags.guard';
import { BlogStudioModule } from './blog-studio/blog-studio.module';
import { SaasPlansModule } from './saas-plans/saas-plans.module';
import { InvoicingModule } from './invoicing/invoicing.module';

const redisQueuesEnabled = process.env.REDIS_ENABLED !== 'false';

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
    AccessModule,
    AuditModule,
    DiscoveryModule,
    MeModule,

    // ─── Core Platform Modules ──────────────────────────────
    FeatureFlagsModule,
    CapabilitiesModule,
    ToolsModule,
    CatalogModule,
    CommerceModule,
    PaymentsModule,
    LicensesModule,
    DownloadsModule,
    AuthModule,
    UsersModule,
    TenancyModule,
    PlatformModule,
    FilesModule,
    ConversionsModule,
    TemplatesModule,
    PresetsModule,
    HealthModule,
    EventsModule,
    AiMemoryModule,
    BlogStudioModule,
    SaasPlansModule,
    InvoicingModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    { provide: APP_GUARD, useClass: AuthenticationGuard },
    { provide: APP_GUARD, useClass: TenantContextGuard },
    {
      provide: APP_GUARD,
      useClass: FeatureFlagsGuard,
    },
    {
      provide: APP_GUARD,
      useClass: CsrfOriginGuard,
    },
    { provide: APP_GUARD, useClass: PermissionGuard },
    {
      provide: APP_GUARD,
      useClass: PlatformRolesGuard,
    },
  ],
})
export class AppModule {}
