require('reflect-metadata');
const assert = require('node:assert/strict');
const test = require('node:test');
const { BillingCheckoutService } = require('../dist/core/billing/billing-checkout.service');

test('public plan pricing comes from the catalog and checkout retries reuse the hosted session', async () => {
  const sessions = new Map();
  const paid = {
    id: 'paid-id', key: 'paid', name: 'Fixture', isPublic: true, interval: 'month', trialDays: 0,
    productId: 'product-id', product: { name: 'Fixture Product', status: 'active' },
    priceRefStripe: 'price_fixture', priceStripeMinorUnits: 1350,
    priceRefRazorpay: 'plan_fixture', priceRazorpayMinorUnits: 99000,
    entitlements: [],
  };
  const db = {
    platformPlan: { findUnique: async () => paid, findMany: async () => [paid] },
    platformCheckoutSession: {
      findUnique: async ({ where }) => sessions.get(where.orgId_requestId.requestId),
      upsert: async ({ create }) => (sessions.set(create.requestId, create), create),
    },
    platformSubscription: { findFirst: async () => null },
  };
  const requests = [];
  const provider = {
    key: 'razorpay',
    createCheckout: async (input) => (requests.push(input), { url: 'https://rzp.io/i/fixture', reference: 'sub_fixture' }),
  };
  const service = new BillingCheckoutService({ db, withOrganization: async (_id, callback) => callback(db) }, {
    select: () => provider,
  }, { get: (key) => key === 'PUBLIC_WEB_URL' ? 'https://example.test' : undefined });
  const [plan] = await service.plans('IN');
  assert.equal(plan.amountMinorUnits, 99000);
  assert.equal(plan.currency, 'INR');
  assert.equal(plan.priceRefRazorpay, undefined);

  await assert.rejects(service.checkout({ orgId: 'org', email: 'test@example.test', roles: ['VIEWER'] }, 'paid', 'IN', 'request'), /billing/i);
  const user = { orgId: 'org', email: 'test@example.test', roles: ['OWNER'] };
  const first = await service.checkout(user, 'paid', 'IN', 'request');
  const second = await service.checkout(user, 'paid', 'IN', 'request');
  assert.deepEqual(first, second);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].priceRef, 'plan_fixture');
  assert.equal(new URL(requests[0].successUrl).origin, 'https://example.test');
});
