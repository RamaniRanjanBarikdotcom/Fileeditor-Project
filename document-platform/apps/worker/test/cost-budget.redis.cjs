const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const Redis = require('ioredis');
const { reserveMonthlyBudget } = require('@docconv/shared-types');

test('monthly budget reserves both limits atomically and rejects spend above either one', async () => {
  const address = new URL(process.env.PLATFORM_REDIS_TEST_URL);
  assert.equal(address.hostname, '127.0.0.1');
  const redis = new Redis(address.href);
  const prefix = 'test-cost-' + randomUUID();
  try {
    const spends = await Promise.all(Array.from({ length: 20 }, () =>
      reserveMonthlyBudget(redis, { metric: prefix, orgId: 'a', amount: 2, orgLimit: 6, globalLimit: 8 })));
    assert.equal(spends.filter(({ allowed }) => allowed).length, 3);
    assert.equal(spends.filter(({ orgAlert }) => orgAlert === 100).length, 1);
    const meetsGlobal = await reserveMonthlyBudget(redis, { metric: prefix, orgId: 'b', amount: 2, orgLimit: 6, globalLimit: 8 });
    assert.equal(meetsGlobal.allowed, true);
    assert.equal(meetsGlobal.globalAlert, 100);
    assert.equal((await reserveMonthlyBudget(redis, { metric: prefix, orgId: 'b', amount: 1, orgLimit: 6, globalLimit: 8 })).allowed, false);
  } finally {
    await redis.quit();
  }
});

test('emits 80% and 100% alerts once and rejects missing limits', async () => {
  const address = new URL(process.env.PLATFORM_REDIS_TEST_URL);
  assert.equal(address.hostname, '127.0.0.1');
  const redis = new Redis(address.href);
  const config = { metric: 'test-' + randomUUID(), orgId: 'a', amount: 2, orgLimit: 10, globalLimit: 10 };
  try {
    assert.deepEqual(await reserveMonthlyBudget(redis, { ...config, amount: 8 }),
      { allowed: true, orgAlert: 80, globalAlert: 80 });
    assert.deepEqual(await reserveMonthlyBudget(redis, config),
      { allowed: true, orgAlert: 100, globalAlert: 100 });
    assert.deepEqual(await reserveMonthlyBudget(redis, config),
      { allowed: false, orgAlert: 0, globalAlert: 0 });
    await assert.rejects(reserveMonthlyBudget(redis, { ...config, amount: NaN }), /positive bounded/);
  } finally {
    await redis.quit();
  }
});
