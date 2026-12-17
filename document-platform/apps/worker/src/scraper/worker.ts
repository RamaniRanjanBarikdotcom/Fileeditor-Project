import { PrismaClient } from '@prisma/client';
import { DelayedError, Queue, Worker } from 'bullmq';
import type Redis from 'ioredis';
import { createStorageConfig, StorageClient } from '@docconv/storage';
import { observeJob, workerLogger as logger, reportOperationalError } from '@docconv/logging';
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ACCESS_POLICY, EngineRegistry, executePlan, planExtraction, rejectedDiagnostics, SCRAPER_CONTRACT_VERSION,
  type AccessPolicy, type ExecutionDiagnostics, type JobContext, type ResourceBudget,
} from '@docconv/scraper-core';
import {
  productDatabaseUrl, queueConfiguration, reserveScraperBandwidth, runTenantQueueJob, SCRAPER_PAGE_CAP, SCRAPER_POLICY_VERSION,
  scraperExportKey,
} from '@docconv/shared-types';
import * as XLSX from 'sheetjs-style';
import { CrawlPolicyError, RATE_LIMIT_POLICY, reserveDomainSlot, responseLimitBytes, type CrawlPage, type CrawlResponse } from './crawl';
import { PlanKEngine, pagesFromRecords } from './plan-k-engine';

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

/** Egress statuses (see egress.ts) mapped to stored error codes; anything else is an outage. */
export function egressErrorCode(status: number): string {
  return ({ 422: 'UNSAFE_DESTINATION', 413: 'RESPONSE_TOO_LARGE', 504: 'UPSTREAM_TIMEOUT' } as Record<number, string>)[status]
    ?? 'EGRESS_UNAVAILABLE';
}

/** SCRAPER_DISABLED_ENGINES: comma-separated engine ids to switch off. */
export function disabledEngines(value: string | undefined): string[] {
  return (value ?? '').split(',').map((id) => id.trim()).filter(Boolean);
}

function logDiagnostics(diagnostics: ExecutionDiagnostics) {
  // Redacted by construction: the target passes through redactUrl and no page content is included.
  logger.info({ scraper: diagnostics }, 'Scraper execution finished');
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
  const healthUrl = new URL('/health/ready', egress);
  const registry = new EngineRegistry({ disabled: disabledEngines(process.env.SCRAPER_DISABLED_ENGINES) }).register(new PlanKEngine({
    configured: true,
    probe: async () => (await fetch(healthUrl, { signal: AbortSignal.timeout(2000), redirect: 'error' })).ok,
    fetchPage: async (url, deadline, { orgId, perHostDelayMs }) => {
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
      await reserveDomainSlot(redis, url, perHostDelayMs, deadline);
      const response = await fetch(egress, {
        method: 'POST', body: url.href, signal: deadline, redirect: 'error',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' },
      });
      if (!response.ok) throw new CrawlPolicyError(egressErrorCode(response.status));
      return await response.json() as CrawlResponse;
    },
  }));
  const unknownDisabled = registry.unknownDisabled();
  if (unknownDisabled.length) throw new Error(`SCRAPER_DISABLED_ENGINES names unknown engines: ${unknownDisabled.join(', ')}`);
  // Administrator limits for the PLAN K path, each enforced: pages by the crawl loop; requests,
  // redirect chains and response bytes by the engine; duration by the deadline; response size
  // also by the egress; host delay by the shared Redis slot. Requests narrow these, never widen.
  // Requests: every page may use the bounded 429 retries, plus robots.txt and its redirects.
  const adminBudget: ResourceBudget = {
    maxPages: SCRAPER_PAGE_CAP, maxRequests: SCRAPER_PAGE_CAP * (1 + RATE_LIMIT_POLICY.maxRetries) + 5, maxRedirects: 10, maxDurationMs: timeout,
    maxResponseBytes: responseLimitBytes, maxConcurrency: 1, perHostDelayMs: delayMs,
  };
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
        const fail = async (code: string) => {
          await db.scraperJob.updateMany({ where: owned, data: { status: 'failed', errorCode: code } });
          throw new CrawlPolicyError(code);
        };
        const context: JobContext = { orgId, roles: [], jobId: id, correlationId: randomUUID(), requestedAt: record.createdAt.toISOString() };
        const accepted = await db.scraperPolicyAcceptance.findUnique({ where: { orgId_version: { orgId, version: SCRAPER_POLICY_VERSION } } });
        const policy: AccessPolicy = { ...DEFAULT_ACCESS_POLICY, policyVersion: SCRAPER_POLICY_VERSION,
          acceptedVersion: accepted ? SCRAPER_POLICY_VERSION : null };
        const request = { contractVersion: SCRAPER_CONTRACT_VERSION, mode: 'crawl', targets: [{ kind: 'url', url: record.url }],
          budget: { maxPages: record.maxPages } };
        const plan = await planExtraction(request, { registry, job: context, policy, adminBudget });
        if (plan.status === 'rejected') {
          logDiagnostics(rejectedDiagnostics(plan, context, record.url));
          return fail(plan.error.legacyCode ?? plan.error.code);
        }
        const result = await executePlan(plan, registry, context, policy, signal);
        logDiagnostics(result.diagnostics);
        if (result.outcome !== 'success') return fail(result.errors[0]?.legacyCode ?? 'CRAWL_FAILED');
        const pages: CrawlPage[] = pagesFromRecords(result.records);
        try {
          for (const { format, type, body } of crawlExports(pages)) {
            await storage.upload('outputs', scraperExportKey(orgId, id, format), body, type, undefined, signal);
          }
        } catch {
          return fail(signal.aborted ? 'CRAWL_TIMEOUT' : 'CRAWL_FAILED');
        }
        // A run past its deadline never publishes: the row stays out of 'complete', so the
        // exports written above are not downloadable (downloads require a complete job).
        if (signal.aborted) return fail('CRAWL_TIMEOUT');
        await db.scraperJob.updateMany({ where: owned, data: { status: 'complete', pageCount: pages.length,
          expiresAt: new Date(Date.now() + 86_400_000) } });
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
