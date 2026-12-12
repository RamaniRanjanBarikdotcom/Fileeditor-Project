const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const Redis = require('ioredis');
const { takeMarketplaceToken, pauseMarketplace } = require('../dist/commerce/marketplace');

test('the Redis bucket prevents bursts and shares Retry-After cooldown only for that connection', async () => {
  const target = new URL(process.env.PLATFORM_REDIS_TEST_URL);
  assert.equal(target.hostname, '127.0.0.1');
  const redis = new Redis(target.href);
  const a = randomUUID();
  const b = randomUUID();
  const limits = { capacity: 2, windowMs: 5000 };
  try {
    const times = await Promise.all(Array.from({ length: 10 }, () => takeMarketplaceToken(redis, a, limits)));
    assert.equal(times.filter((delay) => delay === 0).length, 2);
    await pauseMarketplace(redis, a, 9000);
    assert.ok(await takeMarketplaceToken(redis, a, limits) > 8000);
    assert.equal(await takeMarketplaceToken(redis, b, limits), 0);
  } finally {
    await redis.quit();
  }
});
