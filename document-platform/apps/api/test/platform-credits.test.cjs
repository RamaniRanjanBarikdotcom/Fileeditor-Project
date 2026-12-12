const assert = require('node:assert/strict');
const test = require('node:test');
const { chargePlatformCredits } = require('@docconv/platform-sdk');
const { creditCost, platformCreditsEnabled } = require('@docconv/shared-types');

test('per-page quotes match server-side billing units', () => {
  assert.equal(creditCost('docs.ocr', 7), 7);
  assert.equal(creditCost('scraper.page', 3), 3);
  assert.equal(creditCost('blog.image', 2), 8);
  assert.throws(() => creditCost('docs.ocr', -1), RangeError);
  assert.equal(platformCreditsEnabled({ FEATURE_PLATFORM_CREDITS: 'true' }), false);
});

test('metered work uses a stable product-specific ledger key and fails closed when payment fails', async () => {
  const calls = [];
  const sdk = { credits: { consume: async (...args) => calls.push(args) } };
  await chargePlatformCredits(sdk, false, 'org', 'docs.ocr', 'job', 2);
  assert.deepEqual(calls, []);
  await chargePlatformCredits(sdk, true, 'org', 'docs.ocr', 'job', 2);
  assert.deepEqual(calls, [['org', 2, 'docs.ocr', 'docs.ocr:org:job']]);
  const failingSdk = { credits: { consume: async () => { throw new Error('insufficient'); } } };
  await assert.rejects(chargePlatformCredits(failingSdk, true, 'org', 'docs.ocr', 'job', 2), /insufficient/);
  await assert.rejects(chargePlatformCredits(undefined, true, 'org', 'docs.ocr', 'job', 2), /unavailable/);
});
