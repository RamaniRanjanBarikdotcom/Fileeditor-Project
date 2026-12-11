import { BadGatewayException, Injectable, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue, QueueEvents } from 'bullmq';
import {
  BLOG_SCRAPE_QUEUE,
  type StorefrontScrapeRequest,
  type StorefrontScrapeResult,
} from '@docconv/blog-engine';

@Injectable()
export class BlogScrapeQueue implements OnModuleDestroy {
  private events?: QueueEvents;

  constructor(
    @InjectQueue(BLOG_SCRAPE_QUEUE)
    private readonly queue: Queue<StorefrontScrapeRequest, StorefrontScrapeReply> | null,
  ) {}

  async scrape(request: StorefrontScrapeRequest): Promise<StorefrontScrapeResult> {
    if (!this.queue) throw new ServiceUnavailableException('Storefront scraping requires an enabled worker.');
    this.events ??= new QueueEvents(BLOG_SCRAPE_QUEUE, {
      connection: this.queue.opts.connection,
    });
    const job = await this.queue.add('scrape', request, {
      removeOnComplete: { age: 300, count: 100 },
      removeOnFail: { age: 300, count: 100 },
    });
    let reply: StorefrontScrapeReply;
    try {
      reply = await job.waitUntilFinished(this.events, 65_000);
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
