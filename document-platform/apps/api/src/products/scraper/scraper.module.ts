import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject, Injectable, Module,
  NotFoundException, Param, Post, Query, Req, ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import { InjectQueue, BullModule } from '@nestjs/bullmq';
import { PLATFORM_SDK, productQueuePriority, type PlatformRequest, type PlatformSdk } from '@docconv/platform-sdk';
import {
  creditCost, queueConfiguration, SCRAPER_EXPORT_FORMATS, SCRAPER_JOB_MODES, SCRAPER_PAGE_CAP, SCRAPER_POLICY_VERSION,
  scraperExportKey, scraperResultKey, type ScraperExportFormat, type ScraperJobMode,
} from '@docconv/shared-types';
import {
  browserOptionsRequested, classifyTarget, DEFAULT_ACCESS_POLICY, extractionRequestSchema, safeErrorMessage, SCRAPER_CONTRACT_VERSION,
  type ScraperErrorCode, type TargetPolicyDecision,
} from '@docconv/scraper-core';
import { createStorageConfig, StorageClient } from '@docconv/storage';
import { validateHttpUrl } from '@docconv/url-security';
import { IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import type { Queue } from 'bullmq';
import { ProductDatabases } from '../../common/product-databases.service';
import { cursorListArgs, cursorPage } from '../../common/cursor-page';

/** Why a target is refused before a job is created (HTTP 422). */
const REFUSAL_CODES: Record<Exclude<TargetPolicyDecision, 'allowed'>, ScraperErrorCode> = {
  'connector-required': 'CONNECTOR_UNAVAILABLE',
  restricted: 'POLICY_RESTRICTED',
  unsupported: 'UNSUPPORTED_TARGET',
};

const queue = queueConfiguration('scraper:crawl');
const policy = SCRAPER_POLICY_VERSION;
const maxPages = SCRAPER_PAGE_CAP;

class AcceptPolicy {
  @IsString() @MaxLength(80) version!: string;
}

class StartCrawl {
  @IsString() @MaxLength(4096) url!: string;
  @IsInt() @Min(1) @Max(maxPages) maxPages!: number;
  @IsUUID() requestId!: string;
  /** crawl (default) or extract: one page through the static extraction engines. */
  @IsOptional() @IsIn(SCRAPER_JOB_MODES) mode?: ScraperJobMode;
  /**
   * Extract mode only: { fields?, recordSelector?, maxRecords?, include?, discover?, acquisition?, browser? },
   * validated by the scraper contract. acquisition is auto (default), static or browser.
   */
  @IsOptional() @IsObject() extraction?: Record<string, unknown>;
}

const EXTRACTION_OPTIONS = new Set(['fields', 'recordSelector', 'maxRecords', 'include', 'discover', 'acquisition', 'browser']);

/**
 * The stored options of an extract job, checked against the scraper contract (the
 * same schema the worker's planner applies). Field definitions are declarative
 * data: selectors, JSON paths and meta names; nothing executable is accepted.
 */
/** JSON equality that ignores object key order (Postgres jsonb does not keep it). */
export function sameJson(a: unknown, b: unknown): boolean {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]));
    }
    return value;
  };
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

export function extractionOptions(url: string, input: Record<string, unknown> | undefined): Record<string, unknown> {
  const options = input ?? {};
  const unknown = Object.keys(options).filter((key) => !EXTRACTION_OPTIONS.has(key));
  if (unknown.length) throw new BadRequestException(`Unknown extraction option: ${unknown[0]!.slice(0, 40)}`);
  const fields = options.fields;
  if (fields !== undefined && (!Array.isArray(fields) || fields.length > 50)) throw new BadRequestException('Add at most 50 fields.');
  const stored: Record<string, unknown> = {
    ...(Array.isArray(fields) && fields.length && { schema: {
      id: 'user-fields', version: 1, fields,
      ...(options.recordSelector !== undefined && options.recordSelector !== '' && { recordSelector: options.recordSelector }),
      ...(options.maxRecords !== undefined && { maxRecords: options.maxRecords }),
    } }),
    ...(options.include !== undefined && { include: options.include }),
    ...(options.acquisition !== undefined && options.acquisition !== 'auto' && { acquisition: options.acquisition }),
    ...(options.browser !== undefined && { browser: options.browser }),
    discover: options.discover !== false,
  };
  const parsed = extractionRequestSchema.safeParse({ contractVersion: SCRAPER_CONTRACT_VERSION, mode: 'extract', targets: [{ kind: 'url', url }], ...stored });
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    const path = issue.path.join('.').replace(/^schema\./, '');
    throw new BadRequestException(`${path || 'extraction'}: ${issue.message}`.slice(0, 300));
  }
  if (parsed.data.acquisition === 'static' && browserOptionsRequested(parsed.data)) {
    throw new BadRequestException('Browser settings apply only in automatic or headless browser mode.');
  }
  if (!Array.isArray(fields) || !fields.length) {
    if (options.recordSelector !== undefined && options.recordSelector !== '') throw new BadRequestException('A record selector needs at least one field.');
  }
  return stored;
}

@Injectable()
class ScraperService {
  private readonly storage = new StorageClient(createStorageConfig({ ...process.env,
    STORAGE_BUCKET_OUTPUTS: process.env.SCRAPER_EXPORT_BUCKET ?? process.env.STORAGE_BUCKET_OUTPUTS,
  }));

  constructor(
    @Inject(PLATFORM_SDK) readonly sdk: PlatformSdk,
    private readonly databases: ProductDatabases,
    @InjectQueue(queue.name) private readonly jobs: Queue,
  ) {}

  private get db() {
    return this.databases.forSchema('scraper');
  }

  async info(orgId: string) {
    const accepted = Boolean(await this.db.scraperPolicyAcceptance.findUnique({ where: { orgId_version: { orgId, version: policy } } }));
    return { policy, accepted, pageCap: maxPages, creditsPerPage: creditCost('scraper.page') };
  }

  async accept(orgId: string, userId: string, version: string) {
    this.requireApprovedPolicy();
    if (version !== policy) throw new ConflictException('Reload the current scraper policy.');
    await this.db.scraperPolicyAcceptance.upsert({
      where: { orgId_version: { orgId, version } }, update: {}, create: { orgId, version, userId },
    });
    await this.sdk.audit.log({ orgId, actorId: userId, action: 'scraper.policy.accepted', metadata: { version } });
    return { accepted: true, version };
  }

  async start(orgId: string, input: StartCrawl) {
    this.requireApprovedPolicy();
    if (!(await this.info(orgId)).accepted) throw new ForbiddenException('A workspace manager must accept the scraper policy first.');
    const url = validateHttpUrl(input.url);
    url.hash = '';
    // Refuse, before anything is stored or charged, targets the crawler must not take:
    // connector-only platforms (no connector is deployed yet), operator-blocked platforms and
    // unsupported kinds. The worker repeats this through the planner before any fetch.
    const target = classifyTarget({ kind: 'url', url: url.href }, { policy: { ...DEFAULT_ACCESS_POLICY, policyVersion: policy, acceptedVersion: policy } });
    if (target.policy !== 'allowed') {
      const code = REFUSAL_CODES[target.policy];
      const message = safeErrorMessage(code);
      // Also in the { success, error } shape the web client reads, so the page shows the reason.
      throw new UnprocessableEntityException({ success: false, statusCode: 422, code, message, error: { code, message } });
    }
    const mode: ScraperJobMode = input.mode ?? 'crawl';
    if (mode === 'crawl' && input.extraction !== undefined) throw new BadRequestException('Extraction options apply to extract jobs only.');
    if (mode === 'extract' && input.maxPages !== 1) throw new BadRequestException('An extraction reads one page; set maxPages to 1.');
    const requestJson = mode === 'extract' ? extractionOptions(url.href, input.extraction) : undefined;
    const job = await this.db.scraperJob.upsert({
      where: { orgId_requestId: { orgId, requestId: input.requestId } }, update: {},
      create: { orgId, requestId: input.requestId, url: url.href, maxPages: input.maxPages, mode,
        ...(requestJson && { requestJson: requestJson as object }) },
    });
    if (job.url !== url.href || job.maxPages !== input.maxPages || job.mode !== mode
      || !sameJson(job.requestJson ?? null, requestJson ?? null)) {
      throw new ConflictException('This request ID belongs to a different job.');
    }
    if (job.status === 'pending') {
      if (!this.sdk.credits.reserveMetered) throw new ServiceUnavailableException('Workspace metering is unavailable.');
      await this.sdk.credits.reserveMetered(orgId, {
        key: 'scraper.pages.monthly', units: job.maxPages, credits: creditCost('scraper.page', job.maxPages),
        reason: 'scraper.page', requestId: `scraper:${job.id}`,
      });
      await this.db.scraperJob.updateMany({ where: { orgId, id: job.id, status: 'pending' }, data: { status: 'queued' } });
    }
    if (job.status === 'pending' || job.status === 'queued') {
      const priority = await productQueuePriority(this.sdk, orgId, 'scraper');
      await this.jobs.add('crawl', { id: job.id, orgId }, {
        jobId: job.id, ...(priority && { priority }), removeOnComplete: true, removeOnFail: 1000,
      });
    }
    return { id: job.id, status: job.status === 'pending' ? 'queued' : job.status, creditCost: creditCost('scraper.page', job.maxPages) };
  }

  async list(orgId: string, after = 'start', limit?: string) {
    const page = cursorListArgs(after, limit);
    const rows = await this.db.scraperJob.findMany({ where: { orgId }, omit: { requestJson: true, purgedAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...page });
    return cursorPage(rows, page.take - 1);
  }

  async download(orgId: string, id: string, format: string) {
    if (!SCRAPER_EXPORT_FORMATS.includes(format as ScraperExportFormat)) throw new NotFoundException();
    const job = await this.db.scraperJob.findUnique({ where: { id, orgId }, select: { status: true, expiresAt: true, mode: true, purgedAt: true } });
    if (job?.status !== 'complete' || !job.expiresAt || job.purgedAt) throw new NotFoundException('This export is unavailable.');
    const expires = Math.min(300, Math.floor((job.expiresAt.getTime() - Date.now()) / 1000));
    if (expires <= 0) throw new NotFoundException('This export has expired.');
    return { url: await this.storage.getSignedDownloadUrl('outputs', scraperExportKey(orgId, id, format as ScraperExportFormat),
      expires, `scraper-${job.mode === 'extract' ? 'extraction' : 'pages'}.${format}`), expiresInSeconds: expires };
  }

  /**
   * The stored result of an extract job in this workspace: records, evidence,
   * warnings and diagnostics (never the page itself). Same availability rules as
   * the exports: complete, not expired, not purged.
   */
  async result(orgId: string, id: string) {
    const job = await this.db.scraperJob.findUnique({ where: { id, orgId },
      select: { id: true, url: true, status: true, mode: true, outcome: true, expiresAt: true, purgedAt: true } });
    if (!job || job.mode !== 'extract' || job.status !== 'complete' || !job.expiresAt || job.purgedAt) throw new NotFoundException('This result is unavailable.');
    if (job.expiresAt.getTime() <= Date.now()) throw new NotFoundException('This result has expired.');
    const body = await this.storage.downloadBuffer('outputs', scraperResultKey(orgId, id)).catch(() => {
      throw new NotFoundException('This result is unavailable.');
    });
    return { job: { id: job.id, url: job.url, outcome: job.outcome, expiresAt: job.expiresAt }, result: JSON.parse(body.toString('utf8')) as unknown };
  }

  private requireApprovedPolicy() {
    if (process.env.SCRAPER_APPROVED_POLICY_VERSION !== policy) throw new ServiceUnavailableException('The scraper policy is awaiting approval.');
  }
}

@Controller('scraper')
class ScraperController {
  constructor(private readonly scraper: ScraperService) {}

  private async principal(request: PlatformRequest) {
    const principal = await this.scraper.sdk.auth.requireUser(request);
    await this.scraper.sdk.entitlements.require(principal.orgId, 'scraper.access');
    return principal;
  }

  @Get('policy')
  async info(@Req() request: PlatformRequest) {
    const { orgId } = await this.principal(request);
    return { success: true, data: await this.scraper.info(orgId) };
  }

  @Post('policy')
  async accept(@Req() request: PlatformRequest, @Body() input: AcceptPolicy) {
    const actor = await this.principal(request);
    if (!actor.roles.some((role) => role === 'OWNER' || role === 'ADMIN')) throw new ForbiddenException();
    return { success: true, data: await this.scraper.accept(actor.orgId, actor.userId, input.version) };
  }

  @Post('jobs')
  async start(@Req() request: PlatformRequest, @Body() input: StartCrawl) {
    const actor = await this.principal(request);
    if (!actor.roles.some((role) => role !== 'VIEWER')) throw new ForbiddenException();
    return { success: true, data: await this.scraper.start(actor.orgId, input) };
  }

  @Get('jobs')
  async list(@Req() request: PlatformRequest, @Query('after') after?: string, @Query('limit') limit?: string) {
    const { orgId } = await this.principal(request);
    return { success: true, ...await this.scraper.list(orgId, after, limit) };
  }

  @Get('jobs/:id/result')
  async result(@Req() request: PlatformRequest, @Param('id') id: string) {
    const { orgId } = await this.principal(request);
    return { success: true, data: await this.scraper.result(orgId, id) };
  }

  @Get('jobs/:id/export/:format')
  async download(@Req() request: PlatformRequest, @Param('id') id: string, @Param('format') format: string) {
    const { orgId } = await this.principal(request);
    return { success: true, data: await this.scraper.download(orgId, id, format) };
  }
}

@Module({
  imports: [BullModule.registerQueue({ name: queue.name, prefix: queue.prefix })],
  controllers: [ScraperController],
  providers: [ScraperService],
})
export class ScraperModule {}
