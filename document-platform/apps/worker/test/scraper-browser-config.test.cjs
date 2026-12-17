// Phase 03: how the worker reads the browser configuration and the stored extract options.
const assert = require('node:assert/strict');
const test = require('node:test');
const { browserServiceConfig, extractRequestFor } = require('../dist/scraper/worker');
const { BrowserAcquisitionEngine, browserOptionsFor } = require('../dist/scraper/browser-engine');

test('the browser engine is optional and its service must be configured safely', () => {
  assert.equal(browserServiceConfig({}), null, 'absent: no browser engine, automatic mode never escalates');
  const config = browserServiceConfig({ SCRAPER_BROWSER_URL: 'http://scraper-browser:4313', SCRAPER_BROWSER_TOKEN: 'x'.repeat(32) });
  assert.equal(config.url.href, 'http://scraper-browser:4313/render');
  assert.throws(() => browserServiceConfig({ SCRAPER_BROWSER_URL: 'http://scraper-browser:4313', SCRAPER_BROWSER_TOKEN: 'short' }), /browser service URL and token/);
  assert.throws(() => browserServiceConfig({ SCRAPER_BROWSER_URL: 'http://user:pass@scraper-browser:4313', SCRAPER_BROWSER_TOKEN: 'x'.repeat(32) }));
  assert.throws(() => browserServiceConfig({ SCRAPER_BROWSER_URL: 'file:///tmp/socket', SCRAPER_BROWSER_TOKEN: 'x'.repeat(32) }));
});

test('stored extract options carry the acquisition mode and browser settings to the planner', () => {
  const request = extractRequestFor('https://shop.example/', { acquisition: 'browser', browser: { waitFor: '.price' }, discover: false });
  assert.equal(request.acquisition, 'browser');
  assert.deepEqual(request.browser, { waitFor: '.price' });
  assert.equal(request.discover, false);
  const plain = extractRequestFor('https://shop.example/', {});
  assert.equal('acquisition' in plain, false);
  assert.equal('browser' in plain, false);
});

test('infinite-scroll pagination becomes a bounded browser action', () => {
  const withRecords = browserOptionsFor({ request: { pagination: { strategy: 'infinite-scroll', maxPages: 50 }, schema: { recordSelector: '.item' } } });
  assert.deepEqual(withRecords.actions, [{ type: 'infinite-scroll', recordSelector: '.item', maxSteps: 30 }]);
  const plain = browserOptionsFor({ request: { pagination: { strategy: 'infinite-scroll', maxPages: 3 } } });
  assert.deepEqual(plain.actions, [{ type: 'scroll', steps: 3 }]);
  const none = browserOptionsFor({ request: { browser: { screenshot: true } } });
  assert.deepEqual(none, { screenshot: true });
});

test('the browser engine refuses an answer it cannot validate and maps service codes', async () => {
  const context = (overrides = {}) => ({
    job: { orgId: 'o', roles: [], jobId: 'j', correlationId: '00000000-0000-4000-8000-000000000000', requestedAt: new Date().toISOString() },
    policy: { policyVersion: 'v1', acceptedVersion: 'v1', robots: 'respect', stopOnChallenge: true, stopOnAuthorizationRequired: true,
      connectorOnlyPlatforms: [], blockedPlatforms: [] },
    budget: { maxPages: 1, maxRequests: 10, maxRedirects: 5, maxDurationMs: 60_000, maxResponseBytes: 2 * 1024 * 1024, maxConcurrency: 1, perHostDelayMs: 0 },
    classification: { type: 'webpage', policy: 'allowed', reason: 'test' }, signal: new AbortController().signal, deadline: Date.now() + 60_000,
    ...overrides,
  });
  const engine = (answer) => new BrowserAcquisitionEngine({ configured: true, probe: async () => true, reserve: async () => {},
    render: async () => (typeof answer === 'function' ? answer() : answer) });
  const target = { kind: 'url', url: 'https://shop.example/' };
  const forged = await engine({ ok: true, html: '<p>x</p>', finalUrl: 'file:///etc/passwd' }).acquire(target, context());
  assert.equal(forged.outcome, 'failed');
  assert.equal(forged.errors[0].legacyCode, 'RENDER_FAILED');
  const robots = await engine({ ok: false, code: 'ROBOTS_DENIED' }).acquire(target, context());
  assert.equal(robots.outcome, 'restricted');
  const timeout = await engine({ ok: false, code: 'RENDER_TIMEOUT' }).acquire(target, context());
  assert.deepEqual([timeout.outcome, timeout.errors[0].code], ['failed', 'REQUEST_TIMEOUT']);
  const down = await engine(() => { throw new Error('connection refused'); }).acquire(target, context());
  assert.deepEqual([down.outcome, down.errors[0].legacyCode], ['failed', 'BROWSER_UNAVAILABLE']);
  const tooLate = await engine({ ok: false, code: 'X' }).acquire(target, context({ deadline: Date.now() + 3_000 }));
  assert.equal(tooLate.errors[0].legacyCode, 'RENDER_TIMEOUT', 'no render is started without time to finish it');
});

test('a render is reserved once, before it starts, and a refused reservation never starts one', async () => {
  const { CrawlPolicyError } = require('../dist/scraper/crawl');
  const context = {
    job: { orgId: 'org-a', roles: [], jobId: 'j', correlationId: '00000000-0000-4000-8000-000000000000', requestedAt: new Date().toISOString() },
    policy: { policyVersion: 'v1', acceptedVersion: 'v1', robots: 'respect', stopOnChallenge: true, stopOnAuthorizationRequired: true,
      connectorOnlyPlatforms: [], blockedPlatforms: [] },
    budget: { maxPages: 1, maxRequests: 10, maxRedirects: 5, maxDurationMs: 60_000, maxResponseBytes: 2 * 1024 * 1024, maxConcurrency: 1, perHostDelayMs: 0 },
    classification: { type: 'webpage', policy: 'allowed', reason: 'test' }, signal: new AbortController().signal, deadline: Date.now() + 60_000,
  };
  const target = { kind: 'url', url: 'https://shop.example/' };
  const events = [];
  const engine = (reserve) => new BrowserAcquisitionEngine({ configured: true, probe: async () => true, reserve,
    render: async () => { events.push('render'); return { ok: false, code: 'RENDER_FAILED' }; } });
  for (const code of ['BANDWIDTH_BUDGET_REACHED', 'BANDWIDTH_BUDGET_UNAVAILABLE']) {
    const refused = await engine(async () => { events.push('reserve'); throw new CrawlPolicyError(code); }).acquire(target, context);
    assert.deepEqual([refused.outcome, refused.errors[0].legacyCode], ['failed', code]);
  }
  assert.deepEqual(events, ['reserve', 'reserve'], 'no render without a reservation');
  events.length = 0;
  const reserved = [];
  await engine(async (_url, _signal, orgId, _delay, bytes) => { events.push('reserve'); reserved.push([orgId, bytes]); }).acquire(target, context);
  assert.deepEqual(events, ['reserve', 'render'], 'reserved first, once per attempt (a failed render does not reserve again)');
  assert.deepEqual(reserved, [['org-a', 8 * 1024 * 1024]], 'the whole render budget is reserved (SD-039, settled in Phase 04)');
});

test('the scraper never falls back to the Blog Studio renderer (SD-038)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  // Only the scraper browser service is ever used: the Blog Studio renderer's address does not configure it.
  assert.equal(browserServiceConfig({ BLOG_RENDERER_URL: 'http://blog-renderer:4311' }), null);
  assert.equal(browserServiceConfig({}), null);
  // No scraper module loads the storefront renderer (its own Chromium runs with --no-sandbox).
  const root = path.join(__dirname, '../dist/scraper');
  const files = [];
  const walk = (dir) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full); else if (entry.name.endsWith('.js')) files.push(full);
  } };
  walk(root);
  assert.ok(files.length >= 15, `${files.length} compiled scraper modules`);
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /storefront-renderer|blog-renderer|BLOG_RENDERER_URL|--no-sandbox['"]/, path.relative(root, file));
  }
});
