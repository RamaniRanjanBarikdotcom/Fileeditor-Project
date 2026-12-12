import { queueConfiguration } from '@docconv/shared-types';
import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { OutboxStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import { ConversionJobData, QUEUE_NAMES } from '@docconv/shared-types';
import { chargePlatformCredits, InsufficientCreditsError, PLATFORM_SDK, type PlatformSdk } from '@docconv/platform-sdk';
import { PrismaService } from '../../../common/prisma.service';

type ConversionOutboxPayload = {
  queueName: string;
  jobData: ConversionJobData;
  platformCreditCost?: number;
  jobPriority?: number;
};

@Injectable()
export class ConversionOutboxService implements OnModuleInit, OnModuleDestroy {
  private interval?: NodeJS.Timeout;
  private publishing = false;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(queueConfiguration(QUEUE_NAMES.HTML).name) private readonly htmlQueue: Queue,
    @InjectQueue(queueConfiguration(QUEUE_NAMES.OFFICE).name) private readonly officeQueue: Queue,
    @InjectQueue(queueConfiguration(QUEUE_NAMES.MARKDOWN).name) private readonly markdownQueue: Queue,
    @InjectQueue(queueConfiguration(QUEUE_NAMES.DATA).name) private readonly dataQueue: Queue,
    @InjectQueue(queueConfiguration(QUEUE_NAMES.DOCUMENT).name) private readonly documentQueue: Queue,
    @InjectQueue(queueConfiguration(QUEUE_NAMES.IMAGE).name) private readonly imageQueue: Queue,
    @InjectQueue(queueConfiguration(QUEUE_NAMES.PDF).name) private readonly pdfQueue: Queue,
    @Optional() @Inject(PLATFORM_SDK) private readonly sdk?: PlatformSdk,
  ) {}

  onModuleInit() {
    if (process.env.REDIS_ENABLED === 'false') return;
    void this.publishPending();
    this.interval = setInterval(() => void this.publishPending(), 2_000);
    this.interval.unref();
  }

  onModuleDestroy() {
    if (this.interval) clearInterval(this.interval);
  }

  async publishPending(): Promise<void> {
    if (this.publishing) return;
    this.publishing = true;
    try {
      const staleBefore = new Date(Date.now() - 60_000);
      await this.prisma.outboxEvent.updateMany({
        where: { status: OutboxStatus.PROCESSING, updatedAt: { lt: staleBefore } },
        data: {
          status: OutboxStatus.FAILED,
          nextAttemptAt: new Date(),
          lastError: 'Recovered an interrupted outbox publish.',
        },
      });

      const events = await this.prisma.outboxEvent.findMany({
        where: {
          aggregateType: 'ConversionJob',
          status: { in: [OutboxStatus.PENDING, OutboxStatus.FAILED] },
          nextAttemptAt: { lte: new Date() },
        },
        orderBy: { createdAt: 'asc' },
        take: 25,
        select: { id: true },
      });
      for (const event of events) await this.publish(event.id);
    } finally {
      this.publishing = false;
    }
  }

  async publish(id: string): Promise<boolean> {
    const claimed = await this.prisma.outboxEvent.updateMany({
      where: {
        id,
        status: { in: [OutboxStatus.PENDING, OutboxStatus.FAILED] },
        nextAttemptAt: { lte: new Date() },
      },
      data: { status: OutboxStatus.PROCESSING, attemptCount: { increment: 1 } },
    });
    if (claimed.count !== 1) return false;

    const event = await this.prisma.outboxEvent.findUnique({ where: { id } });
    if (!event) return false;
    const payload = event.payloadJson as unknown as ConversionOutboxPayload;

    try {
      if (payload.platformCreditCost && !await this.authorizeCredits(event.aggregateId, id)) return false;
      const queue = this.queueForName(payload.queueName);
      await queue.add('convert', payload.jobData, {
        jobId: event.eventType.startsWith('CONVERSION_SUPPORT_RETRY_') ? event.id : event.aggregateId,
        ...(payload.jobPriority && { priority: payload.jobPriority }),
        attempts: 3,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: { age: 86_400, count: 10_000 },
        removeOnFail: { age: 604_800, count: 10_000 },
      });
      await this.prisma.outboxEvent.update({
        where: { id },
        data: {
          status: OutboxStatus.PUBLISHED,
          publishedAt: new Date(),
          lastError: null,
        },
      });
      return true;
    } catch (error) {
      const delaySeconds = Math.min(60, 2 ** Math.min(event.attemptCount, 5));
      await this.prisma.outboxEvent.update({
        where: { id },
        data: {
          status: OutboxStatus.FAILED,
          nextAttemptAt: new Date(Date.now() + delaySeconds * 1_000),
          lastError: (error instanceof Error ? error.message : String(error)).slice(0, 1_000),
        },
      });
      return false;
    }
  }

  private async authorizeCredits(jobId: string, eventId: string): Promise<boolean> {
    const job = await this.prisma.conversionJob.findUnique({
      where: { id: jobId },
      select: { status: true, organizationId: true, platformCreditCost: true, platformCreditChargedAt: true },
    });
    if (!job || job.status !== 'QUEUED') {
      await this.prisma.outboxEvent.update({ where: { id: eventId }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
      return false;
    }
    if (job.platformCreditChargedAt) return true;

    try {
      await chargePlatformCredits(this.sdk, true, job.organizationId, 'docs.ocr', jobId, job.platformCreditCost);
    } catch (error) {
      if (!(error instanceof InsufficientCreditsError)) throw error;
      const completedAt = new Date();
      await this.prisma.$transaction(async (tx) => {
        const failed = await tx.conversionJob.updateMany({
          where: { id: jobId, status: 'QUEUED' },
          data: { status: 'FAILED', errorCode: 'INSUFFICIENT_CREDITS', errorMessage: error.message, completedAt },
        });
        if (failed.count) {
          await tx.quotaReservation.updateMany({
            where: { conversionJobId: jobId, status: 'RESERVED' },
            data: { status: 'RELEASED', settledAt: completedAt },
          });
        }
        await tx.outboxEvent.update({ where: { id: eventId }, data: { status: 'PUBLISHED', publishedAt: completedAt } });
      });
      return false;
    }
    const charged = await this.prisma.conversionJob.updateMany({
      where: { id: jobId, status: 'QUEUED' },
      data: { platformCreditChargedAt: new Date() },
    });
    return charged.count === 1;
  }

  private queueForName(name: string): Queue {
    const queues: Record<string, Queue> = {
      [QUEUE_NAMES.HTML]: this.htmlQueue,
      [QUEUE_NAMES.OFFICE]: this.officeQueue,
      [QUEUE_NAMES.MARKDOWN]: this.markdownQueue,
      [QUEUE_NAMES.DATA]: this.dataQueue,
      [QUEUE_NAMES.DOCUMENT]: this.documentQueue,
      [QUEUE_NAMES.IMAGE]: this.imageQueue,
      [QUEUE_NAMES.PDF]: this.pdfQueue,
    };
    const queue = queues[name];
    if (!queue) throw new Error(`Unknown conversion queue '${name}'.`);
    return queue;
  }
}
