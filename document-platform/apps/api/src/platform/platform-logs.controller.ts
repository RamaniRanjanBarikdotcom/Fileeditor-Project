import { QUEUE_NAMES } from '@docconv/shared-types';
import { getQueueToken } from '@nestjs/bullmq';
import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { Queue } from 'bullmq';
import { Type } from 'class-transformer';
import { IsInt, IsISO8601, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Audit, RequirePermission } from '../access/decorators';
import { AuditQueryDto, AuditQueryService, auditKeyset } from '../audit/audit-query.service';
import { MEMORY_QUEUE } from '../ai-memory/memory-jobs.service';
import { BLOG_STUDIO_QUEUE } from '../blog-studio/blog-studio.constants';
import { PrismaService } from '../common/prisma.service';
import { ACCESS_EXPIRY_QUEUE } from '../tenancy/access-expiry.service';

class SystemLogQueryDto {
  @IsOptional() @IsString() @MaxLength(300) cursor?: string;
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() until?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

const orderBy = [{ createdAt: 'desc' }, { id: 'desc' }] as const;
const queueNames = [...Object.values(QUEUE_NAMES), BLOG_STUDIO_QUEUE, MEMORY_QUEUE, ACCESS_EXPIRY_QUEUE];
const ok = <T>(data: T) => ({ success: true, data });

function filters(query: SystemLogQueryDto) {
  const limit = query.limit ?? 50;
  if (query.from && query.until && new Date(query.from) > new Date(query.until)) {
    throw new BadRequestException('The log date range is invalid.');
  }
  return {
    where: { ...auditKeyset(query.cursor), createdAt: {
      gte: query.from ? new Date(query.from) : undefined,
      lte: query.until ? new Date(query.until) : undefined,
    } },
    take: limit + 1, orderBy: [...orderBy],
  };
}

function page<T extends { createdAt: Date; id: string }>(rows: T[], query: SystemLogQueryDto) {
  const limit = query.limit ?? 50;
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return ok({ items, nextCursor: rows.length > limit && last
    ? Buffer.from(JSON.stringify([last.createdAt, last.id])).toString('base64url') : null });
}

@Controller('platform')
export class PlatformLogsController {
  constructor(
    private readonly audits: AuditQueryService,
    private readonly prisma: PrismaService,
    private readonly modules: ModuleRef,
  ) {}

  @Get('audit-logs')
  @Audit({ action: 'platform.audit.viewed' })
  @RequirePermission('platform.audit.read')
  async audit(@Query() query: AuditQueryDto) {
    return ok(await this.audits.list(query, {}));
  }

  @Get('audit-logs/export')
  @Audit({ action: 'platform.audit.exported' })
  @RequirePermission('platform.audit.export')
  export(@Query() query: AuditQueryDto) {
    return this.audits.export(query, {});
  }

  @Get('system/conversion-events')
  @Audit({ action: 'platform.system.conversions.viewed' })
  @RequirePermission('platform.system_logs.read')
  async conversions(@Query() query: SystemLogQueryDto) {
    return page(await this.prisma.conversionEvent.findMany({
      ...filters(query), select: { id: true, conversionJobId: true, eventType: true, createdAt: true,
        conversionJob: { select: { organizationId: true, userId: true, status: true } } },
    }), query);
  }

  @Get('system/webhook-events')
  @Audit({ action: 'platform.system.webhooks.viewed' })
  @RequirePermission('platform.system_logs.read')
  async webhooks(@Query() query: SystemLogQueryDto) {
    return page(await this.prisma.webhookEvent.findMany({
      ...filters(query), select: { id: true, provider: true, eventId: true, eventType: true, processedAt: true, createdAt: true },
    }), query);
  }

  @Get('system/outbox')
  @Audit({ action: 'platform.system.outbox.viewed' })
  @RequirePermission('platform.system_logs.read')
  async outbox(@Query() query: SystemLogQueryDto) {
    const options = filters(query);
    return page(await this.prisma.outboxEvent.findMany({
      ...options, where: { ...options.where, status: 'FAILED' },
      select: { id: true, aggregateType: true, aggregateId: true, eventType: true, status: true,
        attemptCount: true, nextAttemptAt: true, createdAt: true, updatedAt: true },
    }), query);
  }

  @Get('system/queues')
  @Audit({ action: 'platform.system.queues.viewed' })
  @RequirePermission('platform.system_logs.read')
  async queues() {
    if (process.env.REDIS_ENABLED === 'false') return ok({ enabled: false, queues: [] });
    const queues = await Promise.all(queueNames.map(async (name) => {
      const queue = this.modules.get<Queue>(getQueueToken(name), { strict: false });
      const [counts, jobs] = await Promise.all([queue.getJobCounts(), queue.getJobs(['failed'], 0, 19)]);
      const failed = jobs.map(({ id, name: task, attemptsMade, timestamp, finishedOn }) =>
        ({ id, task, attemptsMade, timestamp, finishedOn }));
      return { name, counts, failed };
    }));
    return ok({ enabled: true, queues });
  }

  @Get('system/blog-logs')
  @Audit({ action: 'platform.system.blog.viewed' })
  @RequirePermission('platform.system_logs.read')
  async blog(@Query() query: SystemLogQueryDto) {
    const options = filters(query);
    return page(await this.prisma.auditLog.findMany({
      ...options, where: { AND: [options.where, { OR: [
        { action: { startsWith: 'BLOG_' } }, { resourceType: { startsWith: 'Blog' } }, { appKey: 'blog' },
      ] }] },
      select: { id: true, organizationId: true, userId: true, action: true, outcome: true,
        resourceType: true, resourceId: true, createdAt: true },
    }), query);
  }
}
