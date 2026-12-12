import { docsEnabled, entitlementLimit, monthlyPeriod } from '@docconv/platform-sdk';
import { JobStatus, PlatformRole, Prisma } from '@prisma/client';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { productQueueDepth } from '../health/platform-metrics';
import { PlatformDataService } from '../platform-data/platform-data.service';

export type AdminActor = { userId: string; platformRole: PlatformRole };
export type SupportAction =
  | { action: 'disable'; reason: string }
  | { action: 'override'; reason: string; key: string; value: boolean | number | 'unlimited'; expiresAt: string }
  | { action: 'credits'; reason: string; amount: number; requestId: string }
  | { action: 'trial'; reason: string; subscriptionId: string; expiresAt: string }
  | { action: 'retry'; reason: string; jobId: string };

export function assertPlatformAdmin(actor: AdminActor | undefined) {
  if (actor?.platformRole !== PlatformRole.ADMIN || !actor.userId) throw new ForbiddenException();
  return actor.userId;
}

const subscriptionFields = {
  id: true, provider: true, status: true, currentPeriodEnd: true, cancelAt: true,
  plan: { select: { key: true, name: true, interval: true } },
} satisfies Prisma.PlatformSubscriptionSelect;
const jobFields = {
  id: true, status: true, sourceFormat: true, targetFormat: true, errorCode: true, createdAt: true,
} satisfies Prisma.ConversionJobSelect;

function supportExpiry(value: string, now: Date) {
  const date = new Date(typeof value === 'string' ? value : NaN);
  if (!Number.isFinite(date.getTime()) || date <= now || date.getTime() - now.getTime() > 90 * 86_400_000) {
    throw new BadRequestException('Choose an expiration within the next 90 days.');
  }
  return date;
}

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: PlatformDataService,
    private readonly redis: RedisService,
  ) {}

  async lookup(actor: AdminActor, orgId: string, readOnly = false) {
    const userId = assertPlatformAdmin(actor);
    const organization = await this.workspace(orgId);
    await this.audit(userId, readOnly ? 'support.impersonation.read' : 'support.organization.read', orgId);
    const now = new Date();
    const period = monthlyPeriod(now);
    const [entitlements, subscriptions, counters, credits, jobs] = await Promise.all([
      this.data.withOrganization(orgId, (tx) => this.data.effective(tx, orgId, now)),
      this.data.db.platformSubscription.findMany({
        where: { orgId }, select: subscriptionFields, orderBy: { currentPeriodEnd: 'desc' }, take: 30,
      }),
      this.data.db.platformUsageCounter.findMany({ where: { orgId, periodStart: period.start }, take: 200, orderBy: { key: 'asc' } }),
      this.data.balance(orgId),
      this.prisma.conversionJob.findMany({ where: { organizationId: orgId }, select: jobFields, orderBy: { createdAt: 'desc' }, take: 25 }),
    ]);
    const usage = new Map(counters.map((counter) => [counter.key, counter.used]));
    return { organization, readOnly, subscriptions, credits, jobs, resetsAt: period.end,
      entitlements: entitlements.map(({ entitlementKey, value, source }) => ({
        key: entitlementKey, value, source, limit: entitlementLimit(value), used: usage.get(entitlementKey) ?? 0,
      })) };
  }

  async global(actor: AdminActor) {
    const userId = assertPlatformAdmin(actor);
    await this.audit(userId, 'support.global.read');
    const [queues, failures, totals] = await Promise.all([
      this.redis.isEnabled() ? productQueueDepth(this.redis.getClient()) : [],
      this.prisma.conversionJob.findMany({ where: { status: 'FAILED' }, orderBy: { completedAt: 'desc' },
        take: 20, select: { ...jobFields, organizationId: true } }),
      this.data.db.$queryRaw<Array<{ provider: string; interval: string; subscriptions: bigint; amount: bigint }>>`
        SELECT s.provider, p.interval, COUNT(*) AS subscriptions,
          SUM(CASE WHEN s.provider = 'stripe' THEN p.price_stripe_minor_units
          ELSE p.price_razorpay_minor_units END) AS amount
        FROM platform.subscriptions s JOIN platform.plans p ON p.id = s.plan_id
        WHERE s.status = 'active' AND s.current_period_end > NOW()
          AND s.provider IN ('stripe', 'razorpay')
        GROUP BY s.provider, p.interval ORDER BY s.provider, p.interval
      `,
    ]);
    return { queues, failures, revenue: totals.map(({ provider, interval, subscriptions, amount }) => ({
      provider, currency: provider === 'stripe' ? 'USD' : 'INR', interval,
      subscriptions: Number(subscriptions), amountMinorUnits: Number(amount),
    })) };
  }

  async act(actor: AdminActor, orgId: string, input: SupportAction, readOnly = false) {
    const userId = assertPlatformAdmin(actor);
    if (readOnly) throw new ForbiddenException('Support preview is read-only.');
    const organization = await this.workspace(orgId);
    if (organization.disabledAt) throw new ConflictException('This workspace is disabled.');
    if (!input || !['disable', 'override', 'credits', 'trial', 'retry'].includes(input.action)) {
      throw new BadRequestException('Unknown support action.');
    }
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (!reason || reason.length > 500) throw new BadRequestException('Enter a support reason of up to 500 characters.');
    const now = new Date();
    await this.audit(userId, `support.${input.action}.requested`, orgId, { reason });
    switch (input.action) {
      case 'disable':
        await this.prisma.organization.update({ where: { id: orgId }, data: { disabledAt: now } });
        break;
      case 'override':
        if (typeof input.key !== 'string' || !/^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)+$/.test(input.key) || input.key.length > 100 ||
          !(input.value === 'unlimited' || typeof input.value === 'boolean' ||
            Number.isInteger(input.value) && Number(input.value) >= 0 && Number(input.value) <= 2147483647)) {
          throw new BadRequestException('Enter a valid entitlement key and value.');
        }
        await this.data.setOverride({ orgId, entitlementKey: input.key, value: input.value, reason, expiresAt: supportExpiry(input.expiresAt, now) });
        break;
      case 'credits':
        if (!Number.isInteger(input.amount) || input.amount <= 0 || input.amount > 2147483647 ||
          typeof input.requestId !== 'string' || !/^[a-z0-9-]{1,100}$/i.test(input.requestId)) throw new BadRequestException('Enter a positive credit amount and request ID.');
        await this.data.changeCredits(orgId, input.amount, reason, `support:${orgId}:${input.requestId}`);
        break;
      case 'trial':
        if (typeof input.subscriptionId !== 'string' || !input.subscriptionId) throw new BadRequestException('A trial ID is required.');
        await this.extendTrial(orgId, input.subscriptionId, supportExpiry(input.expiresAt, now), now);
        break;
      case 'retry':
        if (typeof input.jobId !== 'string' || !input.jobId) throw new BadRequestException('A job ID is required.');
        await this.retryConversion(orgId, input.jobId, now);
        break;
      default:
        throw new BadRequestException('Unknown support action.');
    }
    await this.audit(userId, `support.${input.action}.applied`, orgId);
    return { applied: true };
  }

  private async workspace(orgId: string) {
    const organization = await this.prisma.organization.findUnique({
      where: { id: orgId }, select: { id: true, name: true, slug: true, disabledAt: true, plan: { select: { name: true } } },
    });
    if (!organization) throw new NotFoundException('Workspace not found.');
    return organization;
  }

  private async audit(userId: string, action: string, organizationId?: string, metadataJson?: Prisma.InputJsonObject) {
    await this.prisma.auditLog.create({ data: { userId, action, organizationId, metadataJson } });
  }

  private async extendTrial(orgId: string, id: string, end: Date, now: Date) {
    await this.data.withOrganization(orgId, async (tx) => {
      const trial = await tx.platformSubscription.findFirst({
        where: { id, orgId, provider: { not: 'support' }, status: 'trialing', currentPeriodEnd: { gt: now } },
      });
      if (!trial) throw new NotFoundException('An active trial was not found.');
      const provider = 'support';
      const providerSubId = trial.id;
      const where = { provider_providerSubId: { provider, providerSubId } };
      const previous = await tx.platformSubscription.findUnique({ where, select: { currentPeriodEnd: true } });
      if (end <= (previous?.currentPeriodEnd ?? trial.currentPeriodEnd)) throw new BadRequestException('Choose a later trial expiration.');
      await tx.platformSubscription.upsert({
        where, create: { provider, providerSubId, orgId, planId: trial.planId, status: 'trialing',
          currentPeriodStart: now, currentPeriodEnd: end }, update: { currentPeriodEnd: end },
      });
      await this.data.recomputeIn(tx, orgId, now);
    });
    await this.data.invalidate(orgId);
  }

  private async retryConversion(orgId: string, jobId: string, now: Date) {
    if (!this.redis.isEnabled() || !docsEnabled(process.env)) throw new ConflictException('Document workers are unavailable.');
    await this.prisma.$transaction(async (tx) => {
      const job = await tx.conversionJob.findUnique({
        where: { id: jobId, organizationId: orgId, status: JobStatus.FAILED },
        select: { attemptCount: true, errorCode: true, expiresAt: true, settingsJson: true, platformCreditCost: true, platformCreditChargedAt: true,
          sourceFile: { select: { expiresAt: true, organizationId: true, deletedAt: true } } },
      });
      const operation = (job?.settingsJson as Record<string, unknown> | null)?.pdfOperation;
      if (!job || job.expiresAt && job.expiresAt <= now || job.sourceFile.expiresAt && job.sourceFile.expiresAt <= now ||
        job.sourceFile.deletedAt || job.sourceFile.organizationId !== orgId || job.platformCreditCost && !job.platformCreditChargedAt ||
        operation === 'pdf.protect' || operation === 'pdf.unlock') {
        throw new ConflictException('This failed conversion is unavailable. Ask the workspace to submit it again.');
      }
      const previous = await tx.outboxEvent.findUnique({
        where: { aggregateType_aggregateId_eventType: { aggregateType: 'ConversionJob', aggregateId: jobId, eventType: 'CONVERSION_REQUESTED' } },
        select: { payloadJson: true },
      });
      if (!previous?.payloadJson || job.errorCode === 'VALIDATION_ERROR') throw new ConflictException('This conversion requires a new submission.');
      const updated = await tx.conversionJob.updateMany({
        where: { id: jobId, organizationId: orgId, status: JobStatus.FAILED, attemptCount: job.attemptCount },
        data: { status: 'QUEUED', progress: 0, startedAt: null, completedAt: null, queuedAt: now, errorCode: null, errorMessage: null },
      });
      if (!updated.count) throw new ConflictException('This job was already updated.');
      await tx.quotaReservation.updateMany({
        where: { conversionJobId: jobId, organizationId: orgId, status: 'RELEASED' },
        data: { status: 'RESERVED', settledAt: null, expiresAt: job.expiresAt ?? new Date(now.getTime() + 600_000) },
      });
      await tx.outboxEvent.create({ data: {
        organizationId: orgId, aggregateType: 'ConversionJob', aggregateId: jobId,
        eventType: `CONVERSION_SUPPORT_RETRY_${job.attemptCount}`,
        payloadJson: previous.payloadJson as Prisma.InputJsonValue,
      } });
    });
  }
}
