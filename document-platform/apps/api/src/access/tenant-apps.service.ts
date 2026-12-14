import { Injectable } from '@nestjs/common';
import type { Prisma, SaasSubscription } from '@prisma/client';
import { APP_MANIFESTS } from '@docconv/app-registry';
import { AuditService } from '../audit/audit.service';

type Tx = Prisma.TransactionClient;

export async function lockTenant(tx: Tx, organizationId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(2231, hashtext(${organizationId}))`;
}

@Injectable()
export class TenantAppsService {
  constructor(private readonly audit: AuditService) {}

  async provisionDefaults(tx: Prisma.TransactionClient, organizationId: string): Promise<void> {
    const apps = APP_MANIFESTS.filter((app) => app.defaultEnabled && !app.isCore && app.status !== 'RETIRED');
    await tx.tenantApp.createMany({
      data: apps.map((app) => ({ organizationId, appKey: app.key, status: 'ENABLED', source: 'DEFAULT' })),
      skipDuplicates: true,
    });
  }

  async backfill(tx: Prisma.TransactionClient, manifestHash: string): Promise<string[]> {
    const added = await tx.$queryRaw<{ organizationId: string }[]>`
      INSERT INTO tenant_apps (id, organization_id, app_key, status, source, updated_at)
      SELECT gen_random_uuid()::text, tenant.id, app.key, 'ENABLED', 'DEFAULT', now()
      FROM organizations tenant
      CROSS JOIN access_apps app
      WHERE NOT app.is_core
        AND app.status <> 'RETIRED'
        AND app.manifest_hash = ${manifestHash}
        AND NOT EXISTS (
          SELECT 1 FROM tenant_apps existing WHERE existing.organization_id = tenant.id
        )
      ON CONFLICT (organization_id, app_key) DO NOTHING
      RETURNING organization_id AS "organizationId"
    `;
    return [...new Set(added.map(({ organizationId }) => organizationId))];
  }

  async syncSaasPlan(tx: Tx, subscription: SaasSubscription, now = new Date()) {
    const active = subscription.status === 'ACTIVE' && subscription.currentPeriodEnd > now;
    const ended = subscription.status === 'CANCELED' || subscription.status === 'UNPAID' ||
      ((subscription.status === 'ACTIVE' || subscription.status === 'PAST_DUE') && subscription.currentPeriodEnd <= now);
    if (!active && !ended) return false;
    const { id: saasSubscriptionId, organizationId, productId } = subscription;
    const product = await tx.product.findUniqueOrThrow({
      where: { id: productId },
      select: { slug: true, saasPlans: { where: { isFree: true }, select: { id: true }, take: 1 } },
    });
    const appKeys = APP_MANIFESTS.filter((app) => app.saasProductSlug === product.slug && app.status !== 'RETIRED')
      .map(({ key }) => key);
    let changed = false;
    for (const appKey of appKeys) {
      const where = { organizationId_appKey: { organizationId, appKey } };
      const before = await tx.tenantApp.findUnique({ where });
      if (before?.source === 'MANUAL' || (!active && before?.source !== 'PLAN')) continue;
      const next = active ? { status: 'ENABLED', source: 'PLAN', saasSubscriptionId } as const :
        product.saasPlans.length ? { status: 'ENABLED', source: 'DEFAULT', saasSubscriptionId: null } as const :
          { status: 'DISABLED', source: 'PLAN', saasSubscriptionId } as const;
      if (before?.status === next.status && before.source === next.source &&
          before.saasSubscriptionId === next.saasSubscriptionId && !before.expiresAt) continue;
      const data = { ...next, expiresAt: null, reason: null, changedByUserId: null };
      const after = await tx.tenantApp.upsert({ where, create: { organizationId, appKey, ...data }, update: data });
      await this.audit.record({
        category: 'ACCESS', action: 'tenant.app.synced_from_plan', actorType: 'SYSTEM',
        organizationId, appKey, resourceType: 'TenantApp', resourceId: after.id,
        beforeJson: before ? { status: before.status, source: before.source, saasSubscriptionId: before.saasSubscriptionId } : null,
        afterJson: next, metadataJson: { subscriptionStatus: subscription.status },
      }, tx);
      changed = true;
    }
    if (changed) await tx.organization.update({ where: { id: organizationId }, data: { accessVersion: { increment: 1 } } });
    return changed;
  }

  async expiredPlanIds(tx: Tx, now: Date, limit: number) {
    return tx.$queryRaw<{ id: string; organizationId: string }[]>`
      SELECT sub.id, sub.organization_id AS "organizationId"
      FROM saas_subscriptions sub
      WHERE sub.status IN ('ACTIVE', 'PAST_DUE') AND sub.current_period_end <= ${now}
        AND EXISTS (
          SELECT 1 FROM tenant_apps app
          WHERE app.organization_id = sub.organization_id AND app.saas_subscription_id = sub.id
            AND app.source = 'PLAN' AND app.status = 'ENABLED'
        )
      ORDER BY sub.organization_id, sub.id LIMIT ${limit}
    `;
  }

  async syncExpiredPlans(
    tx: Tx, now: Date, limit: number, candidates?: Awaited<ReturnType<TenantAppsService['expiredPlanIds']>>,
  ) {
    const plans = candidates ?? await this.expiredPlanIds(tx, now, limit);
    let changed = 0;
    for (const { id, organizationId } of plans) {
      await lockTenant(tx, organizationId);
      const plan = await tx.saasSubscription.findUnique({ where: { id } });
      if (plan && await this.syncSaasPlan(tx, plan, now)) changed += 1;
    }
    return changed;
  }
}
