const assert = require('node:assert/strict');
const test = require('node:test');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { listProductManifests, listToolDefinitions, getProductManifest } = require('../dist');

test('every tool has unique manifest metadata and resolves to the registered tool route', () => {
  const slugs = new Set();
  const titles = new Set();
  const web = join(__dirname, '../../../apps/web/src/app');
  assert.ok(existsSync(join(web, 'tools/[slug]/page.tsx')));
  for (const tool of listToolDefinitions()) {
    const manifest = getProductManifest(tool.slug);
    assert.ok(manifest, tool.slug);
    assert.equal(manifest.type, 'free-tool');
    assert.equal(manifest.routes.web, `/tools/${tool.slug}`);
    assert.equal(manifest.routes.api, `/api/v1/tools/${tool.slug}`);
    assert.ok(manifest.seo.title.length > 0 && manifest.seo.description.length > 0);
    assert.ok(['client', 'server'].includes(manifest.processing));
    assert.equal(slugs.has(manifest.key), false);
    assert.equal(titles.has(manifest.seo.title), false);
    slugs.add(manifest.key);
    titles.add(manifest.seo.title);
  }
});

test('paid and licensed manifests have a workspace or catalog entry', () => {
  const products = listProductManifests().filter(({ type }) => type !== 'free-tool');
  assert.ok(products.some(({ type }) => type === 'licensed-app'));
  for (const entry of products) {
    assert.match(entry.flag, /^(FEATURE_|MEMORY_ENABLED)/);
    assert.match(entry.routes.web, /^\//);
    assert.match(entry.routes.api, /^\/api\/v1\//);
    for (const queue of entry.queues) assert.match(queue, /^[a-z-]+:[a-z-]+$/);
  }
});
