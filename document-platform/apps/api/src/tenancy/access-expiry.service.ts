import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Optional, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { apiLogger } from '@docconv/logging';
import type { Prisma } from '@prisma/client';
import { RequestContext } from '../access/request-context';
import { TenantAppsService } from '../access/tenant-apps.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../common/prisma.service';
import { GrantService, lockPlatformGrants } from './grant.service';

export const ACCESS_EXPIRY_QUEUE = 'access-expiry';
export const ACCESS_EXPIRY_JOB = 'expire-access-grants';
const INTERVAL_MS = 5 * 60_000;
const BATCH = 250;

interface ExpiredApp {
  id: string;
  organizationId: string;
  appKey: string;
  expiresAt: Date;
  revision: bigint;
}

@Injectable()
export class AccessExpiryService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly grants: GrantService,
    private readonly audit: AuditService,
    private readonly tenantApps: TenantAppsService,
    @Optional() @InjectQueue(ACCESS_EXPIRY_QUEUE) private readonly queue?: Queue,
  ) {}

  async onModuleInit() {
    if (this.queue) {
      await this.queue.upsertJobScheduler(ACCESS_EXPIRY_JOB, { every: INTERVAL_MS }, {
        name: ACCESS_EXPIRY_JOB,
        data: { organizationId: null },
        opts: { removeOnComplete: 25, removeOnFail: 50 },
      });
      return;
    }
    this.timer = setInterval(() => void this.run().catch(() => apiLogger.error('access_expiry_job_failed')), INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  run(now = new Date()) {
    return RequestContext.runAsSystem(null, () => this.prisma.$transaction(async (tx) => {
      const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtext('tenant-grant-expiry')) AS acquired
      `;
      const counts = { roles: 0, overrides: 0, platform: 0, impersonations: 0, apps: 0, plans: 0 };
      if (!lock?.acquired) return { skipped: true, ...counts };
      await lockPlatformGrants(tx);

      const [roles, overrides, platform, impersonations, apps, plans] = await Promise.all([
        tx.memberRole.findMany({
          where: { expiresAt: { lte: now } },
          include: { membership: { select: { organizationId: true, userId: true } } },
          orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }], take: BATCH,
        }),
        tx.memberPermissionOverride.findMany({
          where: { expiresAt: { lte: now } },
          include: { membership: { select: { organizationId: true, userId: true } } },
          orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }], take: BATCH,
        }),
        tx.platformRoleAssignment.findMany({
          where: { expiresAt: { lte: now } }, orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }], take: BATCH,
        }),
        tx.impersonationSession.findMany({
          where: { expiresAt: { lte: now }, endedAt: null }, orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }], take: BATCH,
        }),
        this.expiredApps(tx, now),
        this.tenantApps.expiredPlanIds(tx, now, BATCH),
      ]);
      const candidateTenants = new Set([
        ...roles.map(({ membership }) => membership.organizationId),
        ...overrides.map(({ membership }) => membership.organizationId),
        ...apps.map(({ organizationId }) => organizationId),
        ...plans.map(({ organizationId }) => organizationId),
      ]);
      for (const organizationId of [...candidateTenants].sort()) await this.grants.lockTenant(tx, organizationId);
      counts.plans = await this.tenantApps.syncExpiredPlans(tx, now, BATCH, plans);

      const tenantActors = new Map<string, Set<string>>();
      const remember = (organizationId: string, userId: string) => {
        const actors = tenantActors.get(organizationId) ?? new Set<string>();
        actors.add(userId);
        tenantActors.set(organizationId, actors);
      };

      for (const role of roles) {
        const removed = await tx.memberRole.deleteMany({ where: { id: role.id, expiresAt: { lte: now } } });
        if (!removed.count) continue;
        const { organizationId, userId } = role.membership;
        remember(organizationId, userId);
        counts.roles += 1;
        await this.audit.record({
          category: 'ACCESS', action: 'access.role.expired', organizationId, userId,
          resourceType: 'MemberRole', resourceId: role.id,
          beforeJson: { roleId: role.roleId, membershipId: role.membershipId, expiresAt: role.expiresAt }, afterJson: null,
        }, tx);
      }
      for (const override of overrides) {
        const removed = await tx.memberPermissionOverride.deleteMany({ where: { id: override.id, expiresAt: { lte: now } } });
        if (!removed.count) continue;
        const { organizationId, userId } = override.membership;
        // An expired DENY enlarges access. It needs invalidation without cascade.
        if (override.effect === 'ALLOW') remember(organizationId, userId);
        else if (!tenantActors.has(organizationId)) tenantActors.set(organizationId, new Set());
        counts.overrides += 1;
        await this.audit.record({
          category: 'ACCESS', action: 'access.override.expired', organizationId, userId, permissionKey: override.permissionKey,
          resourceType: 'MemberPermissionOverride', resourceId: override.id,
          beforeJson: { effect: override.effect, membershipId: override.membershipId, expiresAt: override.expiresAt }, afterJson: null,
        }, tx);
      }

      const platformActors = new Set<string>();
      for (const assignment of platform) {
        const removed = await tx.platformRoleAssignment.deleteMany({ where: { id: assignment.id, expiresAt: { lte: now } } });
        if (!removed.count) continue;
        platformActors.add(assignment.userId);
        counts.platform += 1;
        await this.audit.record({
          category: 'ACCESS', action: 'access.platform_role.expired', organizationId: null, userId: assignment.userId,
          resourceType: 'PlatformRoleAssignment', resourceId: assignment.id,
          beforeJson: { roleId: assignment.roleId, expiresAt: assignment.expiresAt }, afterJson: null,
        }, tx);
      }
      for (const userId of platformActors) await this.grants.cascadePlatformFrom(userId, tx);
      if (platformActors.size) await tx.user.updateMany({
        where: { id: { in: [...platformActors] } }, data: { accessVersion: { increment: 1 } },
      });

      for (const session of impersonations) {
        const ended = await tx.impersonationSession.updateMany({
          where: { id: session.id, endedAt: null, expiresAt: { lte: now } }, data: { endedAt: now },
        });
        if (!ended.count) continue;
        counts.impersonations += 1;
        await this.audit.record({
          category: 'ACCESS', action: 'platform.impersonation.expired', organizationId: session.organizationId,
          userId: session.targetUserId, impersonatorUserId: session.actorUserId,
          resourceType: 'ImpersonationSession', resourceId: session.id,
          beforeJson: { endedAt: null }, afterJson: { endedAt: now },
        }, tx);
      }

      for (const app of apps) {
        const current = await tx.tenantApp.findFirst({
          where: { id: app.id, expiresAt: app.expiresAt }, select: { id: true },
        });
        if (!current) continue;
        if (!tenantActors.has(app.organizationId)) tenantActors.set(app.organizationId, new Set());
        counts.apps += 1;
        await this.audit.record({
          category: 'ACCESS', action: 'tenant.app.expired', organizationId: app.organizationId, appKey: app.appKey,
          resourceType: 'TenantApp', resourceId: app.id, beforeJson: { expiresAt: app.expiresAt },
          afterJson: { expired: true }, metadataJson: { expiryRevision: app.revision.toString() },
        }, tx);
      }
      for (const [organizationId, actors] of tenantActors) {
        for (const userId of actors) await this.grants.cascadeFrom(organizationId, userId, tx);
      }
      if (tenantActors.size) await tx.organization.updateMany({
        where: { id: { in: [...tenantActors.keys()] } }, data: { accessVersion: { increment: 1 } },
      });
      return { skipped: false, ...counts };
    }, { timeout: 60_000 }));
  }

  private expiredApps(tx: Prisma.TransactionClient, now: Date) {
    return tx.$queryRaw<ExpiredApp[]>`
      SELECT app.id, app.organization_id AS "organizationId", app.app_key AS "appKey",
             app.expires_at AS "expiresAt", (extract(epoch FROM app.expires_at) * 1000)::bigint AS revision
      FROM tenant_apps app
      WHERE app.expires_at <= ${now}
        AND NOT EXISTS (
          SELECT 1 FROM audit_logs audit
          WHERE audit.action = 'tenant.app.expired' AND audit.resource_id = app.id
            AND audit.metadata_json->>'expiryRevision' = ((extract(epoch FROM app.expires_at) * 1000)::bigint)::text
        )
      ORDER BY app.expires_at, app.id LIMIT ${BATCH}
    `;
  }
}
