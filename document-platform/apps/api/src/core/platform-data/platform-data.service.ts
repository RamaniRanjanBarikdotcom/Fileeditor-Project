import {
  entitlementLimit, IdempotencyConflictError, InsufficientCreditsError, monthlyPeriod,
  PlanLimitError, positiveAmount, type EntitlementValue,
} from '@docconv/platform-sdk';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { ProductDatabases } from '../../common/product-databases.service';
import { RedisService } from '../../common/redis.service';

type Effective = { entitlementKey: string; value: EntitlementValue; source: string; validUntil: Date | null };
type Override = { orgId: string; entitlementKey: string; value: EntitlementValue; reason: string; expiresAt?: Date };

const CACHE_SECONDS = 30;
const MAX_INTEGER = 2_147_483_647;

function valueFromJson(value: Prisma.JsonValue): EntitlementValue {
  if (typeof value === 'boolean' || value === 'unlimited') return value;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_INTEGER) return value;
  throw new Error('Invalid persisted entitlement value.');
}

function entitlementVersion(orgId: string) {
  return `platform:entitlements:version:${orgId}`;
}

@Injectable()
export class PlatformDataService {
  constructor(
    private readonly databases: ProductDatabases,
    private readonly redis: RedisService,
  ) {}

  get db() {
    return this.databases.forSchema('platform');
  }

  async invalidate(orgId: string) {
    // Each generation has a separate cache key. A reader racing with a write
    // cannot publish an older projection into the new generation.
    await this.redis.set(entitlementVersion(orgId), randomUUID(), 86_400);
  }

  async value(orgId: string, key: string, now = new Date()): Promise<EntitlementValue> {
    const version = await this.redis.get(entitlementVersion(orgId)) ?? 'initial';
    const keyForVersion = `platform:entitlements:${orgId}:${version}`;
    const cached = await this.redis.get(keyForVersion);
    if (cached) {
      const parsed = JSON.parse(cached) as { expiresAt: number; values: [string, EntitlementValue][] };
      if (parsed.expiresAt > now.getTime()) return new Map(parsed.values).get(key) ?? false;
    }

    const rows = await this.db.platformOrgEntitlement.findMany({ where: { orgId } });
    const effective = rows.length && rows.every((row) => !row.validUntil || row.validUntil > now)
      ? rows.map((row) => ({ ...row, value: valueFromJson(row.value) }))
      : await this.withOrganization(orgId, (tx) => this.effective(tx, orgId, now));
    const values = effective.map(({ entitlementKey, value }) => [entitlementKey, value] as const);
    const expiresAt = Math.min(now.getTime() + CACHE_SECONDS * 1000,
      ...effective.flatMap(({ validUntil }) => validUntil ? [validUntil.getTime()] : []));
    const ttl = Math.floor((expiresAt - now.getTime()) / 1000);
    if (ttl > 0) await this.redis.set(keyForVersion, JSON.stringify({ expiresAt, values }), ttl);
    return new Map(values).get(key) ?? false;
  }

  async withOrganization<T>(orgId: string, run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    if (!orgId?.trim()) throw new TypeError('An organization ID is required.');
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`platform:${orgId}`}, 0))`;
      return run(tx);
    });
  }

  async recompute(orgId: string, now = new Date()) {
    const values = await this.withOrganization(orgId, (tx) => this.recomputeIn(tx, orgId, now));
    await this.invalidate(orgId);
    return values;
  }

  async setOverride(change: Override, now = new Date()) {
    valueFromJson(change.value);
    const { orgId, entitlementKey, value, reason, expiresAt } = change;
    await this.withOrganization(orgId, async (tx) => {
      await tx.platformOrgEntitlementOverride.upsert({
        where: { orgId_entitlementKey: { orgId, entitlementKey } },
        create: { orgId, entitlementKey, value, reason, expiresAt },
        update: { value, reason, expiresAt: expiresAt ?? null },
      });
      await this.recomputeIn(tx, orgId, now);
    });
    await this.invalidate(orgId);
  }

  async recomputeIn(tx: Prisma.TransactionClient, orgId: string, now: Date): Promise<Effective[]> {
    const [free, subscriptions, overrides] = await Promise.all([
      tx.platformPlan.findUnique({ where: { key: 'free' }, include: { entitlements: true } }),
      tx.platformSubscription.findMany({
        where: {
          orgId,
          OR: [
            { status: { in: ['active', 'trialing'] }, currentPeriodEnd: { gt: now } },
            { status: 'past_due', graceUntil: { gt: now } },
          ],
        },
        include: { plan: { include: { entitlements: true } } },
        orderBy: { id: 'asc' },
      }),
      tx.platformOrgEntitlementOverride.findMany({
        where: { orgId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      }),
    ]);
    const deadlines = [
      ...subscriptions.map(({ currentPeriodStart, currentPeriodEnd, graceUntil, status }) =>
        (currentPeriodStart > now ? currentPeriodStart : status === 'past_due' && graceUntil ? graceUntil : currentPeriodEnd).getTime()),
      ...overrides.flatMap(({ expiresAt }) => expiresAt ? [expiresAt.getTime()] : []),
    ];
    const validUntil = deadlines.length ? new Date(Math.min(...deadlines)) : null;
    const merged = new Map<string, Effective>();

    function add(entitlementKey: string, value: EntitlementValue, source: string) {
      const previous = merged.get(entitlementKey);
      const currentLimit = entitlementLimit(value);
      const previousLimit = entitlementLimit(previous?.value);
      if (!previous || (previousLimit !== 'unlimited' && (currentLimit === 'unlimited' || currentLimit > previousLimit))) {
        merged.set(entitlementKey, { entitlementKey, value, source, validUntil });
      }
    }

    const activePlans = subscriptions.filter(({ currentPeriodStart }) => currentPeriodStart <= now).map(({ plan }) => plan);
    for (const plan of [...(free ? [free] : []), ...activePlans]) {
      for (const grant of plan.entitlements) {
        const { entitlementKey, valueInt, valueBool } = grant;
        add(entitlementKey, valueInt === -1 ? 'unlimited' : (valueInt ?? valueBool ?? false), plan.key);
      }
    }
    for (const { entitlementKey, value } of overrides) add(entitlementKey, valueFromJson(value), 'override');
    const rows = [...merged.values()];
    await tx.platformOrgEntitlement.deleteMany({ where: { orgId } });
    if (rows.length) await tx.platformOrgEntitlement.createMany({ data: rows.map((row) => ({ ...row, orgId })) });
    return rows;
  }

  async effective(tx: Prisma.TransactionClient, orgId: string, now: Date): Promise<Effective[]> {
    const rows = await tx.platformOrgEntitlement.findMany({ where: { orgId } });
    if (!rows.length || rows.some((row) => row.validUntil && row.validUntil <= now)) {
      return this.recomputeIn(tx, orgId, now);
    }
    return rows.map((row) => ({ ...row, value: valueFromJson(row.value) }));
  }

  async current(orgId: string, key: string, now = new Date()) {
    const period = monthlyPeriod(now);
    const [value, counter] = await Promise.all([
      this.value(orgId, key, now),
      this.db.platformUsageCounter.findUnique({ where: { orgId_key_periodStart: { orgId, key, periodStart: period.start } } }),
    ]);
    return { used: counter?.used ?? 0, limit: entitlementLimit(value), resetsAt: period.end };
  }

  async record(orgId: string, key: string, amount: number, idempotencyKey: string, now = new Date()) {
    await this.withOrganization(orgId, (tx) => this.recordIn(tx, orgId, key, amount, idempotencyKey, now));
  }

  private async recordIn(tx: Prisma.TransactionClient, orgId: string, key: string, amount: number, idempotencyKey: string, now: Date) {
    positiveAmount(amount);
    if (amount > MAX_INTEGER || !idempotencyKey.trim()) throw new RangeError('Invalid usage increment.');
    const inserted = await tx.$executeRaw`
      INSERT INTO platform.usage_events (id, org_id, key, amount, idempotency_key, created_at)
      VALUES (${randomUUID()}, ${orgId}, ${key}, ${amount}::int, ${idempotencyKey}, ${now})
      ON CONFLICT (idempotency_key) DO NOTHING
    `;
    if (!inserted) {
      const previous = await tx.platformUsageEvent.findUniqueOrThrow({ where: { idempotencyKey } });
      if (previous.orgId !== orgId || previous.key !== key || previous.amount !== amount) {
        throw new IdempotencyConflictError();
      }
      return;
    }
    const effective = await this.effective(tx, orgId, now);
    const limit = entitlementLimit(effective.find((row) => row.entitlementKey === key)?.value);
    if (limit !== 'unlimited' && amount > limit) throw new PlanLimitError(key, limit);
    const ceiling = limit === 'unlimited' ? MAX_INTEGER : limit;
    const start = monthlyPeriod(now).start;
    const count = await tx.$executeRaw`
      INSERT INTO platform.usage_counters (org_id, key, period_start, used)
      VALUES (${orgId}, ${key}, ${start}, ${amount}::int)
      ON CONFLICT (org_id, key, period_start) DO UPDATE SET used = usage_counters.used + EXCLUDED.used
      WHERE usage_counters.used::bigint + EXCLUDED.used <= ${ceiling}
    `;
    if (!count) throw new PlanLimitError(key, limit);
  }

  async balance(orgId: string) {
    const result = await this.db.platformCreditLedger.aggregate({ where: { orgId }, _sum: { delta: true } });
    return result._sum.delta ?? 0;
  }

  async changeCredits(orgId: string, delta: number, reason: string, idempotencyKey: string) {
    await this.withOrganization(orgId, (tx) => this.changeCreditsIn(tx, orgId, delta, reason, idempotencyKey));
  }

  async reserveMeteredCredits(orgId: string, input: {
    key: string; units: number; credits: number; reason: string; requestId: string;
  }, now = new Date()) {
    positiveAmount(input.credits);
    await this.withOrganization(orgId, async (tx) => {
      await this.recordIn(tx, orgId, input.key, input.units, `metered-usage:${input.requestId}`, now);
      await this.changeCreditsIn(tx, orgId, -input.credits, input.reason, `metered-credits:${input.requestId}`);
    });
  }

  private async changeCreditsIn(tx: Prisma.TransactionClient, orgId: string, delta: number, reason: string, idempotencyKey: string) {
    positiveAmount(Math.abs(delta));
    if (Math.abs(delta) > MAX_INTEGER || !idempotencyKey.trim()) throw new RangeError('Invalid credit change.');
    const previous = await tx.platformCreditLedger.findUnique({ where: { idempotencyKey } });
    if (previous) {
      if (previous.orgId !== orgId || previous.delta !== delta || previous.reason !== reason) throw new IdempotencyConflictError();
      return;
    }
    const total = await tx.platformCreditLedger.aggregate({ where: { orgId }, _sum: { delta: true } });
    const balance = total._sum.delta ?? 0;
    if (balance + delta < 0) throw new InsufficientCreditsError(balance, -delta);
    if (balance + delta > MAX_INTEGER) throw new RangeError('The credit balance is too large.');
    const inserted = await tx.platformCreditLedger.createMany({
      data: { orgId, delta, reason, idempotencyKey, balanceAfter: balance + delta },
      skipDuplicates: true,
    });
    if (!inserted.count) throw new IdempotencyConflictError();
  }
}
