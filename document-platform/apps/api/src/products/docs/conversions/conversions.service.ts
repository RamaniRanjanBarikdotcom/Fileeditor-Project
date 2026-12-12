import { type CursorListArgs, cursorPage } from '../../../common/cursor-page';
import { queueConfiguration } from '@docconv/shared-types';
import { CONVERSION_PROGRESS_CHANNEL, ErrorCode, conversionPreviousStates, conversionQualityLevel, creditCost, platformCreditsEnabled, uploadLimitForCapability } from '@docconv/shared-types';
import {
  Injectable,
  Inject,
  Optional,
  NotFoundException,
  BadRequestException,
  ServiceUnavailableException,
  ForbiddenException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../../../common/prisma.service';
import { conversionRouter } from '@docconv/conversion-router';
import { StorageClient, createStorageConfig } from '@docconv/storage';
import {
  InputFormat,
  OutputFormat,
  CreateConversionRequest,
  JobStatus,
  ConversionJobData,
  QUEUE_NAMES,
  ConversionEngine,
  SERVER_PDF_OPERATIONS,
  normalizeConversionOptions,
} from '@docconv/shared-types';
import { listToolDefinitions } from '@docconv/tool-registry';
import { randomUUID } from 'crypto';

/** Out-of-band secrets (never persisted in the database or outbox). */
export interface ConversionSecrets {
  password?: string;
}

export const CONVERSION_SECRET_TTL_SECONDS = 30 * 60;
export const conversionSecretKey = (jobId: string) => `conversion:secret:${jobId}`;
import {
  PlatformRole,
  ReservationStatus,
  SubscriptionPlanTier,
  SubscriptionStatus,
} from '@prisma/client';
import { PLATFORM_SDK, productQueuePriority, type PlatformSdk } from '@docconv/platform-sdk';
import { legacyEntitlement } from '../../../common/organization-access';
import { ConversionOutboxService } from './conversion-outbox.service';
import { RedisService } from '../../../common/redis.service';

@Injectable()
export class ConversionsService implements OnModuleInit {
  private storageClient: StorageClient;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(queueConfiguration(QUEUE_NAMES.HTML).name) private readonly htmlQueue: Queue,
    @InjectQueue(queueConfiguration(QUEUE_NAMES.OFFICE).name) private readonly officeQueue: Queue,
    @InjectQueue(queueConfiguration(QUEUE_NAMES.MARKDOWN).name) private readonly markdownQueue: Queue,
    @InjectQueue(queueConfiguration(QUEUE_NAMES.DATA).name) private readonly dataQueue: Queue,
    @InjectQueue(queueConfiguration(QUEUE_NAMES.DOCUMENT).name) private readonly documentQueue: Queue,
    @InjectQueue(queueConfiguration(QUEUE_NAMES.IMAGE).name) private readonly imageQueue: Queue,
    @InjectQueue(queueConfiguration(QUEUE_NAMES.PDF).name) private readonly pdfQueue: Queue,
    private readonly outbox: ConversionOutboxService,
    private readonly redis: RedisService,
    @Optional() @Inject(PLATFORM_SDK) private readonly sdk?: PlatformSdk,
  ) {
    this.storageClient = new StorageClient(
      createStorageConfig(process.env as Record<string, string | undefined>),
    );
  }

  async onModuleInit() {
    await this.storageClient.ensureAllBuckets();
  }

  private getQueueForEngine(engine: string): Queue {
    const queueName = conversionRouter.getQueueName(engine as any);
    switch (queueName) {
      case QUEUE_NAMES.HTML:
        return this.htmlQueue;
      case QUEUE_NAMES.OFFICE:
        return this.officeQueue;
      case QUEUE_NAMES.MARKDOWN:
        return this.markdownQueue;
      case QUEUE_NAMES.DATA:
        return this.dataQueue;
      case QUEUE_NAMES.DOCUMENT:
        return this.documentQueue;
      case QUEUE_NAMES.IMAGE:
        return this.imageQueue;
      case QUEUE_NAMES.PDF:
        return this.pdfQueue;
      default:
        return this.htmlQueue;
    }
  }

  async createConversion(
    userId: string,
    orgId: string,
    req: CreateConversionRequest,
    secrets: ConversionSecrets = {},
    toolSlug?: string,
    anonymous?: { ownerHash?: string },
  ) {
    if (process.env.REDIS_ENABLED === 'false') {
      throw new ServiceUnavailableException({
        statusCode: 503,
        code: ErrorCode.UNSUPPORTED_CONVERSION,
        message: 'Server conversion workers are disabled in this deployment. Use a browser-capable tool or enable Redis and the worker service.',
      });
    }

    const sourceFile = await this.prisma.storedFile.findFirst({
      where: { id: req.sourceFileId, organizationId: orgId, userId, deletedAt: null },
    });

    if (!sourceFile) throw new NotFoundException('Source file not found.');
    if (sourceFile.status !== 'READY')
      throw new BadRequestException('File is not ready for conversion.');

    const normalizedInput = conversionRouter.normalizeFormat(sourceFile.extension);
    if (!Object.values(InputFormat).includes(normalizedInput as InputFormat)) {
      throw new BadRequestException(`Unsupported source format: ${sourceFile.extension}`);
    }
    const inputFormat = normalizedInput as InputFormat;
    const settings = normalizeConversionOptions(req.settings);
    const operationSpec = settings.pdfOperation
      ? SERVER_PDF_OPERATIONS[settings.pdfOperation]
      : undefined;

    let targetFormat: OutputFormat;
    let adapter: { engine: ConversionEngine } | undefined;
    if (operationSpec) {
      // PDF→PDF operations cannot be routed by format; the operation decides
      // both the engine and the output format.
      if (inputFormat !== InputFormat.PDF) {
        throw new BadRequestException('This tool only accepts PDF files.');
      }
      targetFormat = operationSpec.output as OutputFormat;
      adapter = { engine: ConversionEngine.PDF_OPS };
    } else {
      const normalizedTarget = conversionRouter.normalizeFormat(req.targetFormat);
      if (!Object.values(OutputFormat).includes(normalizedTarget as OutputFormat)) {
        throw new BadRequestException(`Unsupported target format: ${req.targetFormat}`);
      }
      targetFormat = normalizedTarget as OutputFormat;
      adapter = conversionRouter.findAdapter(inputFormat, targetFormat) ?? undefined;
    }

    if (!adapter) {
      throw new BadRequestException(
        `Conversion from ${inputFormat} to ${targetFormat} is not supported.`,
      );
    }
    const resolvedAdapter = adapter;
    // Quota and size limits belong to the tool actually used. Server PDF
    // operations all map PDF → PDF, so matching by format alone would bill
    // whichever PDF tool happens to cost most.
    const accountingSlug =
      toolSlug ??
      (settings.pdfOperation
        ? listToolDefinitions().find((tool) => tool.operation === settings.pdfOperation)?.slug
        : undefined);

    const jobId = randomUUID();
    const explicitOcr = sourceFile.extension.toLowerCase() === 'pdf' &&
      (accountingSlug === 'pdf-ocr' || settings.pdfOperation === 'pdf.ocrSearchable' || settings.pdfFidelityMode === 'ocr');
    const platformCreditCost = !anonymous && explicitOcr && platformCreditsEnabled(process.env)
      ? await this.quoteOcrCredits(sourceFile.storageKey, sourceFile.sizeBytes)
      : 0;
    const jobPriority = await productQueuePriority(this.sdk, orgId, 'docs');
    const storesSecret = Boolean(operationSpec && 'secret' in operationSpec);
    if (storesSecret) {
      const password = String(secrets.password ?? '');
      if (!password) throw new BadRequestException('Enter the PDF password.');
      if (password.length > 40) {
        throw new BadRequestException('PDF passwords can be at most 40 characters.');
      }
      // Stored before the job exists so the worker can never run without it.
      await this.redis.set(
        conversionSecretKey(jobId),
        JSON.stringify({ password }),
        CONVERSION_SECRET_TTL_SECONDS,
      );
    }
    const retentionSeconds = Math.min(
      600,
      Math.max(60, Number(process.env.TEMP_FILE_MAX_TTL_SECONDS || 600)),
    );

    const expandedUpload = await this.sdk?.entitlements.has(orgId, 'docs.upload.expanded');
    const uploadMegabytes = await this.sdk?.entitlements.limit(orgId, 'docs.max_file_mb');

    // ─── Transactional Job Creation, Quota Reservation & Outbox Event ───
    const { job, outboxEvent } = await this.prisma.$transaction(async (tx) => {
      // Serialize quota checks per organization. Without this lock, concurrent
      // READ COMMITTED transactions can each pass the aggregate check below and
      // collectively exceed the monthly allowance.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`conversion-quota:${orgId}`}::text))`;

      let tool =
        (accountingSlug
          ? await tx.tool.findFirst({ where: { slug: accountingSlug, isPublished: true } })
          : null) ??
        (await tx.tool.findFirst({
          where: {
            isPublished: true,
            acceptedFormats: { has: inputFormat },
            outputFormats: { has: targetFormat },
          },
          orderBy: { costUnits: 'desc' },
        }));
      if (!tool) {
        tool = await tx.tool.upsert({
          where: { slug: 'document-conversion' },
          // Internal quota-accounting record for conversions that match no
          // catalogue tool; it must never appear in the public tool list.
          update: { isPublished: false },
          create: {
            isPublished: false,
            slug: 'document-conversion',
            name: 'Document Conversion',
            category: 'CONVERSION',
            engine: resolvedAdapter.engine,
            acceptedFormats: [inputFormat],
            outputFormats: [targetFormat],
            anonymousEnabled: true,
            costUnits: 1,
          },
        });
      }

      const organization = await tx.organization.findUnique({
        where: { id: orgId },
        include: {
          plan: true,
          subscriptions: {
            where: { status: SubscriptionStatus.ACTIVE, currentPeriodEnd: { gt: new Date() } },
            include: { plan: true },
            orderBy: { currentPeriodEnd: 'desc' },
            take: 1,
          },
        },
      });
      if (!organization) throw new NotFoundException('Organization not found.');
      const account = await tx.user.findFirst({
        where: { id: userId, memberships: { some: { organizationId: orgId } } },
        select: { platformRole: true },
      });
      if (!account) throw new ForbiddenException('The requested workspace is not available.');
      const isAdmin = account.platformRole === PlatformRole.ADMIN;
      const plan =
        organization.subscriptions[0]?.plan ||
        organization.plan ||
        (await tx.subscriptionPlan.findUnique({ where: { tier: SubscriptionPlanTier.FREE } }));
      if (!plan) {
        throw new ServiceUnavailableException('Subscription plans are not initialized.');
      }
      if (sourceFile.sizeBytes > tool.maxFileSizeBytes) {
        throw new ForbiddenException('This file exceeds the technical limit for this tool.');
      }
      const fileLimit = typeof uploadMegabytes === 'number' ? BigInt(uploadMegabytes * 1024 * 1024)
        : uploadMegabytes === 'unlimited' ? BigInt(tool.maxFileSizeBytes) : plan.maxFileSizeBytes;
      if (!isAdmin && sourceFile.sizeBytes > fileLimit) {
        throw new ForbiddenException('This file exceeds the active subscription plan limit.');
      }

      const now = new Date();
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      await tx.quotaReservation.updateMany({
        where: {
          organizationId: orgId,
          status: ReservationStatus.RESERVED,
          expiresAt: { lt: now },
        },
        data: { status: ReservationStatus.EXPIRED, settledAt: now },
      });
      const [usage, reserved] = await Promise.all([
        tx.usageRecord.aggregate({
          where: { organizationId: orgId, createdAt: { gte: monthStart } },
          _sum: { units: true },
        }),
        tx.quotaReservation.aggregate({
          where: { organizationId: orgId, status: ReservationStatus.RESERVED },
          _sum: { unitsReserved: true },
        }),
      ]);
      const costUnits = Math.max(1, tool.costUnits);
      const committedUnits = (usage._sum.units || 0) + (reserved._sum.unitsReserved || 0);
      if (!isAdmin && committedUnits + costUnits > plan.monthlyOpsLimit) {
        throw new ForbiddenException(
          `Monthly conversion quota reached (${plan.monthlyOpsLimit} units).`,
        );
      }

      const expanded = expandedUpload ?? legacyEntitlement(plan.entitlementsJson, 'docs.upload.expanded') === true;
      const uploadCapability = organization.slug === 'internal-anonymous-tools' ? 'anonymous' : expanded ? 'expanded' : 'standard';
      const newJob = await tx.conversionJob.create({
        data: {
          id: jobId,
          platformCreditCost,
          organizationId: orgId,
          userId,
          sourceFileId: sourceFile.id,
          ...(anonymous?.ownerHash && {
            anonymousOwnerHash: anonymous.ownerHash,
            outputStoragePrefix: `organizations/${orgId}/users/${userId}/outputs`,
          }),
          sourceFormat: inputFormat,
          targetFormat,
          engine: resolvedAdapter.engine,
          settingsJson: {
            ...settings,
            ...(jobPriority && { platformQueuePriority: jobPriority }),
            ...(inputFormat === InputFormat.URL
              ? { urlMaxBytes: uploadLimitForCapability(uploadCapability, process.env, Number(fileLimit)) }
              : {}),
          } as any,
          status: JobStatus.QUEUED,
          queuedAt: new Date(),
          expiresAt: new Date(Date.now() + retentionSeconds * 1000),
        },
      });

      const newReservation = await tx.quotaReservation.create({
        data: {
          idempotencyKey: `job-${newJob.id}`,
          userId,
          organizationId: orgId,
          toolId: tool.id,
          conversionJobId: newJob.id,
          unitsReserved: costUnits,
          status: ReservationStatus.RESERVED,
          expiresAt: new Date(Date.now() + 30 * 60 * 1000), // 30 minutes
        },
      });

      await tx.conversionEvent.create({
        data: {
          conversionJobId: newJob.id,
          eventType: 'CONVERSION_REQUESTED',
          message: `Conversion from ${inputFormat} to ${targetFormat} queued with engine ${resolvedAdapter.engine}`,
          metadataJson: {
            sourceFormat: inputFormat,
            targetFormat,
            engine: resolvedAdapter.engine,
            reservationId: newReservation.id,
          },
        },
      });

      const queueName = conversionRouter.getQueueName(resolvedAdapter.engine as any);
      const jobData: ConversionJobData = {
        conversionId: newJob.id,
        sourceFileId: sourceFile.id,
        sourceStorageKey: sourceFile.storageKey,
        sourceFormat: inputFormat,
        targetFormat,
        engine: resolvedAdapter.engine,
        options: settings,
        attemptNumber: 1,
      };
      const newOutboxEvent = await tx.outboxEvent.create({
        data: {
          aggregateType: 'ConversionJob',
          aggregateId: newJob.id,
          eventType: 'CONVERSION_REQUESTED',
          payloadJson: { queueName, jobData, platformCreditCost, jobPriority } as any,
        },
      });

      return { job: newJob, outboxEvent: newOutboxEvent };
    }).catch(async (error) => {
      // No job was created (quota, limits, ...): do not leave the password in Redis.
      if (storesSecret) await this.redis.del(conversionSecretKey(jobId)).catch(() => undefined);
      throw error;
    });

    // Best-effort immediate publish. Failure remains durable and the dispatcher
    // retries it; the accepted job must not be falsely marked as failed.
    await this.outbox.publish(outboxEvent.id);

    return { id: job.id, status: job.status, engine: job.engine, qualityLevel: conversionQualityLevel(job) };
  }

  private async quoteOcrCredits(storageKey: string, size: bigint) {
    const byteLimit = 25 * 1024 * 1024;
    if (size > byteLimit) throw new BadRequestException('OCR accepts PDFs up to 25 MB.');
    const buffer = await this.storageClient.download('inputs', storageKey, AbortSignal.timeout(10_000));
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of buffer) {
      bytes += chunk.length;
      if (bytes > byteLimit) throw new BadRequestException('OCR accepts PDFs up to 25 MB.');
      chunks.push(chunk);
    }
    const { PDFDocument } = await import('pdf-lib');
    const document = await PDFDocument.load(Buffer.concat(chunks), { updateMetadata: false })
      .catch(() => { throw new BadRequestException('The PDF page count could not be verified.'); });
    const pages = document.getPageCount();
    const configuredPageCap = Number(process.env.MAX_OCR_PAGES);
    const maxPages = Number.isSafeInteger(configuredPageCap) && configuredPageCap > 0 ? configuredPageCap : 100;
    if (!pages || pages > maxPages) throw new BadRequestException(`OCR supports up to ${maxPages} pages.`);
    return creditCost('docs.ocr', pages);
  }

  async getQuotaStatus(userId: string, orgId: string) {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [account, organization, usage, reserved] = await Promise.all([
      this.prisma.user.findFirst({
        where: { id: userId, memberships: { some: { organizationId: orgId } } },
        select: { platformRole: true },
      }),
      this.prisma.organization.findUnique({
        where: { id: orgId },
        include: {
          plan: true,
          subscriptions: {
            where: { status: SubscriptionStatus.ACTIVE, currentPeriodEnd: { gt: now } },
            include: { plan: true },
            orderBy: { currentPeriodEnd: 'desc' },
            take: 1,
          },
        },
      }),
      this.prisma.usageRecord.aggregate({
        where: { organizationId: orgId, createdAt: { gte: monthStart } },
        _sum: { units: true },
      }),
      this.prisma.quotaReservation.aggregate({
        where: {
          organizationId: orgId,
          status: ReservationStatus.RESERVED,
          expiresAt: { gt: now },
        },
        _sum: { unitsReserved: true },
      }),
    ]);
    if (!account || !organization) {
      throw new ForbiddenException('The requested workspace is not available.');
    }
    const fallback = await this.prisma.subscriptionPlan.findUnique({
      where: { tier: SubscriptionPlanTier.FREE },
    });
    const plan = organization.subscriptions[0]?.plan || organization.plan || fallback;
    if (!plan) throw new ServiceUnavailableException('Subscription plans are not initialized.');
    const used = usage._sum.units || 0;
    const reservedUnits = reserved._sum.unitsReserved || 0;
    const unlimited = account.platformRole === PlatformRole.ADMIN;
    return {
      accessLevel: unlimited ? 'ADMIN' : 'SUBSCRIPTION',
      tier: unlimited ? 'ADMIN' : plan.tier,
      unlimited,
      used,
      reserved: reservedUnits,
      limit: unlimited ? null : plan.monthlyOpsLimit,
      remaining: unlimited ? null : Math.max(0, plan.monthlyOpsLimit - used - reservedUnits),
    };
  }

  async getJobStatus(jobId: string, orgId: string, userId?: string) {
    const job = await this.prisma.conversionJob.findFirst({
      where: { id: jobId, organizationId: orgId, ...(userId ? { userId } : {}) },
      select: {
        id: true,
        status: true,
        progress: true,
        sourceFormat: true,
        targetFormat: true,
        settingsJson: true,
        errorCode: true,
        errorMessage: true,
        outputFileId: true,
        outputFile: { select: { originalFilename: true } },
        startedAt: true,
        completedAt: true,
      },
    });

    if (!job) throw new NotFoundException('Job not found');
    const { sourceFormat, targetFormat, settingsJson, ...status } = job;
    return {
      ...status,
      qualityLevel: conversionQualityLevel({ sourceFormat, targetFormat, settingsJson }),
      outputFilename: job.outputFile?.originalFilename || null,
      outputFile: undefined,
    };
  }

  async getDownloadUrl(jobId: string, orgId: string, userId?: string): Promise<string> {
    const job = await this.prisma.conversionJob.findFirst({
      where: { id: jobId, organizationId: orgId, ...(userId ? { userId } : {}) },
      include: { outputFile: true },
    });

    if (!job || !job.outputFile) {
      throw new NotFoundException('Job output not found or incomplete');
    }

    return this.storageClient.getSignedDownloadUrl('outputs', job.outputFile.storageKey, 600);
  }

  async cancelConversion(jobId: string, orgId: string, userId?: string) {
    const job = await this.prisma.conversionJob.findFirst({
      where: { id: jobId, organizationId: orgId, ...(userId ? { userId } : {}) },
    });
    if (!job) throw new NotFoundException('Job not found');
    if (
      job.status === JobStatus.COMPLETED ||
      job.status === JobStatus.FAILED ||
      job.status === JobStatus.EXPIRED
    ) {
      throw new BadRequestException(`A ${job.status.toLowerCase()} job cannot be cancelled.`);
    }
    if (job.status === JobStatus.CANCELLED) return { id: job.id, status: job.status };

    const queue = this.getQueueForEngine(job.engine || '');

    const cancelled = await this.prisma.$transaction(async (tx) => {
      // Compare-and-set: the worker may have finished between the read above
      // and this write, and a completed or failed job must not be overwritten.
      const claimed = await tx.conversionJob.updateMany({
        where: {
          id: job.id,
          status: { in: conversionPreviousStates('CANCELLED') },
        },
        data: {
          status: JobStatus.CANCELLED,
          completedAt: new Date(),
          errorCode: 'CANCELLED',
          errorMessage: 'The conversion was cancelled.',
        },
      });
      const updatedJob = await tx.conversionJob.findUniqueOrThrow({ where: { id: job.id } });
      if (claimed.count === 0) return updatedJob;

      await tx.quotaReservation.updateMany({
        where: { conversionJobId: job.id, status: ReservationStatus.RESERVED },
        data: { status: ReservationStatus.RELEASED, settledAt: new Date() },
      });

      await tx.conversionEvent.create({
        data: {
          conversionJobId: job.id,
          eventType: 'CONVERSION_CANCELLED',
          message: 'Job cancelled by user; quota reservation released.',
        },
      });

      return updatedJob;
    });

    if (cancelled.status === JobStatus.CANCELLED) {
      await this.redis.publish(CONVERSION_PROGRESS_CHANNEL, job.id);
      await this.redis.set(`conversion:cancel:${job.id}`, '1', 600).catch(() => undefined);
      const queuedJob = await queue.getJob(job.id).catch(() => null);
      await queuedJob?.remove().catch(() => undefined);
    }
    return { id: cancelled.id, status: cancelled.status };
  }

  async listConversions(userId: string, orgId: string, page = 1, pageSize = 20, cursor?: CursorListArgs) {
    const skip = (Math.max(1, page) - 1) * pageSize;
    const [items, total] = await Promise.all([
      this.prisma.conversionJob.findMany({
        where: { organizationId: orgId, userId },
        select: {
          id: true, sourceFormat: true, targetFormat: true, status: true, progress: true,
          settingsJson: true, createdAt: true, completedAt: true, errorMessage: true,
          sourceFile: { select: { originalFilename: true, sizeBytes: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...(cursor ?? { skip, take: pageSize }),
      }),
      cursor ? null : this.prisma.conversionJob.count({
        where: { organizationId: orgId, userId },
      }),
    ]);

    const rows = items.map((job) => ({
        id: job.id,
        filename: job.sourceFile?.originalFilename || 'document',
        sourceFormat: job.sourceFormat,
        targetFormat: job.targetFormat,
        status: job.status,
        progress: job.progress,
        qualityLevel: conversionQualityLevel(job),
        createdAt: job.createdAt,
        completedAt: job.completedAt,
        errorMessage: job.errorMessage,
        fileSize: job.sourceFile ? Number(job.sourceFile.sizeBytes) : 0,
      }));
    if (cursor) {
      const { data, nextCursor } = cursorPage(rows, cursor.take - 1);
      return { items: data, nextCursor };
    }
    return {
      items: rows,
      total,
      page,
      pageSize,
      totalPages: Math.ceil((total ?? 0) / pageSize),
    };
  }
}
