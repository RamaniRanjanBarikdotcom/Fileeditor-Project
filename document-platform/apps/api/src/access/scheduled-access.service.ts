import { Injectable } from '@nestjs/common';
import type { PermissionKey } from '@docconv/app-registry';
import { apiLogger } from '@docconv/logging';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { TransactionalEmailService } from '../auth/transactional-email.service';
import { PrismaService } from '../common/prisma.service';
import { AccessService } from './access.service';
import { AccessError } from './errors';

export const CREATOR_LOST_ACCESS = 'CREATOR_LOST_ACCESS';

@Injectable()
export class ScheduledAccessService {
  constructor(
    private readonly access: AccessService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly email: TransactionalEmailService,
  ) {}

  async authorize(userId: string, organizationId: string, permissions: readonly PermissionKey[]) {
    try {
      const context = await this.access.forUser(userId, organizationId);
      return context.tenantStatus === 'ACTIVE' && permissions.every((key) => this.access.can(key, context))
        ? context : undefined;
    } catch (error) {
      if (error instanceof AccessError) return undefined;
      throw error;
    }
  }

  async recordDenial(tx: Prisma.TransactionClient, organizationId: string, userId: string, resourceType: string, resourceId: string) {
    await this.audit.record({
      category: 'DENIED', actorType: 'SYSTEM', outcome: 'DENIED', action: 'jobs.creator_lost_access',
      organizationId, userId, resourceType, resourceId, metadataJson: { code: CREATOR_LOST_ACCESS },
    }, tx);
  }

  async notifyAdmins(organizationId: string, jobLabel: string) {
    if (!this.email.isConfigured()) return;
    const members = await this.prisma.organizationMember.findMany({
      where: { organizationId, status: 'ACTIVE', user: { status: 'ACTIVE' } },
      select: { userId: true, user: { select: { email: true } } },
    });
    for (const member of members) {
      try {
        const allowed = await this.authorize(member.userId, organizationId, ['tenant.members.assign_roles']);
        if (allowed) {
          await this.email.sendText(
            member.user.email, 'AppToolkitLab paused scheduled work',
            `${jobLabel} was paused because its creator no longer has access. A workspace administrator can review its permissions.`,
          );
        }
      } catch {
        apiLogger.warn({ organizationId, userId: member.userId }, 'scheduled_access_admin_notification_failed');
      }
    }
  }
}
