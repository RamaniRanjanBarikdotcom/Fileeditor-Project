import { PrismaClient } from '@prisma/client';
import { DelayedError, Queue, Worker } from 'bullmq';
import type Redis from 'ioredis';
import { createStorageConfig, StorageClient } from '@docconv/storage';
import { observeJob, workerLogger as logger, reportOperationalError } from '@docconv/logging';
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ACCESS_POLICY, EngineRegistry, executePlan, planExtraction, rejectedDiagnostics, SCRAPER_CONTRACT_VERSION,
  type AccessPolicy, type ExecutionDiagnostics, type JobContext, type PageArtifact, type ResourceBudget,
} from '@docconv/scraper-core';
import { HtmlDomEngine, StructuredDataEngine } from '@docconv/scraper-engines';
import {
  productDatabaseUrl, queueConfiguration, reserveScraperBandwidth, runTenantQueueJob, SCRAPER_PAGE_CAP, SCRAPER_POLICY_VERSION,
  SCRAPER_RETENTION_HOURS, scraperArtifactKey, scraperExportKey, scraperResultKey, scraperScreenshotKey,
} from '@docconv/shared-types';
import * as XLSX from 'sheetjs-style';
import { CrawlPolicyError, RATE_LIMIT_POLICY, reserveDomainSlot, responseLimitBytes, type CrawlPage, type CrawlResponse } from './crawl';
import { BROWSER_ENGINE_ID, BrowserAcquisitionEngine, DEFAULT_BROWSER_LIMITS } from './browser-engine';
import { storedArtifact } from './artifact-store';
import { extractionExports } from './extraction-exports';
import { EGRESS_V2_MAX_BYTES, HttpAcquisitionEngine, TRANSIENT_RETRY_POLICY, type EgressPage } from './http-engine';
import { PlanKEngine, pagesFromRecords } from './plan-k-engine';
import { sweepScraperRetention } from './retention';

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

/**
 * The extract-mode request the worker plans, rebuilt from the stored job: the
 * stored options are data validated by the API and validated again by the planner.
 */
export function extractRequestFor(url: string, stored: unknown) {
  const options = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  return {
    contractVersion: SCRAPER_CONTRACT_VERSION, mode: 'extract', targets: [{ kind: 'url', url }], budget: { maxPages: 1 },
    ...(options.schema !== undefined && { schema: options.schema }),
    ...(options.include !== undefined && { include: options.include }),
    ...(options.acquisition !== undefined && { acquisition: options.acquisition }),
    ...(options.browser !== undefined && { browser: options.browser }),
    discover: options.discover !== false,
  };
}

/**
 * The browser service, when configured (SD-037): its URL must be plain http(s) without
 * credentials and its token long enough. Absent, the browser engine is not registered and
 * automatic mode never escalates.
 */
export function browserServiceConfig(env: NodeJS.ProcessEnv): { url: URL; token: string } | null {
  if (!env.SCRAPER_BROWSER_URL) return null;
  const url = new URL('/render', env.SCRAPER_BROWSER_URL);
  const token = env.SCRAPER_BROWSER_TOKEN ?? '';
  if (token.length < 24 || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Configure the scraper browser service URL and token.');
  }
  return { url, token };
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
  const probe = async () => (await fetch(healthUrl, { signal: AbortSignal.timeout(2000), redirect: 'error' })).ok;
  // Every egress request, from either engine, first reserves workspace bandwidth and the per-host slot.
  const reserve = async (url: URL, deadline: AbortSignal, orgId: string, perHostDelayMs: number, bytes: number) => {
    let budget;
    try {
      budget = await reserveScraperBandwidth(redis, orgId, bytes);
    } catch {
      throw new CrawlPolicyError('BANDWIDTH_BUDGET_UNAVAILABLE');
    }
    if (budget.orgAlert) {
      logger.warn({ threshold: budget.orgAlert }, 'Scraper bandwidth budget threshold reached');
      reportOperationalError('scraper_budget_threshold');
    }
    if (!budget.allowed) throw new CrawlPolicyError('BANDWIDTH_BUDGET_REACHED');
    await reserveDomainSlot(redis, url, perHostDelayMs, deadline);
  };
  // Acquisition engines hand each artifact over here, keyed by job, so the worker can keep them.
  const artifacts = new Map<string, PageArtifact[]>();
  const screenshots = new Map<string, Buffer>();
  const keepArtifact = (jobId: string | undefined, artifact: PageArtifact) => {
    if (jobId) artifacts.set(jobId, [...(artifacts.get(jobId) ?? []), artifact].slice(-3));
  };
  const httpEngine = new HttpAcquisitionEngine({
    configured: true, probe,
    fetchPage: async (url, deadline, { orgId, perHostDelayMs, maxBytes }) => {
      await reserve(url, deadline, orgId, perHostDelayMs, maxBytes);
      const response = await fetch(egress, {
        method: 'POST', body: JSON.stringify({ url: url.href, maxBytes }), signal: deadline, redirect: 'error',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      });
      if (!response.ok) throw new CrawlPolicyError(egressErrorCode(response.status));
      return await response.json() as EgressPage;
    },
    onArtifact: keepArtifact,
  });
  const browserService = browserServiceConfig(process.env);
  const browserEngine = browserService && new BrowserAcquisitionEngine({
    configured: true,
    probe: async () => (await fetch(new URL('/health/ready', browserService.url), { signal: AbortSignal.timeout(2000), redirect: 'error' })).ok,
    reserve: (url, signal, orgId, perHostDelayMs, bytes) => reserve(url, signal, orgId, perHostDelayMs, bytes),
    render: async (task, signal) => {
      const response = await fetch(browserService.url, {
        method: 'POST', body: JSON.stringify(task), signal, redirect: 'error',
        headers: { authorization: `Bearer ${browserService.token}`, 'content-type': 'application/json' },
      });
      if (response.status === 400) throw new CrawlPolicyError('CRAWL_FAILED');
      if (!response.ok) throw new CrawlPolicyError('BROWSER_UNAVAILABLE');
      return await response.json();
    },
    limits: DEFAULT_BROWSER_LIMITS,
    onArtifact: keepArtifact,
    onScreenshot: (jobId, _artifactId, png) => { if (jobId) screenshots.set(jobId, png); },
  });
  const registry = new EngineRegistry({ disabled: disabledEngines(process.env.SCRAPER_DISABLED_ENGINES) }).register(new PlanKEngine({
    configured: true,
    probe,
    fetchPage: async (url, deadline, { orgId, perHostDelayMs }) => {
      await reserve(url, deadline, orgId, perHostDelayMs, responseLimitBytes);
      const response = await fetch(egress, {
        method: 'POST', body: url.href, signal: deadline, redirect: 'error',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' },
      });
      if (!response.ok) throw new CrawlPolicyError(egressErrorCode(response.status));
      return await response.json() as CrawlResponse;
    },
  })).register(httpEngine);
  if (browserEngine) registry.register(browserEngine);
  registry.register(new HtmlDomEngine()).register(new StructuredDataEngine());
  // Disabling the browser engine stays valid when the browser service is not configured (rollback, SD-037).
  const unknownDisabled = registry.unknownDisabled().filter((engineId) => browserEngine || engineId !== BROWSER_ENGINE_ID);
  if (unknownDisabled.length) throw new Error(`SCRAPER_DISABLED_ENGINES names unknown engines: ${unknownDisabled.join(', ')}`);
  // Administrator limits for the PLAN K path, each enforced: pages by the crawl loop; requests,
  // redirect chains and response bytes by the engine; duration by the deadline; response size
  // also by the egress; host delay by the shared Redis slot. Requests narrow these, never widen.
  // Requests: every page may use the bounded 429 retries, plus robots.txt and its redirects.
  const adminBudget: ResourceBudget = {
    maxPages: SCRAPER_PAGE_CAP, maxRequests: SCRAPER_PAGE_CAP * (1 + RATE_LIMIT_POLICY.maxRetries) + 5, maxRedirects: 10, maxDurationMs: timeout,
    maxResponseBytes: responseLimitBytes, maxConcurrency: 1, perHostDelayMs: delayMs,
  };
  // Administrator limits for one-page extraction: every redirect hop may use the bounded
  // 429 or 5xx retries, plus robots.txt (with its redirects) for each origin on the way.
  const extractBudget: ResourceBudget = {
    maxPages: 1, maxRequests: (1 + 10) * (1 + Math.max(RATE_LIMIT_POLICY.maxRetries, TRANSIENT_RETRY_POLICY.maxRetries)) + 10,
    maxRedirects: 10, maxDurationMs: timeout, maxResponseBytes: EGRESS_V2_MAX_BYTES, maxConcurrency: 1, perHostDelayMs: delayMs,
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
        const extract = record.mode === 'extract';
        const request = extract ? extractRequestFor(record.url, record.requestJson)
          : { contractVersion: SCRAPER_CONTRACT_VERSION, mode: 'crawl', targets: [{ kind: 'url', url: record.url }], budget: { maxPages: record.maxPages } };
        const plan = await planExtraction(request, { registry, job: context, policy, adminBudget: extract ? extractBudget : adminBudget });
        if (plan.status === 'rejected') {
          logDiagnostics(rejectedDiagnostics(plan, context, record.url));
          return fail(plan.error.legacyCode ?? plan.error.code);
        }
        artifacts.delete(id);
        screenshots.delete(id);
        const result = await executePlan(plan, registry, context, policy, signal);
        // The artifact the result was read from first, then any other attempt's (SD-039).
        const kept = artifacts.get(id) ?? [];
        const ordered = (result.artifacts ?? []).flatMap((summary) => kept.filter((artifact) => artifact.id === summary.id).slice(0, 1));
        const screenshot = screenshots.get(id);
        artifacts.delete(id);
        screenshots.delete(id);
        logDiagnostics(result.diagnostics);
        if (extract) {
          if (result.outcome !== 'success' && result.outcome !== 'partial') return fail(result.errors[0]?.legacyCode ?? result.errors[0]?.code ?? 'CRAWL_FAILED');
          try {
            await storage.upload('outputs', scraperResultKey(orgId, id), Buffer.from(JSON.stringify(result)), 'application/json', undefined, signal);
            for (const [index, artifact] of ordered.entries()) {
              // The stored copy is minimized (SD-043); one that cannot be is not kept at all.
              const stored = storedArtifact(artifact);
              if (!stored) continue;
              await storage.upload('outputs', scraperArtifactKey(orgId, id, index ? index : undefined), Buffer.from(JSON.stringify(stored)),
                'application/json', undefined, signal);
            }
            if (screenshot) await storage.upload('outputs', scraperScreenshotKey(orgId, id), screenshot, 'image/png', undefined, signal);
            for (const { format, type, body } of extractionExports(result)) {
              await storage.upload('outputs', scraperExportKey(orgId, id, format), body, type, undefined, signal);
            }
          } catch {
            return fail(signal.aborted ? 'CRAWL_TIMEOUT' : 'CRAWL_FAILED');
          }
          if (signal.aborted) return fail('CRAWL_TIMEOUT');
          await db.scraperJob.updateMany({ where: owned, data: { status: 'complete', pageCount: 1, outcome: result.outcome,
            expiresAt: new Date(Date.now() + SCRAPER_RETENTION_HOURS * 3_600_000) } });
          return;
        }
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
        await db.scraperJob.updateMany({ where: owned, data: { status: 'complete', pageCount: pages.length, outcome: 'success',
          expiresAt: new Date(Date.now() + SCRAPER_RETENTION_HOURS * 3_600_000) } });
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
  // Retention (SD-006, SD-032): a job's stored objects are deleted once its exports expire, and
  // those of jobs that failed (which may have written partial objects) a day after creation.
  const sweep = async () => {
    const outcome = await sweepScraperRetention(db, storage, { retentionHours: SCRAPER_RETENTION_HOURS });
    if (outcome.purged || outcome.failed) logger.info(outcome, 'Scraper retention sweep');
    if (outcome.failed) logger.warn({ failed: outcome.failed }, 'Scraper retention left jobs for the next sweep');
  };
  const timer = setInterval(() => {
    void recover().catch(() => logger.warn('Scraper job recovery failed'));
    void sweep().catch(() => logger.warn('Scraper retention sweep failed'));
  }, 20_000);
  timer.unref();
  worker.on('error', () => logger.error('Scraper worker connection failed'));
  return { worker, close: async () => { clearInterval(timer); await worker.close(); await queue.close(); await db.$disconnect(); } };
}
