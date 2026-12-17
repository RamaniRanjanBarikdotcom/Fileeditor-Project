const assert = require('node:assert/strict');
const test = require('node:test');
const {
  extractionRequestSchema, jobContextSchema, recordFieldSchema, resourceBudgetSchema, targetClassificationSchema,
  classifyTarget, parseExtractionRequest, sourceEvidenceSchema,
} = require('../dist');
const { crawlRequest, job } = require('./helpers.cjs');

const rejects = (value) => assert.equal(extractionRequestSchema.safeParse(value).success, false, JSON.stringify(value));
const accepts = (value) => {
  const result = extractionRequestSchema.safeParse(value);
  assert.equal(result.success, true, JSON.stringify(result.error?.issues));
  return result.data;
};

test('accepts valid requests for every represented target kind and option', () => {
  accepts(crawlRequest());
  const full = accepts({
    contractVersion: 1, mode: 'extract',
    targets: [
      { kind: 'url', url: 'https://shop.example/products/a' },
      { kind: 'url', url: 'https://shop.example/products/b' },
      { kind: 'document', artifactId: '3f1d2c4b-1a2b-4c3d-8e9f-0a1b2c3d4e5f' },
      { kind: 'social', platform: 'bluesky', url: 'https://bsky.app/profile/example' },
      { kind: 'api', url: 'https://api.example/v1/items', format: 'json' },
      { kind: 'feed', url: 'https://news.example/feed.xml' },
    ],
    schema: { id: 'product', version: 1, fields: [
      { key: 'name', type: 'string', required: true, source: { kind: 'css', selector: 'main > h1.title' } },
      { key: 'image', type: 'url', source: { kind: 'css', selector: 'img.hero', attribute: 'src' } },
      { key: 'price', type: 'currency', source: { kind: 'json-path', path: '$.offers[0].price' } },
      { key: 'description', type: 'text', source: { kind: 'meta', name: 'og:description' } },
    ] },
    enginePreferences: { preferred: ['plan-k-crawler'], excluded: ['some-engine'] },
    pagination: { strategy: 'next-link', maxPages: 5 },
    budget: { maxPages: 5, maxDurationMs: 60_000 },
    evidence: { required: true },
    output: { formats: ['csv', 'json'] },
    session: { sessionRef: '3f1d2c4b-1a2b-4c3d-8e9f-0a1b2c3d4e5f' },
  });
  assert.equal(full.schema.fields[1].required, false, 'required defaults to false');
});

test('rejects malformed requests and unsafe or non-HTTP addresses', () => {
  rejects({ mode: 'crawl', targets: [{ kind: 'url', url: 'https://a.example/' }] });
  rejects(crawlRequest('https://a.example/', { contractVersion: 2 }));
  rejects(crawlRequest('https://a.example/', { targets: [] }));
  rejects(crawlRequest('https://a.example/', { targets: Array.from({ length: 101 }, () => ({ kind: 'url', url: 'https://a.example/' })) }));
  rejects(crawlRequest('https://a.example/', { mode: 'scrape-everything' }));
  for (const url of ['ftp://a.example/', 'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', '/relative',
    'https://user:pass@a.example/', 'https://' + 'a'.repeat(4100) + '.example/']) {
    rejects(crawlRequest(url));
  }
  rejects(crawlRequest('https://a.example/', { targets: [{ kind: 'carrier-pigeon', url: 'https://a.example/' }] }));
  rejects(crawlRequest('https://a.example/', { targets: [{ kind: 'social', platform: 'myspace', url: 'https://myspace.com/' }] }));
});

test('server-controlled identity and limits cannot be supplied in a request', () => {
  for (const injected of [{ orgId: 'org-b' }, { userId: 'admin' }, { roles: ['OWNER'] }, { tenant: 'org-b' },
    { limits: { maxPages: 10_000 } }, { policy: { connectorOnlyPlatforms: [] } }, { job: { orgId: 'org-b' } }]) {
    rejects({ ...crawlRequest(), ...injected });
  }
  rejects(crawlRequest('https://a.example/', { targets: [{ kind: 'url', url: 'https://a.example/', orgId: 'org-b' }] }));
  assert.throws(() => jobContextSchema.parse({ ...job(), isAdmin: true }));
});

test('extraction configuration is declarative only: no code, scripts or expressions', () => {
  const field = (extra) => crawlRequest('https://a.example/', { schema: { id: 'x1', version: 1, fields: [{ key: 'a', type: 'string', ...extra }] } });
  rejects(field({ transform: '(value) => fetch("http://169.254.169.254/")' }));
  rejects(field({ script: 'document.cookie' }));
  rejects(field({ source: { kind: 'javascript', code: 'return 1' } }));
  for (const selector of ['a{color:red}', 'a; b', '`x`', 'a\\62', 'javascript:alert(1)', 'div\nscript', '', 'x'.repeat(513)]) {
    rejects(field({ source: { kind: 'css', selector } }));
  }
  for (const path of ['$..price', '$[?(@.price > 1)]', 'price', '$.a.constructor()', '$["a"]']) {
    rejects(field({ source: { kind: 'json-path', path } }));
  }
  rejects(field({ source: { kind: 'css', selector: 'img', attribute: 'onerror=alert(1)' } }));
  rejects(crawlRequest('https://a.example/', { schema: { id: 'x1', version: 1, fields: [
    { key: 'a', type: 'string' }, { key: 'a', type: 'number' }] } }));
  rejects(field({ key: 'Bad-Key' }));
});

test('invalid resource budgets are rejected', () => {
  for (const budget of [{ maxPages: 0 }, { maxPages: -1 }, { maxPages: 1.5 }, { maxPages: 10_001 }, { maxRedirects: 21 },
    { maxDurationMs: 10 }, { maxResponseBytes: 1 }, { maxConcurrency: 0 }, { perHostDelayMs: -5 }, { maxPages: '5' }, { unlimited: true }]) {
    rejects(crawlRequest('https://a.example/', { budget }));
  }
  assert.throws(() => resourceBudgetSchema.parse({ maxPages: 1 }), 'a complete administrator budget is required');
});

test('records, evidence and classifications are validated', () => {
  assert.equal(recordFieldSchema.safeParse({ value: 'x', status: 'missing', evidenceIds: [] }).success, false, 'missing has no value');
  assert.equal(recordFieldSchema.safeParse({ value: null, status: 'missing', evidenceIds: [] }).success, true);
  assert.equal(sourceEvidenceSchema.safeParse({ id: 'e1', recordId: 'r1', field: 'title', status: 'guessed', engineId: 'plan-k-crawler',
    engineVersion: '1.0.0', method: 'html-css', artifactRef: null }).success, false, 'unknown evidence status');
  assert.equal(sourceEvidenceSchema.safeParse({ id: 'e1', recordId: 'r1', field: 'title', status: 'observed', engineId: 'plan-k-crawler',
    engineVersion: '1.0.0', method: 'html-css', artifactRef: null, contentHash: 'md5:abc' }).success, false, 'hash format');
  const classification = classifyTarget({ kind: 'url', url: 'https://a.example/products/x' });
  assert.doesNotThrow(() => targetClassificationSchema.parse(classification));
  assert.deepEqual(parseExtractionRequest(crawlRequest()).targets[0], { kind: 'url', url: 'https://shop.example/' });
});
