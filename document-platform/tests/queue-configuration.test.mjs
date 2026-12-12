import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const requireFromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { queueConfiguration } = requireFromApi('@docconv/shared-types');

test('queue ownership separates the Redis prefix from the physical name', () => {
  const spec = queueConfiguration('conversion-html', {
    FEATURE_PRODUCT_QUEUES: 'true', QUEUE_DOCS_CONVERT_HTML_CONCURRENCY: '4', QUEUE_DOCS_CONVERT_HTML_TIMEOUT_MS: '5000',
  });
  assert.equal(spec.id, 'docs:convert-html');
  assert.equal(spec.name, 'convert-html');
  assert.equal(spec.prefix, 'docs');
  assert.equal(spec.concurrency, 4);
  assert.equal(spec.timeoutMs, 5000);
  assert.equal(queueConfiguration('conversion-html', {}).name, 'conversion-html');
});

test('unknown queues fail and invalid capacity values fall back', () => {
  assert.equal(queueConfiguration('blog-scrape', { QUEUE_BLOG_SCRAPE_STOREFRONT_CONCURRENCY: '-1' }).concurrency, 2);
  assert.throws(() => queueConfiguration('typo', {}), /queue/i);
});
