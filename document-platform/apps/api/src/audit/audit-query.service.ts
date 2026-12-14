import { BadRequestException, Injectable, StreamableFile } from '@nestjs/common';
import { AuditCategory, AuditOutcome } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Readable } from 'node:stream';
import { PrismaService } from '../common/prisma.service';
import { safeAuditJson } from './redact';

export class AuditQueryDto {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() until?: string;
  @IsOptional() @IsString() @MaxLength(120) userId?: string;
  @IsOptional() @IsString() @MaxLength(120) organizationId?: string;
  @IsOptional() @IsEnum(AuditCategory) category?: AuditCategory;
  @IsOptional() @IsEnum(AuditOutcome) outcome?: AuditOutcome;
  @IsOptional() @IsString() @MaxLength(40) appKey?: string;
  @IsOptional() @IsString() @MaxLength(120) actionPrefix?: string;
  @IsOptional() @IsString() @MaxLength(120) resourceType?: string;
  @IsOptional() @IsString() @MaxLength(120) resourceId?: string;
  @IsOptional() @IsIn(['true', 'false']) impersonationOnly?: 'true' | 'false';
  @IsOptional() @IsString() @MaxLength(300) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(250) limit?: number;
}

interface AuditScope {
  organizationId?: string;
  userId?: string;
}

export function auditKeyset(cursor?: string) {
  if (!cursor) return undefined;
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== 'string' ||
        typeof value[1] !== 'string' || value[1].length > 120 || !value[1]) throw new Error();
    const createdAt = new Date(value[0]);
    if (createdAt.toISOString() !== value[0]) throw new Error();
    return { OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: value[1] } }] };
  } catch {
    throw new BadRequestException('The audit cursor is invalid.');
  }
}

function csv(value: unknown): string {
  const raw = value === null || value === undefined ? '' :
    value instanceof Date ? value.toISOString() : typeof value === 'object' ? JSON.stringify(value) : String(value);
  const protectedValue = /^\s*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${protectedValue.replaceAll('"', '""')}"`;
}

const columns = [
  'createdAt', 'id', 'category', 'action', 'outcome', 'organizationId', 'userId', 'actorType',
  'impersonatorUserId', 'permissionKey', 'appKey', 'resourceType', 'resourceId', 'requestId',
  'httpMethod', 'path', 'statusCode', 'ipAddress', 'userAgent', 'beforeJson', 'afterJson', 'metadataJson',
] as const;

@Injectable()
export class AuditQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(filters: AuditQueryDto, scope: AuditScope) {
    const limit = filters.limit ?? 50;
    if (filters.from && filters.until && new Date(filters.from) > new Date(filters.until)) {
      throw new BadRequestException('The audit date range is invalid.');
    }
    const after = auditKeyset(filters.cursor);
    const rows = await this.prisma.auditLog.findMany({
      where: {
        ...after,
        organizationId: scope.organizationId ?? filters.organizationId,
        userId: scope.userId ?? filters.userId,
        category: filters.category,
        outcome: filters.outcome,
        appKey: filters.appKey,
        action: filters.actionPrefix ? { startsWith: filters.actionPrefix } : undefined,
        resourceType: filters.resourceType,
        resourceId: filters.resourceId,
        impersonatorUserId: filters.impersonationOnly === 'true' ? { not: null } : undefined,
        createdAt: filters.from || filters.until ? {
          gte: filters.from ? new Date(filters.from) : undefined,
          lte: filters.until ? new Date(filters.until) : undefined,
        } : undefined,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const items = rows.slice(0, limit).map((row) => ({
      ...row, beforeJson: safeAuditJson(row.beforeJson), afterJson: safeAuditJson(row.afterJson),
      metadataJson: safeAuditJson(row.metadataJson),
    }));
    const last = items.at(-1);
    const nextCursor = rows.length > limit && last
      ? Buffer.from(JSON.stringify([last.createdAt, last.id])).toString('base64url')
      : null;
    return { items, nextCursor };
  }

  async export(filters: AuditQueryDto, scope: AuditScope) {
    const first = await this.list({ ...filters, limit: 250 }, scope);
    return new StreamableFile(Readable.from(this.csvRows(filters, scope, first)), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="audit-logs.csv"',
    });
  }

  private async *csvRows(filters: AuditQueryDto, scope: AuditScope, first: Awaited<ReturnType<AuditQueryService['list']>>) {
    yield columns.join(',') + '\r\n';
    let page = first;
    for (;;) {
      for (const entry of page.items) yield columns.map((field) => csv(entry[field])).join(',') + '\r\n';
      if (!page.nextCursor) return;
      page = await this.list({ ...filters, limit: 250, cursor: page.nextCursor }, scope);
    }
  }
}
