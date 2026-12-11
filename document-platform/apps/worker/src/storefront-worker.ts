import { Worker } from 'bullmq';
import type IORedis from 'ioredis';
import { BLOG_SCRAPE_QUEUE, StorefrontError, StorefrontScraper, type StorefrontScrapeRequest } from '@docconv/blog-engine';
import { UrlSecurityError } from '@docconv/url-security';
import { workerLogger as logger } from '@docconv/logging';
import { renderStorefront } from './storefront-renderer';

export function startStorefrontWorker(connection: IORedis) {
  const rendererUrl = process.env.BLOG_RENDERER_URL;
  if (!rendererUrl && process.env.DEPLOYMENT_MODE === 'DOCKER_NATIVE') {
    throw new Error('BLOG_RENDERER_URL is required for containerized storefront scraping.');
  }
  const desired = Number(process.env.BLOG_SCRAPER_MAX_BROWSERS || 2);
  const concurrency = Number.isInteger(desired) && desired > 0 ? Math.min(desired, 8) : 2;
  return new Worker<StorefrontScrapeRequest>(BLOG_SCRAPE_QUEUE, async (job) => {
    const signal = AbortSignal.timeout(45_000);
    const onBlocked = (details: { hostname: string; address: string }) => {
      logger.warn({ scrapeJobId: job.id, ...details }, 'Blocked storefront destination');
    };
    const scraper = new StorefrontScraper(
      (url) => rendererUrl
        ? renderInIsolatedService(rendererUrl, url, signal, job.id)
        : renderStorefront(url, signal, onBlocked),
      signal,
      onBlocked,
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

async function renderInIsolatedService(
  endpoint: string,
  url: string,
  signal: AbortSignal,
  jobId?: string,
): Promise<{ html: string; status?: number }> {
  const response = await fetch(new URL('/render', endpoint), {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url, jobId }),
    signal,
  });
  if (response.status === 400) {
    throw new StorefrontError('The storefront URL was rejected by the renderer.');
  }
  if (!response.ok) throw new Error('The isolated storefront renderer is unavailable.');
  return await response.json() as { html: string; status?: number };
}
