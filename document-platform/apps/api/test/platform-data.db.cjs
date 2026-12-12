require('reflect-metadata');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { PrismaClient } = require('@prisma/client');
const { IdempotencyConflictError, PlanLimitError } = require('@docconv/platform-sdk');
const { PlatformDataService } = require('../dist/core/platform-data/platform-data.service');

const databaseUrl = new URL(process.env.PLATFORM_DB_TEST_URL);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(databaseUrl.hostname));
assert.match(databaseUrl.pathname, /platform_plan_test/);

test('bundle, overrides, usage idempotency, concurrent limits, period rollover, and credits', async () => {
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl.toString() });
  const orgId = randomUUID();
  const planId = randomUUID();
  const cache = new Map();
  const service = new PlatformDataService({ forSchema: () => prisma }, {
    get: async (key) => cache.get(key) ?? null,
    set: async (key, value) => cache.set(key, value),
    del: async (key) => cache.delete(key),
  });
  const month = new Date('2026-12-01T00:00:00Z');
  const nextMonth = new Date('2027-01-01T00:00:00Z');
  const extension = new Date('2027-02-01T00:00:00Z');
  const key = 'scraper.jobs.monthly';
  try {
    await prisma.platformPlan.create({
      data: {
        id: planId, key: planId, name: 'Fixture bundle', interval: 'month',
        entitlements: { create: [
          { entitlementKey: 'blog.access', valueBool: true },
          { entitlementKey: 'scraper.access', valueBool: true },
          { entitlementKey: key, valueInt: 3 },
        ] },
      },
    });
    const subscription = await prisma.platformSubscription.create({
      data: {
        orgId, planId, provider: 'stripe', providerSubId: randomUUID(),
        status: 'active', currentPeriodStart: month, currentPeriodEnd: extension,
      },
    });
    assert.equal(await service.value(orgId, 'blog.access', month), true);
    assert.equal(await service.value(orgId, 'scraper.access', month), true);
    assert.equal(await service.value(orgId, key, month), 3);
    await service.setOverride({ orgId, entitlementKey: key, value: 5, reason: 'fixture' }, month);
    assert.equal(await service.value(orgId, key, month), 5);

    await service.record(orgId, key, 1, `${orgId}:duplicate`, month);
    await service.record(orgId, key, 1, `${orgId}:duplicate`, month);
    await assert.rejects(service.record(orgId, key, 2, `${orgId}:duplicate`, month), IdempotencyConflictError);
    const concurrent = await Promise.allSettled(Array.from({ length: 10 }, (_, index) =>
      service.record(orgId, key, 1, `${orgId}:${index}`, month)));
    assert.equal(concurrent.filter((result) => result.status === 'fulfilled').length, 4);
    assert.ok(concurrent.filter((result) => result.status === 'rejected').every((result) => result.reason instanceof PlanLimitError));
    assert.equal((await service.current(orgId, key, month)).used, 5);
    assert.equal((await service.current(orgId, key, nextMonth)).used, 0);
    await prisma.platformSubscription.update({ where: { id: subscription.id }, data: { status: 'canceled' } });
    await service.recompute(orgId, nextMonth);
    assert.equal(await service.value(orgId, 'blog.access', nextMonth), false);

    await service.changeCredits(orgId, 4, 'fixture grant', `${orgId}:grant`);
    await service.changeCredits(orgId, -2, 'fixture operation', `${orgId}:consume`);
    await service.changeCredits(orgId, -2, 'fixture operation', `${orgId}:consume`);
    assert.equal(await service.balance(orgId), 2);
  } finally {
    await prisma.platformUsageEvent.deleteMany({ where: { orgId } });
    await prisma.platformUsageCounter.deleteMany({ where: { orgId } });
    await prisma.platformCreditLedger.deleteMany({ where: { orgId } });
    await prisma.platformOrgEntitlement.deleteMany({ where: { orgId } });
    await prisma.platformOrgEntitlementOverride.deleteMany({ where: { orgId } });
    await prisma.platformSubscription.deleteMany({ where: { orgId } });
    await prisma.platformPlan.deleteMany({ where: { id: planId } });
    await prisma.$disconnect();
  }
});
