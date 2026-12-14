import { apiLogger } from '@docconv/logging';
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RequestContext } from '../access/request-context';
import { PrismaService } from '../common/prisma.service';

const DAY_MS = 86_400_000;
const BATCH = 5_000;

@Injectable()
export class AuditRetentionService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.run().catch(() => apiLogger.error('audit_retention_failed'));
    }, DAY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  run(now = new Date()) {
    const activityCutoff = this.cutoff(now, 'AUDIT_RETENTION_DAYS', 365);
    const securityCutoff = this.cutoff(now, 'AUDIT_SECURITY_RETENTION_DAYS', 730);
    return RequestContext.runAsSystem(null, async () => {
      const result = { deleted: 0, batches: 0, skipped: false };
      for (;;) {
        const batch = await this.prisma.$transaction(async (tx) => {
          const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`
            SELECT pg_try_advisory_xact_lock(hashtext('audit-log-retention')) AS acquired
          `;
          if (!lock?.acquired) return null;
          const [row] = await tx.$queryRaw<{ deleted: number }[]>`
            SELECT public.delete_retained_audit_logs(${activityCutoff} AT TIME ZONE 'UTC',
              ${securityCutoff} AT TIME ZONE 'UTC', ${BATCH}::integer) AS deleted
          `;
          if (!row) throw new Error('The audit retention function did not return a count.');
          return row.deleted;
        }, { timeout: 60_000 });
        if (batch === null) return { ...result, skipped: true };
        result.deleted += batch;
        if (batch > 0) result.batches += 1;
        if (batch < BATCH) return result;
      }
    });
  }

  private cutoff(now: Date, name: string, fallback: number) {
    const days = Number(this.config.get<string>(name, String(fallback)));
    return new Date(now.getTime() - days * DAY_MS);
  }
}
