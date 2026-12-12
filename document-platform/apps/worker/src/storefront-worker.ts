import { queueConfiguration, queueFairnessEnabled, runTenantQueueJob } from '@docconv/shared-types';
import { DelayedError, Worker, type Job } from 'bullmq';
import type IORedis from 'ioredis';
import { BLOG_SCRAPE_QUEUE, StorefrontError, StorefrontScraper, type StorefrontScrapeRequest } from '@docconv/blog-engine';
import { UrlSecurityError } from '@docconv/url-security';
import { observeJob, workerLogger as logger } from '@docconv/logging';
import { renderStorefront } from './storefront-renderer';

export function startStorefrontWorker(connection: IORedis) {
  const rendererUrl = process.env.BLOG_RENDERER_URL;
  if (!rendererUrl && process.env.DEPLOYMENT_MODE === 'DOCKER_NATIVE') {
    throw new Error('BLOG_RENDERER_URL is required for containerized storefront scraping.');
  }
  const spec = queueConfiguration(BLOG_SCRAPE_QUEUE);
  const scrape = async (job: Job<StorefrontScrapeRequest & { organizationId?: string }>) => {
    const signal = AbortSignal.timeout(spec.timeoutMs);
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
  };
  return new Worker<StorefrontScrapeRequest & { organizationId?: string }>(spec.name, (job, token) => observeJob(() => connection, 'blog', job.id, job.data.organizationId, async () => {
    if (!queueFairnessEnabled()) return scrape(job);
    return runTenantQueueJob(connection, spec.id, job.data.organizationId, spec.timeoutMs, async (until) => {
      await job.moveToDelayed(until, token);
      throw new DelayedError();
    }, () => scrape(job));
  }), { connection, prefix: spec.prefix, concurrency: spec.concurrency });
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
