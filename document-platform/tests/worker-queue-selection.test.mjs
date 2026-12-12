import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const requireFromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));

test('worker queue selectors support exact IDs and narrowly scoped wildcards', () => {
  const { selectWorkerQueues } = requireFromApi('@docconv/shared-types');
  const supported = ['docs:convert-html', 'docs:convert-pdf', 'blog:scrape-storefront', 'scraper:crawl'];
  assert.deepEqual(selectWorkerQueues(supported, 'docs:convert-pdf, blog:*'), ['docs:convert-pdf', 'blog:scrape-storefront']);
  assert.deepEqual(selectWorkerQueues(supported), supported);
  assert.deepEqual(selectWorkerQueues(supported, 'scraper:*'), ['scraper:crawl']);
  assert.throws(() => selectWorkerQueues(supported, 'docs:*html'), /queue/i);
  assert.throws(() => selectWorkerQueues(supported, 'unknown:*'), /queue/i);
});
