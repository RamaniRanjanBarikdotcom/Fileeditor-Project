import { Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { AuditActorType, type AuditCategory, type Prisma } from '@prisma/client';
import { apiLogger } from '@docconv/logging';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { RequestContext } from '../access/request-context';
import { PrismaService } from '../common/prisma.service';
import { redactAuditJson, sanitizeAuditString } from './redact';

const BATCH_SIZE = 200;

export interface AuditEventInput extends Omit<
  Prisma.AuditLogCreateManyInput, 'id' | 'createdAt' | 'beforeJson' | 'afterJson' | 'metadataJson' | 'category'
> {
  category: AuditCategory;
  beforeJson?: unknown;
  afterJson?: unknown;
  metadataJson?: unknown;
}

@Injectable()
export class AuditService implements OnModuleInit, OnApplicationShutdown {
  private readonly pending: Prisma.AuditLogCreateManyInput[] = [];
  private timer?: NodeJS.Timeout;
  private writing?: Promise<void>;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    this.timer = setInterval(() => { void this.flush(); }, 1_000);
    this.timer.unref();
  }

  async record(event: AuditEventInput, tx: Prisma.TransactionClient = this.prisma): Promise<void> {
    await tx.auditLog.create({ data: this.prepare(event) });
  }

  enqueue(event: AuditEventInput): void {
    this.pending.push(this.prepare(event));
    if (this.pending.length >= BATCH_SIZE) void this.flush();
  }

  async onApplicationShutdown() {
    clearInterval(this.timer);
    while (this.writing || this.pending.length) await this.flush();
  }

  private prepare(event: AuditEventInput): Prisma.AuditLogCreateManyInput {
    const store = RequestContext.get();
    const context = store?.access;
    const userId = event.userId === undefined ? context?.userId : event.userId;
    const userAgent = event.userAgent === undefined ? store?.userAgent : event.userAgent;
    let actorType = event.actorType ?? store?.actorType;
    if (!actorType) {
      actorType = context?.isSuperAdmin ? AuditActorType.SUPER_ADMIN :
        context?.platformPermissions.size ? AuditActorType.PLATFORM_STAFF :
        userId ? AuditActorType.USER : AuditActorType.ANONYMOUS;
    }
    return {
      ...event,
      id: randomUUID(),
      createdAt: new Date(),
      organizationId: event.organizationId === undefined ? context?.organizationId ?? store?.organizationId : event.organizationId,
      userId,
      actorType,
      impersonatorUserId: event.impersonatorUserId === undefined ? context?.impersonation?.actorUserId : event.impersonatorUserId,
      requestId: event.requestId ?? store?.requestId,
      ipAddress: event.ipAddress ?? store?.ip,
      userAgent: userAgent ? sanitizeAuditString(userAgent).slice(0, 1024) : userAgent,
      beforeJson: redactAuditJson(event.beforeJson),
      afterJson: redactAuditJson(event.afterJson),
      metadataJson: redactAuditJson(event.metadataJson),
    };
  }

  private flush(): Promise<void> {
    if (!this.writing) {
      this.writing = this.writePending().finally(() => { this.writing = undefined; });
    }
    return this.writing;
  }

  private async writePending(): Promise<void> {
    while (this.pending.length) {
      const batch = this.pending.splice(0, BATCH_SIZE);
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          // Stable IDs make retries safe when the original insert committed.
          await this.prisma.auditLog.createMany({ data: batch, skipDuplicates: true });
          break;
        } catch {
          if (attempt === 3) {
            apiLogger.error({ auditEvents: batch }, 'Could not persist audit events after three attempts');
          } else {
            await delay(50 * 2 ** (attempt - 1));
          }
        }
      }
    }
  }
}
