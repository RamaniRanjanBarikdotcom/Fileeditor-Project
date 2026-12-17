import {
  Body, ConflictException, Controller, ForbiddenException, Get, Inject, Injectable, Module,
  NotFoundException, Param, Post, Query, Req, ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import { InjectQueue, BullModule } from '@nestjs/bullmq';
import { PLATFORM_SDK, productQueuePriority, type PlatformRequest, type PlatformSdk } from '@docconv/platform-sdk';
import {
  creditCost, queueConfiguration, SCRAPER_EXPORT_FORMATS, SCRAPER_PAGE_CAP, SCRAPER_POLICY_VERSION,
  scraperExportKey, type ScraperExportFormat,
} from '@docconv/shared-types';
import { classifyTarget, DEFAULT_ACCESS_POLICY, safeErrorMessage, type ScraperErrorCode, type TargetPolicyDecision } from '@docconv/scraper-core';
import { createStorageConfig, StorageClient } from '@docconv/storage';
import { validateHttpUrl } from '@docconv/url-security';
import { IsInt, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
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
    const job = await this.db.scraperJob.upsert({
      where: { orgId_requestId: { orgId, requestId: input.requestId } }, update: {},
      create: { orgId, requestId: input.requestId, url: url.href, maxPages: input.maxPages },
    });
    if (job.url !== url.href || job.maxPages !== input.maxPages) throw new ConflictException('This request ID belongs to a different crawl.');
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
    const rows = await this.db.scraperJob.findMany({ where: { orgId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...page });
    return cursorPage(rows, page.take - 1);
  }

  async download(orgId: string, id: string, format: string) {
    if (!SCRAPER_EXPORT_FORMATS.includes(format as ScraperExportFormat)) throw new NotFoundException();
    const job = await this.db.scraperJob.findUnique({ where: { id, orgId }, select: { status: true, expiresAt: true } });
    if (job?.status !== 'complete' || !job.expiresAt) throw new NotFoundException('This export is unavailable.');
    const expires = Math.min(300, Math.floor((job.expiresAt.getTime() - Date.now()) / 1000));
    if (expires <= 0) throw new NotFoundException('This export has expired.');
    return { url: await this.storage.getSignedDownloadUrl('outputs', scraperExportKey(orgId, id, format as ScraperExportFormat),
      expires, `scraper-pages.${format}`), expiresInSeconds: expires };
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
