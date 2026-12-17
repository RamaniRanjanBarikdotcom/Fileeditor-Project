// Authorization, rate-limit and runtime-enforcement behaviour of the PLAN K engine
// (docs/scraper/DECISIONS.md SD-024, SD-025). Synthetic sites only; the network test
// uses a real loopback HTTP server.
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const test = require('node:test');
const { EngineRegistry, executePlan, planExtraction, DEFAULT_ACCESS_POLICY } = require('@docconv/scraper-core');
const { retryAfterMs, MAX_PROTECTED_PAGES } = require('../dist/scraper/crawl');
const { PlanKEngine } = require('../dist/scraper/plan-k-engine');

const base = 'https://authorized.example';
const job = { orgId: 'org-a', roles: [], jobId: 'job-1', correlationId: 'corr-1', requestedAt: '2026-12-17T00:00:00.000Z' };
const policy = { ...DEFAULT_ACCESS_POLICY, acceptedVersion: DEFAULT_ACCESS_POLICY.policyVersion };
const adminBudget = { maxPages: 50, maxRequests: 155, maxRedirects: 10, maxDurationMs: 60_000, maxResponseBytes: 524_288,
  maxConcurrency: 1, perHostDelayMs: 1000 };
const html = (title, ...links) => ({ status: 200, contentType: 'text/html',
  body: `<title>${title}</title>${links.map((link) => `<a href="${link}">l</a>`).join('')}` });

/** A synthetic site from a path → response map; unknown paths are 404. Records every request. */
function site(routes) {
  const calls = [];
  const respond = async (url, signal) => {
    calls.push(url.pathname);
    signal.throwIfAborted();
    const route = routes[url.pathname];
    if (typeof route === 'function') return route(url, signal);
    return route ?? (url.pathname === '/robots.txt' ? { status: 404, body: '' } : { status: 404, body: 'missing' });
  };
  return { calls, respond };
}

async function run(fixture, { rateLimit = { maxRetries: 2, maxWaitMs: 30_000, defaultWaitMs: 5 }, extra = [], budget = {}, signal } = {}) {
  const engine = new PlanKEngine({ configured: true, probe: async () => true, fetchPage: fixture.respond, rateLimit });
  const registry = new EngineRegistry().register(engine);
  for (const other of extra) registry.register(other);
  const plan = await planExtraction({ contractVersion: 1, mode: 'crawl', targets: [{ kind: 'url', url: `${base}/` }], budget },
    { registry, job, policy, adminBudget });
  assert.equal(plan.status, 'ready');
  return executePlan(plan, registry, job, policy, signal ?? new AbortController().signal);
}

const pageUrls = (result) => result.records.map((record) => new URL(record.fields.url.value).pathname);

test('401 on the primary target stops the job with AUTHORIZATION_REQUIRED, asked once', async () => {
  const fixture = site({ '/': { status: 401, body: 'sign in' } });
  const result = await run(fixture);
  assert.equal(result.outcome, 'restricted');
  assert.deepEqual([result.errors[0].code, result.errors[0].legacyCode, result.errors[0].retryable],
    ['AUTHORIZATION_REQUIRED', 'AUTHORIZATION_REQUIRED', false]);
  assert.deepEqual(result.records, []);
  assert.deepEqual(fixture.calls, ['/robots.txt', '/']);
});

test('401 at the end of the primary target\'s redirect chain is the primary target too', async () => {
  const fixture = site({
    '/': { status: 302, body: '', location: '/start' },
    '/start': { status: 301, body: '', location: '/login' },
    '/login': { status: 401, body: '' },
  });
  const result = await run(fixture);
  assert.equal(result.errors[0].legacyCode, 'AUTHORIZATION_REQUIRED');
  assert.deepEqual(fixture.calls, ['/robots.txt', '/', '/start', '/login']);
});

test('401 on a discovered page skips that page and its branch; unrelated pages continue', async () => {
  const fixture = site({
    '/': html('Home', '/members', '/a', '/b'),
    '/members': { status: 401, body: '' },
    '/a': html('A', '/members/profile', '/members', '/c'),
    '/b': html('B', '/members/area/deep'),
    '/c': html('C'),
  });
  const result = await run(fixture);
  assert.equal(result.outcome, 'success');
  assert.deepEqual(pageUrls(result), ['/', '/a', '/b', '/c']);
  assert.equal(fixture.calls.filter((path) => path === '/members').length, 1, 'the protected page is asked once');
  assert.ok(!fixture.calls.some((path) => path.startsWith('/members/')), 'nothing below a protected page is requested');
  assert.deepEqual(result.warnings.map((warning) => warning.code), ['PAGES_REQUIRE_AUTHORIZATION']);
  assert.deepEqual(result.errors, []);
});

test('repeated 401 responses stop further requests and keep the pages already read', async () => {
  const links = ['/p1', '/p2', '/p3', '/p4', '/p5'];
  const routes = { '/': html('Home', ...links) };
  for (const link of links) routes[link] = { status: 401, body: '' };
  const fixture = site(routes);
  const result = await run(fixture);
  assert.equal(result.outcome, 'success');
  assert.deepEqual(pageUrls(result), ['/']);
  assert.deepEqual(fixture.calls, ['/robots.txt', '/', ...links.slice(0, MAX_PROTECTED_PAGES)]);
  assert.deepEqual(result.warnings.map((warning) => warning.code), ['PAGES_REQUIRE_AUTHORIZATION', 'AUTHORIZATION_LIMIT_REACHED']);
});

test('403 stops the crawl of the restricted target, with no further requests', async () => {
  const fixture = site({ '/': html('Home', '/private', '/a'), '/private': { status: 403, body: 'no' }, '/a': html('A') });
  const result = await run(fixture);
  assert.equal(result.outcome, 'restricted');
  assert.deepEqual([result.errors[0].code, result.errors[0].legacyCode], ['AUTHORIZATION_REQUIRED', 'SITE_ACCESS_DENIED']);
  assert.deepEqual(fixture.calls, ['/robots.txt', '/', '/private']);
  assert.deepEqual(result.records, [], 'a restricted run publishes nothing');
});

test('authorization failures never fall back to another engine or retry the plan', async () => {
  const browserLike = {
    calls: 0,
    definition: { id: 'test-browser', version: '1.0.0', description: 'test only', targetKinds: ['url'], modes: ['crawl'], fields: ['url', 'title', 'status'],
      capabilities: ['http-acquisition', 'static-html-extraction', 'link-discovery', 'source-evidence', 'dynamic-rendering', 'headless-browser'] },
    available: () => true,
    async supports() { return { supported: true, reason: 'test' }; },
    async healthCheck() { return { status: 'healthy', checkedAt: new Date().toISOString() }; },
    async execute() { this.calls++; throw new Error('must not run'); },
  };
  for (const routes of [{ '/': { status: 401, body: '' } }, { '/': { status: 403, body: '' } },
    { '/': { status: 403, body: '<title>Just a moment...</title>' } }]) {
    const fixture = site(routes);
    const result = await run(fixture, { extra: [browserLike] });
    assert.equal(result.outcome, 'restricted');
    assert.equal(result.diagnostics.engineId, 'plan-k-crawler');
    assert.equal(fixture.calls.filter((path) => path === '/').length, 1);
  }
  assert.equal(browserLike.calls, 0, 'a restricted outcome is final: no browser or other engine is tried');
});

test('429 honours Retry-After within bounds, then stops as rate limited', async () => {
  let attempts = 0;
  const recovering = site({ '/': async () => (++attempts < 2 ? { status: 429, body: '', retryAfter: '0' } : html('Home')) });
  const ok = await run(recovering);
  assert.equal(ok.outcome, 'success');
  assert.deepEqual(recovering.calls, ['/robots.txt', '/', '/']);

  const always = site({ '/': { status: 429, body: '', retryAfter: '0' } });
  const limited = await run(always);
  assert.equal(limited.outcome, 'failed');
  assert.deepEqual([limited.errors[0].code, limited.errors[0].legacyCode, limited.errors[0].retryable], ['RATE_LIMITED', 'SITE_RATE_LIMITED', true]);
  assert.deepEqual(always.calls, ['/robots.txt', '/', '/', '/'], 'two retries, then stop');

  const tooLong = site({ '/': { status: 429, body: '', retryAfter: '120' } });
  const started = Date.now();
  const refused = await run(tooLong);
  assert.equal(refused.errors[0].legacyCode, 'SITE_RATE_LIMITED');
  assert.deepEqual(tooLong.calls, ['/robots.txt', '/'], 'a wait beyond the bound is not attempted');
  assert.ok(Date.now() - started < 1000);

  let missing = 0;
  const timed = [];
  const noHeader = site({ '/': async () => { timed.push(Date.now()); return ++missing < 2 ? { status: 429, body: '' } : html('Home'); } });
  const defaulted = await run(noHeader, { rateLimit: { maxRetries: 2, maxWaitMs: 30_000, defaultWaitMs: 60 } });
  assert.equal(defaulted.outcome, 'success');
  assert.ok(timed[1] - timed[0] >= 55, 'without Retry-After the default wait applies');

  const captcha = site({ '/': { status: 429, body: 'Please verify you are human (captcha)', retryAfter: '0' } });
  const challenged = await run(captcha);
  assert.equal(challenged.errors[0].legacyCode, 'BOT_CHALLENGE');
  assert.deepEqual(captcha.calls, ['/robots.txt', '/'], 'a challenge is never retried');

  const robots = site({ '/robots.txt': { status: 429, body: '', retryAfter: '0' } });
  assert.equal((await run(robots)).errors[0].legacyCode, 'SITE_RATE_LIMITED');
  assert.equal(robots.calls.length, 3);
});

test('Retry-After parsing accepts delta-seconds and HTTP dates only', () => {
  const now = Date.parse('2026-12-17T00:00:00Z');
  assert.equal(retryAfterMs('7', now), 7000);
  assert.equal(retryAfterMs(' 0 ', now), 0);
  assert.equal(retryAfterMs('Thu, 17 Dec 2026 00:00:10 GMT', now), 10_000);
  assert.equal(retryAfterMs('Wed, 16 Dec 2026 00:00:00 GMT', now), 0);
  for (const value of [undefined, '', '-1', '1.5', 'soon', '9999999999']) assert.equal(retryAfterMs(value, now), undefined, String(value));
});

test('a waiting 429 retry is cut short by the deadline', async () => {
  const fixture = site({ '/': { status: 429, body: '', retryAfter: '25' } });
  const started = Date.now();
  const result = await run(fixture, { budget: { maxDurationMs: 1000 } });
  assert.equal(result.errors[0].legacyCode, 'CRAWL_TIMEOUT');
  assert.ok(Date.now() - started < 3000);
  assert.deepEqual(fixture.calls, ['/robots.txt', '/']);
});

test('after the deadline a fetcher that ignores its signal can start nothing and deliver nothing', async () => {
  const calls = [];
  let lateResponses = 0;
  // Resolves after the deadline whatever its signal says, and offers more links.
  const fetchPage = async (url) => {
    calls.push({ path: url.pathname, at: Date.now() });
    if (url.pathname === '/robots.txt') return { status: 404, body: '' };
    await new Promise((resolve) => setTimeout(resolve, 1400));
    lateResponses++;
    return html('Late', '/x', '/y');
  };
  const result = await run({ calls, respond: fetchPage }, { budget: { maxDurationMs: 1000 } });
  const returnedAt = Date.now();
  assert.equal(result.errors[0].legacyCode, 'CRAWL_TIMEOUT');
  assert.deepEqual(result.records, []);
  await new Promise((resolve) => setTimeout(resolve, 800));
  assert.equal(lateResponses, 1, 'the slow response did arrive late');
  assert.deepEqual(calls.map((call) => call.path), ['/robots.txt', '/'], 'its links were never followed');
  assert.ok(calls.every((call) => call.at <= returnedAt));
});

test('the deadline closes the in-flight HTTP connection (real loopback server)', async (t) => {
  const events = [];
  const server = createServer((request) => {
    events.push({ event: 'request', path: request.url });
    request.socket.on('close', () => events.push({ event: 'closed', at: Date.now() }));
    // Never answers.
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const port = server.address().port;
  // Stands in for the worker's egress client: a real fetch that is given the engine's signal.
  const fetchPage = async (url, signal) => {
    if (url.pathname === '/robots.txt') return { status: 404, body: '' };
    const response = await fetch(`http://127.0.0.1:${port}${url.pathname}`, { signal });
    return { status: response.status, body: await response.text() };
  };
  const result = await run({ calls: [], respond: fetchPage }, { budget: { maxDurationMs: 1000 } });
  const returnedAt = Date.now();
  assert.equal(result.errors[0].legacyCode, 'CRAWL_TIMEOUT');
  await new Promise((resolve) => setTimeout(resolve, 300));
  const closed = events.find((entry) => entry.event === 'closed');
  assert.ok(closed, 'the server saw the connection close');
  assert.ok(closed.at - returnedAt < 300, 'closed at the deadline, not later');
  assert.equal(events.filter((entry) => entry.event === 'request').length, 1, 'no further request was made');
});
