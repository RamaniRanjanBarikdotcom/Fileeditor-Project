import { queueConfiguration } from '@docconv/shared-types';
import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PLATFORM_SDK, type PlatformSdk } from '@docconv/platform-sdk';
import type { PlatformBillingEvent, Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import { createHash } from 'node:crypto';
import { PlatformDataService } from '../platform-data/platform-data.service';
import { BillingProviders } from './providers/providers.module';
import type { BillingProviderKey } from './providers/types';
import { normalizeBillingWebhook, persistedProjection, type SubscriptionProjection } from './webhook-projection';

export const billingQueue = queueConfiguration('platform-billing-events');
export const BILLING_EVENTS_QUEUE = billingQueue.name;

@Injectable()
export class BillingEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingEventsService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly data: PlatformDataService,
    private readonly providers: BillingProviders,
    @InjectQueue(BILLING_EVENTS_QUEUE) private readonly queue: Queue<{ eventId: string }>,
    @Inject(PLATFORM_SDK) private readonly sdk: PlatformSdk,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.recover().catch(() => {
      this.logger.warn('Pending billing events could not be queued.');
    }), 15_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async accept(provider: BillingProviderKey, raw: Buffer, signature: string, sourceId?: string) {
    const verified = this.providers.get(provider).parseWebhook(raw, signature, sourceId);
    const digest = createHash('sha256').update(raw).digest('hex');
    const projection = normalizeBillingWebhook(verified);
    await this.data.db.platformBillingEvent.createMany({
      data: {
        provider, providerEventId: verified.id, eventType: verified.type, occurredAt: verified.occurredAt,
        digest, projection: JSON.parse(JSON.stringify(projection ?? {})),
      },
      skipDuplicates: true,
    });
    const stored = await this.data.db.platformBillingEvent.findFirstOrThrow({
      where: { provider, OR: [{ providerEventId: verified.id }, { digest }] },
      select: { id: true, notifiedAt: true },
    });
    if (!stored.notifiedAt) await this.enqueue(stored.id).catch(() => {
      this.logger.warn('Billing event stored for retry.');
    });
    return { id: stored.id };
  }

  private async recover() {
    const pending = await this.data.db.platformBillingEvent.findMany({
      where: { notifiedAt: null },
      orderBy: { receivedAt: 'asc' },
      select: { id: true },
      take: 100,
    });
    await Promise.all(pending.map(({ id }) => this.enqueue(id)));
  }

  private async enqueue(eventId: string) {
    await this.queue.add('process', { eventId }, { jobId: eventId });
  }

  async process(eventId: string, now = new Date(), signal?: AbortSignal) {
    signal?.throwIfAborted();
    const event = await this.data.db.platformBillingEvent.findUnique({ where: { id: eventId } });
    if (!event || event.notifiedAt) return;
    const projection = persistedProjection(event.projection);
    if (!projection) return this.markIgnored(this.data.db, eventId, now);

    const where = { provider_providerSubId: { provider: event.provider, providerSubId: projection.subscriptionId } };
    const existing = await this.data.db.platformSubscription.findUnique({ where, select: { orgId: true } });
    const orgId = existing?.orgId ?? projection.orgId;
    if (!orgId || existing && projection.orgId && existing.orgId !== projection.orgId) {
      return this.markIgnored(this.data.db, eventId, now);
    }

    const audit = await this.data.withOrganization(orgId, async (tx) => {
      const currentEvent = await tx.platformBillingEvent.findUniqueOrThrow({ where: { id: eventId } });
      if (currentEvent.processedAt) {
        return tx.platformBillingAudit.findUnique({ where: { eventId } });
      }
      const current = await tx.platformSubscription.findUnique({ where });
      if (current && (current.orgId !== orgId || this.isStale(current.providerUpdatedAt, current.providerEventId, event) ||
        current.status === 'canceled' && projection.kind === 'invoice')) {
        await this.markIgnored(tx, eventId, now);
        return null;
      }

      const planId = await this.resolvePlan(tx, event.provider, projection, current?.planId);
      const periodStart = projection.periodStart ? new Date(projection.periodStart) : current?.currentPeriodStart;
      const periodEnd = projection.periodEnd ? new Date(projection.periodEnd) : current?.currentPeriodEnd;
      if (!planId || !periodStart || !periodEnd || periodStart >= periodEnd) {
        await this.markIgnored(tx, eventId, now);
        return null;
      }

      const graceDays = Number(process.env.BILLING_GRACE_DAYS);
      const grace = Number.isInteger(graceDays) && graceDays >= 1 && graceDays <= 30 ? graceDays : 3;
      const graceUntil = projection.status === 'past_due'
        ? current?.graceUntil ?? new Date(event.occurredAt.getTime() + grace * 86_400_000)
        : null;
      const fields = {
        planId, status: projection.status, graceUntil,
        currentPeriodStart: periodStart, currentPeriodEnd: periodEnd,
        cancelAt: projection.cancelAt === undefined ? current?.cancelAt ?? null : projection.cancelAt ? new Date(projection.cancelAt) : null,
        providerUpdatedAt: event.occurredAt, providerEventId: event.providerEventId,
      };
      const subscription = await tx.platformSubscription.upsert({
        where,
        create: { ...fields, provider: event.provider, providerSubId: projection.subscriptionId, orgId },
        update: fields,
      });
      await this.data.recomputeIn(tx, orgId, now);
      await tx.platformBillingEvent.update({ where: { id: eventId }, data: { processedAt: now } });
      return tx.platformBillingAudit.create({
        data: { eventId, orgId, subscriptionId: subscription.id, planId, status: subscription.status },
      });
    });

    if (audit) {
      signal?.throwIfAborted();
      await this.data.invalidate(orgId);
      await this.sdk.notify.send(orgId, 'Subscription updated', { status: audit.status }, { idempotencyKey: `billing-event:${eventId}` });
      await this.data.db.platformBillingEvent.update({ where: { id: eventId }, data: { notifiedAt: now } });
    }
  }

  private isStale(lastTime: Date | null, lastId: string | null, event: PlatformBillingEvent) {
    if (!lastTime) return false;
    if (lastTime > event.occurredAt) return true;
    return lastTime.getTime() === event.occurredAt.getTime() && Boolean(lastId && lastId >= event.providerEventId);
  }

  private async resolvePlan(tx: Prisma.TransactionClient, provider: string, projection: SubscriptionProjection, current?: string) {
    if (projection.priceRef) {
      const result = await tx.platformPlan.findUnique({
        where: provider === 'stripe' ? { priceRefStripe: projection.priceRef } : { priceRefRazorpay: projection.priceRef },
        select: { id: true },
      });
      return result?.id;
    }
    if (current) return current;
    if (!projection.planId) return undefined;
    const result = await tx.platformPlan.findUnique({ where: { id: projection.planId }, select: { id: true } });
    return result?.id;
  }

  private markIgnored(tx: Prisma.TransactionClient, eventId: string, now: Date) {
    return tx.platformBillingEvent.updateMany({
      where: { id: eventId, processedAt: null },
      data: { processedAt: now, notifiedAt: now },
    });
  }
}
