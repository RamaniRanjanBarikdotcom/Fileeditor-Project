require('reflect-metadata');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { PrismaClient } = require('@prisma/client');
const { BillingEventsService } = require('../dist/core/billing/billing-events.service');
const { PlatformDataService } = require('../dist/core/platform-data/platform-data.service');

const databaseUrl = new URL(process.env.PLATFORM_DB_TEST_URL);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(databaseUrl.hostname));
assert.match(databaseUrl.pathname, /platform_plan_test/);

test('signed duplicate and out-of-order events, upgrade, downgrade, cancellation, and grace', async () => {
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl.toString() });
  const data = new PlatformDataService({ forSchema: () => prisma }, {
    get: async () => null, set: async () => undefined,
  });
  const orgId = randomUUID();
  const subscriptionId = `sub_${randomUUID()}`;
  const plans = [randomUUID(), randomUUID()];
  const queued = [];
  const notices = [];
  const service = new BillingEventsService(data, { get: () => ({
    parseWebhook(raw, signature) {
      if (signature !== 'valid-fixture') throw new Error('Invalid signature.');
      const event = JSON.parse(raw);
      return { ...event, occurredAt: new Date(event.occurredAt) };
    },
  }) }, { add: async (_type, { eventId }) => queued.push(eventId) }, {
    notify: { send: async (...args) => notices.push(args) },
  });
  const paidThrough = new Date('2035-01-31T00:00:00Z');
  const date = (day) => new Date(`2035-01-${String(day).padStart(2, '0')}T00:00:00Z`);
  const unix = (time) => time.getTime() / 1_000;
  const event = (id, day, status, priceIndex, cancelAtPeriodEnd = false) => ({
    provider: 'stripe', id: `${orgId}-${id}`, type: 'customer.subscription.updated', occurredAt: date(day),
    payload: {
      id: subscriptionId, status, current_period_start: unix(date(1)), current_period_end: unix(paidThrough),
      cancel_at_period_end: cancelAtPeriodEnd,
      metadata: { billingSource: 'platform', organizationId: orgId },
      items: { data: [{ price: { id: `price_${plans[priceIndex]}` } }] },
    },
  });
  async function accept(value, signature = 'valid-fixture') {
    return service.accept('stripe', Buffer.from(JSON.stringify(value)), signature);
  }
  async function dispatch(value, processAt = value.occurredAt) {
    const stored = await accept(value);
    await service.process(stored.id, processAt);
    return stored.id;
  }
  const lookup = () => prisma.platformSubscription.findUniqueOrThrow({
    where: { provider_providerSubId: { provider: 'stripe', providerSubId: subscriptionId } },
  });
  try {
    for (let index = 0; index < plans.length; index++) {
      await prisma.platformPlan.create({
        data: { id: plans[index], key: plans[index], name: 'Synthetic billing plan',
          priceRefStripe: `price_${plans[index]}`, interval: 'month',
          entitlements: { create: { entitlementKey: 'scraper.jobs.monthly', valueInt: index + 1 } } },
      });
    }
    await assert.rejects(accept(event('bad', 1, 'active', 0), 'invalid'), /signature/i);
    assert.equal(queued.length, 0);

    const first = event('first', 2, 'active', 0);
    const firstId = await dispatch(first);
    const duplicate = await accept(first);
    assert.equal(duplicate.id, firstId);
    await service.process(firstId, date(2));
    assert.equal(notices.length, 1);
    assert.equal((await lookup()).planId, plans[0]);
    assert.equal(await data.value(orgId, 'scraper.jobs.monthly', date(2)), 1);

    await dispatch(event('upgrade', 4, 'active', 1));
    assert.equal(await data.value(orgId, 'scraper.jobs.monthly', date(4)), 2);
    await dispatch(event('old', 3, 'active', 0), date(4));
    assert.equal((await lookup()).planId, plans[1]);
    await dispatch(event('downgrade', 5, 'active', 0, true));
    assert.equal((await lookup()).cancelAt.getTime(), paidThrough.getTime());
    assert.equal(await data.value(orgId, 'scraper.jobs.monthly', date(5)), 1);

    await dispatch({
      provider: 'stripe', id: `${orgId}-failed`, type: 'invoice.payment_failed', occurredAt: date(6),
      payload: { subscription: subscriptionId },
    });
    const pastDue = await lookup();
    assert.equal(pastDue.status, 'past_due');
    assert.equal(await data.value(orgId, 'scraper.jobs.monthly', date(7)), 1);
    assert.equal(await data.value(orgId, 'scraper.jobs.monthly', new Date(pastDue.graceUntil.getTime() + 1)), false);
    assert.equal(await prisma.platformBillingAudit.count({ where: { orgId } }), 4);
  } finally {
    await prisma.platformBillingAudit.deleteMany({ where: { orgId } });
    await prisma.platformBillingEvent.deleteMany({ where: { providerEventId: { startsWith: orgId } } });
    await prisma.platformOrgEntitlement.deleteMany({ where: { orgId } });
    await prisma.platformSubscription.deleteMany({ where: { orgId } });
    await prisma.platformPlan.deleteMany({ where: { id: { in: plans } } });
    await prisma.$disconnect();
  }
});
