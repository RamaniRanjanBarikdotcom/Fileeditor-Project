import { Queue } from 'bullmq';
import type IORedis from 'ioredis';
import { PrismaClient, ReservationStatus, type Prisma } from '@prisma/client';
import { ConversionRouter } from '@docconv/conversion-router';
import { CONVERSION_PROGRESS_CHANNEL, ConversionEngine, ErrorCode, QUEUE_NAMES, conversionPreviousStates, queueConfiguration, queueFairnessEnabled, queuePriority } from '@docconv/shared-types';
import type { StorageClient } from '@docconv/storage';
import { workerLogger as logger } from '@docconv/logging';
import { conversionTimeoutMs } from './child-process';
import { conversionOutputKey, transitionConversion } from './job-state';

export function startJobRecovery(
  prisma: PrismaClient, redis: IORedis, storage: StorageClient, queueKeys: readonly string[],
) {
  if (!queueKeys.length) return async () => undefined;
  const queues = new Map<string, Queue>(queueKeys.map((key) => {
    const spec = queueConfiguration(key);
    return [key, new Queue(spec.name, { connection: redis, prefix: spec.prefix })];
  }));
  const router = new ConversionRouter();
  const engines = Object.values(ConversionEngine).filter((engine) => queues.has(router.getQueueName(engine)));
  const assignment: Prisma.ConversionJobWhereInput = queueKeys.length === Object.keys(QUEUE_NAMES).length
    ? {}
    : { engine: { in: engines } };
  const staleQueueMs = Number(process.env.CONVERSION_QUEUE_RECOVERY_MS || 120_000);
  const queueDelay = Number.isSafeInteger(staleQueueMs) && staleQueueMs > 0 ? staleQueueMs : 120_000;
  let running: Promise<void> | undefined;

  const sweep = async () => {
    const now = Date.now();
    const baseTimeout = Math.max(...queueKeys.map((key) => queueConfiguration(key, process.env, conversionTimeoutMs(process.env)).timeoutMs));
    const urlTimeout = queueConfiguration(QUEUE_NAMES.HTML, process.env, conversionTimeoutMs(process.env, 'url')).timeoutMs;
    const grace = 30_000;
    const timedOut = await prisma.conversionJob.findMany({
      where: {
        ...assignment,
        status: { in: ['PROCESSING', 'OUTPUT_VALIDATION'] },
        OR: [
          { sourceFormat: 'url', startedAt: { lt: new Date(now - urlTimeout - grace) } },
          { sourceFormat: { not: 'url' }, startedAt: { lt: new Date(now - baseTimeout - grace) } },
        ],
      },
      take: 100,
    });
    for (const record of timedOut) {
      const failed = await prisma.$transaction(async (tx) => {
        const message = 'The conversion timed out before the worker could finish.';
        const changed = await transitionConversion(tx, {
          id: record.id,
          startedAt: record.startedAt,
          attemptCount: record.attemptCount,
        }, 'FAILED', { errorCode: ErrorCode.CONVERSION_TIMEOUT, errorMessage: message, completedAt: new Date() });
        if (!changed) return false;
        await tx.quotaReservation.updateMany({
          where: { conversionJobId: record.id, status: ReservationStatus.RESERVED },
          data: { status: ReservationStatus.RELEASED, settledAt: new Date() },
        });
        await tx.conversionEvent.create({
          data: { conversionJobId: record.id, eventType: 'CONVERSION_FAILED', message },
        });
        return true;
      });
      if (failed) {
        void redis.publish(CONVERSION_PROGRESS_CHANNEL, record.id).catch(() => undefined);
        await storage.delete('outputs', conversionOutputKey(record)).catch(() => undefined);
        await redis.del(`conversion:secret:${record.id}`).catch(() => undefined);
      }
    }

    const queuedBefore = new Date(now - queueDelay);
    const stale = await prisma.conversionJob.findMany({
      where: {
        ...assignment,
        status: { in: conversionPreviousStates('PROCESSING') },
        OR: [{ queuedAt: { lt: queuedBefore } }, { queuedAt: null, createdAt: { lt: queuedBefore } }],
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date(now) } }] },
          { OR: [{ platformCreditCost: 0 }, { platformCreditChargedAt: { not: null } }] },
        ],
      },
      orderBy: { queuedAt: 'asc' },
      take: 100,
      include: { sourceFile: { select: { storageKey: true } } },
    });
    for (const record of stale) {
      const queue = queues.get(router.getQueueName(record.engine as ConversionEngine));
      if (!queue || await queue.getJob(record.id)) continue;
      await queue.add('convert', {
        conversionId: record.id,
        sourceFileId: record.sourceFileId,
        sourceStorageKey: record.sourceFile.storageKey,
        sourceFormat: record.sourceFormat,
        targetFormat: record.targetFormat,
        engine: record.engine,
      }, {
        jobId: record.id,
        ...(queueFairnessEnabled() && { priority: Number((record.settingsJson as Record<string, unknown> | null)?.platformQueuePriority) || queuePriority(0) }),
        attempts: Math.max(1, 3 - record.attemptCount),
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: { age: 86_400, count: 10_000 },
        removeOnFail: { age: 604_800, count: 10_000 },
      });
      logger.info({ jobId: record.id }, 'Recovered missing conversion transport job');
    }
  };

  const run = () => {
    running ??= sweep().catch((err) => logger.warn({ err }, 'Conversion job recovery failed'))
      .finally(() => { running = undefined; });
  };
  const timer = setInterval(run, 30_000);
  timer.unref();
  run();
  return async () => {
    clearInterval(timer);
    await running;
    await Promise.all([...queues.values()].map((queue) => queue.close()));
  };
}
