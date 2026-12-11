const assert = require('node:assert/strict');
const test = require('node:test');
require('reflect-metadata');
const { MemoryPlatformSdk, PlanLimitError, InsufficientCreditsError, AuthenticationRequiredError,
  PlatformErrorFilter, REQUIRE_ENTITLEMENT, RequireEntitlement } = require('../dist');

test('SDK authentication resolves a trusted session and separates organizations', async () => {
  const sdk = new MemoryPlatformSdk();
  sdk.setSession('session', { userId: 'user', orgId: 'north', roles: ['OWNER'] });
  assert.deepEqual(await sdk.auth.requireUser({ headers: { authorization: 'Bearer session' } }),
    { userId: 'user', orgId: 'north', roles: ['OWNER'] });
  await assert.rejects(sdk.auth.requireUser({ headers: { authorization: 'Bearer invalid' } }), AuthenticationRequiredError);

  sdk.setEntitlement('north', 'blog.access', true);
  assert.equal(await sdk.entitlements.has('north', 'blog.access'), true);
  assert.equal(await sdk.entitlements.has('south', 'blog.access'), false);
  await assert.rejects(sdk.entitlements.require('south', 'blog.access'), PlanLimitError);
});

test('usage is idempotent, limited and resets at the new UTC month', async () => {
  let now = new Date('2026-06-30T23:59:59Z');
  const sdk = new MemoryPlatformSdk(() => now);
  const key = 'docs.conversions.monthly';
  sdk.setEntitlement('org', key, 3);
  await sdk.usage.record('org', key, 2, 'first');
  await sdk.usage.record('org', key, 2, 'first');
  await assert.rejects(sdk.usage.record('org', key, 2, 'second'), PlanLimitError);
  assert.deepEqual(await sdk.usage.current('org', key), {
    used: 2, limit: 3, resetsAt: new Date('2026-07-01T00:00:00Z'),
  });
  now = new Date('2026-07-01T00:01:00Z');
  await sdk.usage.record('org', key, 2, 'first');
  assert.equal((await sdk.usage.current('org', key)).used, 0);
  await sdk.usage.record('org', key, 3, 'third');
  assert.equal((await sdk.usage.current('org', key)).used, 3);
});

test('credits are debited once and insufficient balance returns a typed error', async () => {
  const sdk = new MemoryPlatformSdk();
  sdk.setCreditBalance('org', 5);
  await sdk.credits.consume('org', 4, 'image', 'image-1');
  await sdk.credits.consume('org', 4, 'image', 'image-1');
  assert.equal(await sdk.credits.balance('org'), 1);
  await assert.rejects(sdk.credits.consume('org', 2, 'image', 'image-2'), InsufficientCreditsError);
});

test('entitlement decorators and errors expose the documented Nest contract', () => {
  class Target {}
  RequireEntitlement('scraper.access')(Target);
  assert.deepEqual(Reflect.getMetadata(REQUIRE_ENTITLEMENT, Target), ['scraper.access']);
  const responses = [];
  const response = { status(code) { this.code = code; return this; }, json(data) { responses.push([this.code, data]); } };
  const host = { switchToHttp: () => ({ getResponse: () => response }) };
  new PlatformErrorFilter().catch(new PlanLimitError('scraper.access', 0), host);
  new PlatformErrorFilter().catch(new InsufficientCreditsError(0, 2), host);
  assert.deepEqual(responses, [
    [402, { code: 'PLAN_LIMIT_REACHED', key: 'scraper.access', limit: 0, upgradeUrl: '/pricing' }],
    [402, { code: 'INSUFFICIENT_CREDITS', balance: 0, required: 2 }],
  ]);
});
