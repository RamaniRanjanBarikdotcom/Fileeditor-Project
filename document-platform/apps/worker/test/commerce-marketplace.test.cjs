const assert = require('node:assert/strict');
const test = require('node:test');
const { FakeMarketplaceConnector, MarketplaceRateLimitError, retryAfterMs } = require('../dist/commerce/marketplace');

test('the fixture connector advances its cursor and returns zero rows after the checkpoint', async () => {
  const connector = new FakeMarketplaceConnector('synthetic', new Date('2026-12-11T12:00:00Z'));
  const options = { cursor: null, signal: AbortSignal.timeout(1000) };
  const first = await connector.listProducts(options);
  const second = await connector.listProducts({ ...options, cursor: first.cursor });
  const retry = await connector.listProducts(options);
  const completed = await connector.listProducts({ ...options, cursor: second.cursor });
  assert.deepEqual(first, retry);
  assert.equal(first.items.length + second.items.length, 2);
  assert.deepEqual(completed.items, []);
});

test('marketplace Retry-After accepts seconds and HTTP dates and clamps outliers', () => {
  assert.equal(retryAfterMs('2', 0), 2000);
  assert.equal(retryAfterMs('Thu, 01 Jan 1970 00:00:03 GMT', 0), 3000);
  assert.equal(retryAfterMs('3600', 0), 300_000);
  assert.equal(retryAfterMs(undefined), 1000);
  assert.equal(new MarketplaceRateLimitError(2500).retryAfterMs, 2500);
});
