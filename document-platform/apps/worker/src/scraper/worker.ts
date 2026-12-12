import { PrismaClient } from '@prisma/client';
import { DelayedError, Queue, Worker } from 'bullmq';
import type Redis from 'ioredis';
import { createStorageConfig, StorageClient } from '@docconv/storage';
import { observeJob, workerLogger as logger, reportOperationalError } from '@docconv/logging';
import {
  productDatabaseUrl, queueConfiguration, reserveScraperBandwidth, runTenantQueueJob, scraperExportKey,
} from '@docconv/shared-types';
import * as XLSX from 'sheetjs-style';
import { crawl, CrawlPolicyError, reserveDomainSlot, responseLimitBytes, type CrawlPage, type CrawlResponse } from './crawl';

type CrawlDelivery = { id: string; orgId: string };

function spreadsheetCell(value: string) {
  return /^[\s]*[=+\-@]/.test(value) ? "'" + value : value;
}

export function crawlExports(pages: CrawlPage[]) {
  const rows = pages.map((page) => ({ url: page.url, title: spreadsheetCell(page.title), status: page.status }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), 'Pages');
  const csvRow = (list: (number | string)[]) => list.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(',');
  const csv = ['url,title,status', ...rows.map(({ url, title, status }) => csvRow([url, title, status]))].join('\r\n');
  return [
    { format: 'json', type: 'application/json', body: JSON.stringify(pages) },
    { format: 'csv', type: 'text/csv; charset=utf-8', body: csv },
    { format: 'xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      body: XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer },
  ] as const;
}

export function startScraperWorker(redis: Redis) {
  const egress = new URL('/page', process.env.SCRAPER_EGRESS_URL);
  const token = process.env.SCRAPER_EGRESS_TOKEN;
  if (!token || token.length < 24 || !['http:', 'https:'].includes(egress.protocol) || egress.username || egress.password) {
    throw new Error('Configure the isolated scraper egress URL and token.');
  }
  const db = new PrismaClient({ datasourceUrl: productDatabaseUrl('scraper') });
  const storage = new StorageClient(createStorageConfig({ ...process.env,
    STORAGE_BUCKET_OUTPUTS: process.env.SCRAPER_EXPORT_BUCKET ?? process.env.STORAGE_BUCKET_OUTPUTS,
  }));
  const config = queueConfiguration('scraper:crawl');
  const transport = { connection: redis, prefix: config.prefix, concurrency: config.concurrency };
  const queue = new Queue<CrawlDelivery>(config.name, transport);
  const timeout = config.timeoutMs;
  const requestedDelay = Number(process.env.SCRAPER_DOMAIN_DELAY_MS);
  const delayMs = Number.isSafeInteger(requestedDelay) ? Math.min(60_000, Math.max(1000, requestedDelay)) : 1000;
  const worker = new Worker<CrawlDelivery>(config.name, (job, lease) =>
    observeJob(() => redis, 'scraper', job.data.id, job.data.orgId, async () => {
      const { id, orgId } = job.data;
      return runTenantQueueJob(redis, config.id, orgId, timeout, async (until) => {
        await job.moveToDelayed(until, lease);
        throw new DelayedError();
      }, async () => {
        const startedAt = new Date();
        const record = await db.scraperJob.findUnique({ where: { id, orgId } });
        if (!record || !['queued', 'running'].includes(record.status)) return;
        if (record.status === 'running' && record.startedAt && Date.now() - record.startedAt.getTime() <= timeout) {
          await job.moveToDelayed(record.startedAt.getTime() + timeout + 1000, lease);
          throw new DelayedError();
        }
        const claimed = await db.scraperJob.updateMany({ where: { id, orgId, status: record.status, startedAt: record.startedAt },
          data: { status: 'running', startedAt } });
        if (!claimed.count) return;
        const owned = { id, orgId, status: 'running', startedAt };
        const signal = AbortSignal.timeout(timeout);
        try {
          const pages = await crawl(record.url, record.maxPages, async (url, deadline) => {
            let budget;
            try {
              budget = await reserveScraperBandwidth(redis, orgId, responseLimitBytes);
            } catch {
              throw new CrawlPolicyError('BANDWIDTH_BUDGET_UNAVAILABLE');
            }
            if (budget.orgAlert) {
              logger.warn({ threshold: budget.orgAlert }, 'Scraper bandwidth budget threshold reached');
              reportOperationalError('scraper_budget_threshold');
            }
            if (!budget.allowed) throw new CrawlPolicyError('BANDWIDTH_BUDGET_REACHED');
            await reserveDomainSlot(redis, url, delayMs, deadline);
            const response = await fetch(egress, {
              method: 'POST', body: url.href, signal: deadline, redirect: 'error',
              headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' },
            });
            if (!response.ok) throw new CrawlPolicyError('EGRESS_UNAVAILABLE');
            return await response.json() as CrawlResponse;
          }, signal);
          for (const { format, type, body } of crawlExports(pages)) {
            await storage.upload('outputs', scraperExportKey(orgId, id, format), body, type, undefined, signal);
          }
          await db.scraperJob.updateMany({ where: owned, data: { status: 'complete', pageCount: pages.length,
            expiresAt: new Date(Date.now() + 86_400_000) } });
        } catch (error) {
          const code = error instanceof CrawlPolicyError ? error.code : signal.aborted ? 'CRAWL_TIMEOUT' : 'CRAWL_FAILED';
          await db.scraperJob.updateMany({ where: owned, data: { status: 'failed', errorCode: code } });
          throw new CrawlPolicyError(code);
        }
      });
    }), transport);
  const recover = async () => {
    const pending = await db.scraperJob.findMany({
      where: { status: 'queued', createdAt: { lt: new Date(Date.now() - 20_000) } },
      take: 100, select: { id: true, orgId: true },
    });
    for (const job of pending) {
      if (!await queue.getJob(job.id)) await queue.add('crawl', job, { jobId: job.id, removeOnComplete: true, removeOnFail: 1000 });
    }
  };
  const timer = setInterval(() => void recover().catch(() => logger.warn('Scraper job recovery failed')), 20_000);
  timer.unref();
  worker.on('error', () => logger.error('Scraper worker connection failed'));
  return { worker, close: async () => { clearInterval(timer); await worker.close(); await queue.close(); await db.$disconnect(); } };
}
