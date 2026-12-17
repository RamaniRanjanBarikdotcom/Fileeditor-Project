const assert = require('node:assert/strict');
const test = require('node:test');
const { classifyTarget, DEFAULT_ACCESS_POLICY, socialPlatformForHost, targetClassificationSchema } = require('../dist');

const url = (value, input) => classifyTarget({ kind: 'url', url: value }, input);

test('known social hosts need a connector (not a permanent ban); look-alike hosts are not social', () => {
  for (const [value, platform] of [['https://x.com/someone/status/1', 'x'], ['https://www.linkedin.com/in/someone', 'linkedin'],
    ['https://m.facebook.com/page', 'facebook'], ['https://youtu.be/abc', 'youtube'], ['https://old.reddit.com/r/x', 'reddit'],
    ['https://INSTAGRAM.COM./p/1', 'instagram']]) {
    const result = url(value);
    assert.equal(result.type, 'social', value);
    assert.equal(result.platform, platform);
    assert.equal(result.policy, 'connector-required');
    assert.equal(result.certainty, 'known-host');
  }
  for (const value of ['https://notx.com/', 'https://x.com.attacker.example/', 'https://fakefacebook.com/', 'https://linkedin.example/']) {
    assert.notEqual(url(value).type, 'social', value);
    assert.equal(url(value).policy, 'allowed');
  }
  assert.equal(socialPlatformForHost('sub.tiktok.com'), 'tiktok');
});

test('URL patterns suggest a type but are reported as unverified', () => {
  const cases = [
    ['https://shop.example/products/blue-shirt', 'ecommerce-product'],
    ['https://shop.example/collections/shirts/products/blue-shirt', 'ecommerce-product'],
    ['https://www.amazon.example/dp/B000000000', 'ecommerce-product'],
    ['https://shop.example/collections/shirts', 'ecommerce-collection'],
    ['https://shop.example/category/shoes/', 'ecommerce-collection'],
    ['https://news.example/blog/hello-world', 'article'],
    ['https://news.example/2026/12/some-story', 'article'],
    ['https://docs.example/files/report.PDF', 'document'],
    ['https://news.example/feed/', 'feed'],
    ['https://news.example/rss.xml', 'feed'],
    ['https://api.example/v1/items', 'api-endpoint'],
    ['https://site.example/api/items', 'api-endpoint'],
  ];
  for (const [value, type] of cases) {
    const result = url(value);
    assert.equal(result.type, type, value);
    assert.equal(result.certainty, 'pattern-only', value);
    assert.match(result.reason, /unverified/);
    assert.equal(result.policy, 'allowed', 'the crawler may still start from it');
  }
  assert.equal(url('https://site.example/').type, 'generic-webpage');
  const unknown = url('https://site.example/some/thing');
  assert.equal(unknown.type, 'unknown');
  assert.equal(unknown.certainty, 'unknown');
  assert.deepEqual(unknown.evidence, []);
});

test('permitted content-type metadata outranks the URL pattern', () => {
  const pdf = url('https://site.example/products/x', { contentType: 'application/pdf' });
  assert.equal(pdf.type, 'document');
  assert.equal(pdf.certainty, 'observed-metadata');
  assert.equal(url('https://site.example/x', { contentType: 'text/html; charset=utf-8' }).type, 'generic-webpage');
  assert.equal(url('https://site.example/x', { contentType: 'application/atom+xml' }).type, 'feed');
});

test('declared non-URL kinds are unsupported until their engines exist; declared social needs a connector', () => {
  assert.equal(classifyTarget({ kind: 'document', artifactId: '3f1d2c4b-1a2b-4c3d-8e9f-0a1b2c3d4e5f' }).policy, 'unsupported');
  assert.equal(classifyTarget({ kind: 'api', url: 'https://api.example/', format: 'json' }).policy, 'unsupported');
  assert.equal(classifyTarget({ kind: 'feed', url: 'https://a.example/feed' }).policy, 'unsupported');
  const social = classifyTarget({ kind: 'social', platform: 'bluesky', url: 'https://bsky.app/profile/a' });
  assert.equal(social.policy, 'connector-required');
  assert.equal(social.certainty, 'declared');
});

test('an operator-blocked platform is policy-restricted; other platforms still only need a connector', () => {
  const blocked = { ...DEFAULT_ACCESS_POLICY, blockedPlatforms: ['tiktok'] };
  assert.equal(classifyTarget({ kind: 'url', url: 'https://www.tiktok.com/@a' }, { policy: blocked }).policy, 'restricted');
  assert.equal(classifyTarget({ kind: 'social', platform: 'tiktok', url: 'https://www.tiktok.com/@a' }, { policy: blocked }).policy, 'restricted');
  assert.equal(classifyTarget({ kind: 'url', url: 'https://x.com/a' }, { policy: blocked }).policy, 'connector-required');
  // Removing a platform from connectorOnlyPlatforms never opens it to the generic crawler.
  const unlisted = { ...DEFAULT_ACCESS_POLICY, connectorOnlyPlatforms: [] };
  assert.equal(classifyTarget({ kind: 'url', url: 'https://x.com/a' }, { policy: unlisted }).policy, 'connector-required');
});

test('classification is offline and every result satisfies the contract', async (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('classification must not use the network'));
  for (const value of ['https://a.example/', 'https://x.com/a', 'https://a.example/products/b', 'https://a.example/z.pdf']) {
    assert.doesNotThrow(() => targetClassificationSchema.parse(url(value)));
  }
});
