import { storefrontScrapingEnabled } from '@docconv/shared-types';
import { blogStudioFlags } from '../feature-flags/blog-studio-flags';
import { omitDisabledBlogRoutes } from './blog-route-registration';
import { BLOG_SCRAPE_QUEUE } from '@docconv/blog-engine';
import { BlogScrapeQueue } from './blog-scrape.queue';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Module, ServiceUnavailableException } from '@nestjs/common';
import { AiProviderModule } from '../ai-memory/ai-provider.module';
import { ConversionsModule } from '../conversions/conversions.module';
import { FilesModule } from '../files/files.module';
import { BlogAiAdapter } from './blog-ai.adapter';
import { BlogOutboxService } from './blog-outbox.service';
import { BlogStudioController } from './blog-studio.controller';
import { BlogStudioProcessor } from './blog-studio.processor';
import { BLOG_STUDIO_QUEUE } from './blog-studio.constants';
import { BlogStudioService } from './blog-studio.service';
import { BlogUsageService } from './blog-usage.service';
import { BlogWebsiteContextService } from './blog-website-context.service';

import { BlogSettingsService } from './blog-settings.service';
import { EncryptionService } from './encryption.service';
import { BlogProvidersService } from './blog-providers.service';
import { BlogPublishingService } from './blog-publishing.service';
import { BlogSchedulerService } from './blog-scheduler.service';
import { BlogProductsService } from './blog-products.service';
import { BlogImagesService } from './blog-images.service';
import { BlogAnalyticsService } from './blog-analytics.service';
import { BlogLogsService } from './blog-logs.service';
import { BlogPermissionsService } from './blog-permissions.service';
import { BlogNotificationsService } from './blog-notifications.service';
import { BlogResearchService } from './blog-research.service';

const queuesEnabled = process.env.REDIS_ENABLED !== 'false';
const flags = blogStudioFlags((key) => process.env[key]);
const scrapeQueueEnabled = storefrontScrapingEnabled(process.env);
omitDisabledBlogRoutes(BlogStudioController, { ...flags, blogStudioScraping: scrapeQueueEnabled, blogStudioScheduler: flags.blogStudioScheduler && queuesEnabled });
const disabledQueue = {
  add: async () => {
    throw new ServiceUnavailableException(
      'Blog Studio generation workers are disabled in this deployment.',
    );
  },
};

@Module({
  imports: [
    AiProviderModule,
    FilesModule,
    ConversionsModule,
    ...(queuesEnabled ? [BullModule.registerQueue({ name: BLOG_STUDIO_QUEUE })] : []),
    ...(scrapeQueueEnabled ? [BullModule.registerQueue({ name: BLOG_SCRAPE_QUEUE })] : []),
  ],
  controllers: [BlogStudioController],
  providers: [
    BlogStudioService,
    BlogUsageService,
    BlogAiAdapter,
    BlogWebsiteContextService,
    BlogOutboxService,
    BlogSettingsService,
    EncryptionService,
    BlogProvidersService,
    BlogPublishingService,
    ...(flags.blogStudioScheduler && queuesEnabled ? [BlogSchedulerService] : []),
    BlogProductsService,
    BlogScrapeQueue,
    ...(!scrapeQueueEnabled ? [{ provide: getQueueToken(BLOG_SCRAPE_QUEUE), useValue: null }] : []),
    BlogImagesService,
    BlogAnalyticsService,
    BlogLogsService,
    BlogPermissionsService,
    BlogNotificationsService,
    BlogResearchService,
    ...(queuesEnabled
      ? [BlogStudioProcessor]
      : [{ provide: getQueueToken(BLOG_STUDIO_QUEUE), useValue: disabledQueue }]),
  ],
  exports: [BlogStudioService, BlogUsageService, BlogPermissionsService, BlogSettingsService, BlogProvidersService],
})
export class BlogStudioModule {}
