import { Worker } from 'bullmq';
import type IORedis from 'ioredis';
import { BLOG_SCRAPE_QUEUE, StorefrontError, StorefrontScraper, type StorefrontScrapeRequest } from '@docconv/blog-engine';
import { UrlSecurityError } from '@docconv/url-security';
import { workerLogger as logger } from '@docconv/logging';
import { renderStorefront } from './storefront-renderer';

export function startStorefrontWorker(connection: IORedis) {
  const desired = Number(process.env.BLOG_SCRAPER_MAX_BROWSERS || 2);
  const concurrency = Number.isInteger(desired) && desired > 0 ? Math.min(desired, 8) : 2;
  return new Worker<StorefrontScrapeRequest>(BLOG_SCRAPE_QUEUE, async (job) => {
    const signal = AbortSignal.timeout(45_000);
    const onBlocked = (details: { hostname: string; address: string }) => {
      logger.warn({ scrapeJobId: job.id, ...details }, 'Blocked storefront destination');
    };
    const scraper = new StorefrontScraper(
      (url) => renderStorefront(url, signal, onBlocked), signal, onBlocked,
    );
    try {
      return await scraper.scrape(job.data);
    } catch (error) {
      if (error instanceof StorefrontError || error instanceof UrlSecurityError) {
        return { error: error.message };
      }
      logger.warn({ scrapeJobId: job.id, err: error }, 'Storefront scrape failed');
      return { error: 'The storefront could not be retrieved safely.' };
    }
  }, { connection, concurrency });
}
