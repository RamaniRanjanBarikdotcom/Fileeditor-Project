import { scraperJobPrefix } from '@docconv/shared-types';

/** The parts of the Prisma client the sweep uses. */
export interface RetentionDb {
  scraperJob: {
    findMany(args: {
      where: Record<string, unknown>;
      take: number;
      orderBy: Record<string, 'asc' | 'desc'>;
      select: { id: true; orgId: true };
    }): Promise<Array<{ id: string; orgId: string }>>;
    updateMany(args: { where: Record<string, unknown>; data: { purgedAt: Date } }): Promise<{ count: number }>;
  };
}

/** The parts of the storage client the sweep uses. */
export interface RetentionStorage {
  list(bucket: 'outputs', prefix: string, maxKeys: number): Promise<Array<{ key: string }>>;
  delete(bucket: 'outputs', key: string): Promise<void>;
}

export interface RetentionOptions {
  now?: Date;
  retentionHours: number;
  /** Jobs examined per sweep. */
  batch?: number;
  /** Listing pages per job per sweep; the rest is deleted by the next sweep. */
  maxPages?: number;
}

export interface RetentionOutcome {
  /** Jobs whose stored objects are all gone and that are now marked purged. */
  purged: number;
  /** Jobs left for the next sweep because a listing or deletion failed or objects remain. */
  failed: number;
  /** Objects deleted in this sweep. */
  deleted: number;
}

/**
 * Retention (SD-032): deletes the stored objects of scraper jobs whose exports
 * have expired, and of jobs that failed more than `retentionHours` ago, then
 * marks them purged. Only objects under the job's own tenant prefix
 * (`scraper/<org>/<job>/`) are touched. A job is marked purged only when a
 * final listing shows nothing left, so a partial failure is retried by the next
 * sweep; marking is conditional on `purgedAt` still being empty, so concurrent
 * sweeps are safe. Queued and running jobs are never eligible.
 */
export async function sweepScraperRetention(db: RetentionDb, storage: RetentionStorage, options: RetentionOptions): Promise<RetentionOutcome> {
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - options.retentionHours * 3_600_000);
  const due = await db.scraperJob.findMany({
    where: {
      purgedAt: null,
      OR: [{ status: 'complete', expiresAt: { lt: now } }, { status: 'failed', createdAt: { lt: cutoff } }],
    },
    take: options.batch ?? 50, orderBy: { createdAt: 'asc' }, select: { id: true, orgId: true },
  });
  const outcome: RetentionOutcome = { purged: 0, failed: 0, deleted: 0 };
  for (const job of due) {
    const prefix = scraperJobPrefix(job.orgId, job.id);
    try {
      for (let page = 0; page < (options.maxPages ?? 10); page++) {
        const objects = (await storage.list('outputs', prefix, 1000)).filter((object) => object.key.startsWith(prefix));
        if (!objects.length) break;
        for (const object of objects) {
          await storage.delete('outputs', object.key);
          outcome.deleted++;
        }
      }
      const remaining = (await storage.list('outputs', prefix, 1)).filter((object) => object.key.startsWith(prefix));
      if (remaining.length) {
        outcome.failed++;
        continue;
      }
      await db.scraperJob.updateMany({ where: { id: job.id, orgId: job.orgId, purgedAt: null }, data: { purgedAt: now } });
      outcome.purged++;
    } catch {
      outcome.failed++;
    }
  }
  return outcome;
}
