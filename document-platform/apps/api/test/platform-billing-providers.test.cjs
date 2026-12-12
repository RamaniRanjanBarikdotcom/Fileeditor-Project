require('reflect-metadata');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const test = require('node:test');
const Stripe = require('stripe');
const { StripeBillingProvider } = require('../dist/core/billing/providers/stripe');
const { RazorpayBillingProvider } = require('../dist/core/billing/providers/razorpay');
const { billingProviderKey } = require('../dist/core/billing/providers/types');

const env = {
  STRIPE_SECRET_KEY: 'sk_test_synthetic',
  STRIPE_WEBHOOK_SECRET: 'fixture-stripe',
  RAZORPAY_KEY_ID: 'rzp_test_synthetic',
  RAZORPAY_KEY_SECRET: 'fixture-razorpay-key',
  RAZORPAY_WEBHOOK_SECRET: 'fixture-razorpay-webhook',
};
const config = { get: (key, fallback) => env[key] ?? fallback };

test('region routing uses Razorpay for India and permits a configured provider', () => {
  assert.equal(billingProviderKey('IN'), 'razorpay');
  assert.equal(billingProviderKey('US'), 'stripe');
  assert.equal(billingProviderKey('IN', 'stripe'), 'stripe');
  assert.throws(() => billingProviderKey('IN', 'typo'), /billing provider/i);
});

test('Stripe sandbox adapter authenticates signed events and refuses live events and keys', async () => {
  const gateway = { constructWebhookEvent: (raw, signature) => Stripe.webhooks.constructEvent(raw, signature, env.STRIPE_WEBHOOK_SECRET) };
  const adapter = new StripeBillingProvider(gateway, config);
  const payload = (livemode) => JSON.stringify({ id: 'evt_fixture', type: 'customer.subscription.updated', created: 1796083200, livemode, data: { object: {} } });
  const sign = (body) => Stripe.webhooks.generateTestHeaderString({ payload: body, secret: env.STRIPE_WEBHOOK_SECRET });
  assert.equal(adapter.parseWebhook(Buffer.from(payload(false)), sign(payload(false))).id, 'evt_fixture');
  assert.throws(() => adapter.parseWebhook(Buffer.from(payload(false)), 'invalid'), /signature/i);
  assert.throws(() => adapter.parseWebhook(Buffer.from(payload(true)), sign(payload(true))), /sandbox/i);
  const live = new StripeBillingProvider({}, { get: () => 'sk_live_fixture_rejected' });
  await assert.rejects(live.createCheckout({}), /sandbox/i);
});

test('Razorpay sandbox adapter validates the raw payload and uses cycle-end cancellation', async () => {
  const canceled = [];
  const gateway = {
    verifyWebhookSignature: (body, signature) => createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex') === signature,
    cancelSubscriptionAtCycleEnd: async (subscriptionId) => canceled.push(subscriptionId),
    retrieveSubscription: async () => ({ short_url: 'https://rzp.io/i/fixture' }),
  };
  const adapter = new RazorpayBillingProvider(gateway, config);
  const body = Buffer.from(JSON.stringify({ event: 'subscription.activated', created_at: 1796083200, payload: {} }));
  const signature = createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex');
  assert.equal(adapter.parseWebhook(body, signature, 'rzp-event-fixture').id, 'rzp-event-fixture');
  assert.throws(() => adapter.parseWebhook(body, signature), /event ID/i);
  assert.throws(() => adapter.parseWebhook(body, 'invalid', 'rzp-event-fixture'), /signature/i);
  assert.deepEqual(await adapter.createPortalSession('sub_fixture', 'https://example.test'), { url: 'https://rzp.io/i/fixture' });
  await adapter.cancel('sub_fixture');
  assert.deepEqual(canceled, ['sub_fixture']);
});
