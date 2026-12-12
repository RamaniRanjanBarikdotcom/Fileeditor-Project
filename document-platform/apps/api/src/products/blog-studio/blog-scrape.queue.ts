import { PLATFORM_SDK, productQueuePriority, type PlatformSdk } from '@docconv/platform-sdk';
import { blogScrapeQueue } from './blog-studio.constants';
import { BadGatewayException, Inject, Injectable, OnModuleDestroy, Optional, ServiceUnavailableException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue, QueueEvents } from 'bullmq';
import {
  type StorefrontScrapeRequest,
  type StorefrontScrapeResult,
} from '@docconv/blog-engine';

@Injectable()
export class BlogScrapeQueue implements OnModuleDestroy {
  private events?: QueueEvents;

  constructor(
    @InjectQueue(blogScrapeQueue.name)
    private readonly queue: Queue<StorefrontScrapeRequest & { organizationId?: string }, StorefrontScrapeReply> | null,
    @Optional() @Inject(PLATFORM_SDK) private readonly sdk?: PlatformSdk,
  ) {}

  async scrape(request: StorefrontScrapeRequest, organizationId?: string): Promise<StorefrontScrapeResult> {
    if (!this.queue) throw new ServiceUnavailableException('Storefront scraping requires an enabled worker.');
    this.events ??= new QueueEvents(blogScrapeQueue.name, {
      prefix: blogScrapeQueue.prefix,
      connection: this.queue.opts.connection,
    });
    const job = await this.queue.add('scrape', { ...request, organizationId }, {
      priority: await productQueuePriority(this.sdk, organizationId, 'blog'),
      removeOnComplete: { age: 300, count: 100 },
      removeOnFail: { age: 300, count: 100 },
    });
    let reply: StorefrontScrapeReply;
    try {
      reply = await job.waitUntilFinished(this.events, blogScrapeQueue.timeoutMs + 20_000);
    } catch {
      throw new BadGatewayException('The storefront scraping worker did not return a result.');
    }
    if ('error' in reply) throw new BadGatewayException(reply.error);
    return reply;
  }

  async onModuleDestroy(): Promise<void> {
    await this.events?.close();
  }
}

type StorefrontScrapeReply = StorefrontScrapeResult | { error: string };
