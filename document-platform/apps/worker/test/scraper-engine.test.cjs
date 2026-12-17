const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const test = require('node:test');
const {
  EngineRegistry, executePlan, planExtraction, engineExecutionResultSchema, evidenceIntegrityProblems, DEFAULT_ACCESS_POLICY,
} = require('@docconv/scraper-core');
const { crawl } = require('../dist/scraper/crawl');
const { PlanKEngine, pagesFromRecords, planKDefinition } = require('../dist/scraper/plan-k-engine');
const { crawlExports, egressErrorCode, disabledEngines } = require('../dist/scraper/worker');

const base = 'https://authorized.example';
const job = { orgId: 'org-a', roles: [], jobId: 'job-1', correlationId: 'corr-1', requestedAt: '2026-12-17T00:00:00.000Z' };
const policy = { ...DEFAULT_ACCESS_POLICY, acceptedVersion: DEFAULT_ACCESS_POLICY.policyVersion };
const adminBudget = { maxPages: 50, maxRequests: 55, maxRedirects: 10, maxDurationMs: 60_000, maxResponseBytes: 524_288,
  maxConcurrency: 1, perHostDelayMs: 1000 };

/** A synthetic site: robots, then pages linking onward. */
function site(overrides = {}) {
  const calls = [];
  const respond = async (url, signal, options) => {
    calls.push({ path: url.pathname, options });
    signal.throwIfAborted();
    if (overrides[url.pathname]) return overrides[url.pathname](url, signal);
    if (url.pathname === '/robots.txt') return { status: 404, body: '' };
    const n = Number(url.pathname.slice(1)) || 0;
    const links = Array.from({ length: 5 }, (_, i) => `<a href="/${n * 5 + i + 1}">p</a>`).join('');
    return { status: 200, contentType: 'text/html', body: `<title>Page ${n}</title>${links}<a href="https://other.example/">x</a>` };
  };
  return { calls, respond };
}

async function run({ fixture = site(), request = {}, signal = new AbortController().signal, admin = adminBudget, engineOptions = {}, disabled } = {}) {
  const engine = new PlanKEngine({ configured: true, probe: async () => true, fetchPage: fixture.respond, ...engineOptions });
  const registry = new EngineRegistry({ disabled }).register(engine);
  const plan = await planExtraction({ contractVersion: 1, mode: 'crawl', targets: [{ kind: 'url', url: base + '/' }], ...request },
    { registry, job, policy, adminBudget: admin });
  if (plan.status !== 'ready') return { plan, fixture };
  return { plan, fixture, result: await executePlan(plan, registry, job, policy, signal) };
}

test('the PLAN K engine reproduces the direct crawl and its exports byte for byte', async () => {
  const direct = await crawl(base + '/', 7, async (url, signal) => site().respond(url, signal), AbortSignal.timeout(5000));
  const { result, plan } = await run({ request: { budget: { maxPages: 7 } } });
  assert.equal(plan.engineId, 'plan-k-crawler');
  assert.equal(result.outcome, 'success');
  const pages = pagesFromRecords(result.records);
  assert.deepEqual(pages, direct);
  for (const [index, item] of crawlExports(pages).entries()) {
    assert.deepEqual(Buffer.from(item.body), Buffer.from(crawlExports(direct)[index].body), item.format);
  }
});

test('records carry field evidence from what was fetched, and a missing title stays missing', async () => {
  const fixture = site({ '/1': async () => ({ status: 200, contentType: 'text/html', body: '<p>no title here</p>' }) });
  const { result } = await run({ fixture, request: { budget: { maxPages: 2 } } });
  assert.doesNotThrow(() => engineExecutionResultSchema.parse({ engineId: 'plan-k-crawler', engineVersion: '1.0.0', outcome: result.outcome,
    records: result.records, evidence: result.evidence, warnings: [], errors: result.errors, usage: result.diagnostics.usage }));
  assert.deepEqual(evidenceIntegrityProblems(result.records, result.evidence), []);
  const [home, untitled] = result.records;
  assert.equal(home.fields.title.value, 'Page 0');
  assert.equal(home.fields.title.status, 'observed');
  assert.deepEqual(untitled.fields.title, { value: null, status: 'missing', evidenceIds: ['page:2#title'] });
  const titleEvidence = result.evidence.find((item) => item.id === 'page:1#title');
  assert.equal(titleEvidence.recordId, 'page:1');
  assert.equal(titleEvidence.locator, 'title');
  assert.equal(titleEvidence.method, 'html-css');
  assert.equal(titleEvidence.artifactRef, null, 'the page body is not retained, and evidence says so');
  const body = (await site().respond(new URL(base + '/'), new AbortController().signal)).body;
  assert.equal(titleEvidence.contentHash, `sha256:${createHash('sha256').update(body).digest('hex')}`);
  assert.ok(!Number.isNaN(Date.parse(titleEvidence.retrievedAt)));
  assert.ok(result.evidence.every((item) => item.status !== 'verified'), 'nothing is labelled verified');
  assert.equal(pagesFromRecords(result.records)[1].title, '', 'exports keep the empty title');
});

test('the 50-page cap holds, larger requests are clamped, and robots.txt comes first', async () => {
  const { result, plan, fixture } = await run({ request: { budget: { maxPages: 500 } } });
  assert.equal(plan.budget.maxPages, 50);
  assert.ok(plan.warnings.some((warning) => warning.code === 'BUDGET_CLAMPED'));
  assert.equal(result.records.length, 50);
  assert.equal(fixture.calls[0].path, '/robots.txt');
  assert.ok(fixture.calls.every((call) => !call.path.includes('other.example')), 'other origins are never fetched');
  assert.equal(result.diagnostics.usage.requests, 51);
});

test('robots, challenges, 401 on the start page and 403 stop the crawl as restricted, without retry', async () => {
  const robots = await run({ fixture: site({ '/robots.txt': async () => ({ status: 200, body: 'User-agent: *\nDisallow: /' }) }) });
  assert.equal(robots.result.outcome, 'restricted');
  assert.deepEqual([robots.result.errors[0].code, robots.result.errors[0].legacyCode, robots.result.errors[0].retryable],
    ['ROBOTS_RESTRICTED', 'ROBOTS_DENIED', false]);
  const challenge = await run({ fixture: site({ '/': async () => ({ status: 403, body: '<title>Just a moment...</title>' }) }) });
  assert.equal(challenge.result.errors[0].legacyCode, 'BOT_CHALLENGE');
  assert.equal(challenge.result.errors[0].code, 'CHALLENGE_DETECTED');
  assert.equal(challenge.fixture.calls.length, 2, 'nothing after the challenge');
  const denied = await run({ fixture: site({ '/': async () => ({ status: 401, body: '' }) }) });
  assert.equal(denied.result.outcome, 'restricted');
  assert.deepEqual([denied.result.errors[0].code, denied.result.errors[0].legacyCode, denied.result.errors[0].retryable],
    ['AUTHORIZATION_REQUIRED', 'AUTHORIZATION_REQUIRED', false]);
  assert.deepEqual(denied.fixture.calls.map((call) => call.path), ['/robots.txt', '/'], 'a 401 start page is asked once');
  const forbidden = await run({ fixture: site({ '/': async () => ({ status: 403, body: 'no' }) }) });
  assert.equal(forbidden.result.errors[0].code, 'AUTHORIZATION_REQUIRED');
  assert.equal(forbidden.result.errors[0].legacyCode, 'SITE_ACCESS_DENIED');
});

test('request, response-size and redirect-chain budgets are enforced by the engine', async () => {
  const requests = await run({ request: { budget: { maxRequests: 3 } } });
  assert.equal(requests.result.errors[0].legacyCode, 'REQUEST_BUDGET_REACHED');
  assert.equal(requests.result.diagnostics.usage.requests, 3);
  assert.equal(requests.fixture.calls.length, 3);

  const size = await run({ request: { budget: { maxResponseBytes: 2048 } },
    fixture: site({ '/': async () => ({ status: 200, contentType: 'text/html', body: 'x'.repeat(4096) }) }) });
  assert.equal(size.result.errors[0].legacyCode, 'RESPONSE_TOO_LARGE');
  assert.equal(size.result.errors[0].code, 'RESOURCE_LIMIT_EXCEEDED');

  const hop = (next) => async () => ({ status: 302, location: next, body: '' });
  const chain = await run({ request: { budget: { maxRedirects: 2 } },
    fixture: site({ '/': hop('/r1'), '/r1': hop('/r2'), '/r2': hop('/r3'), '/r3': hop('/r4') }) });
  assert.equal(chain.result.errors[0].legacyCode, 'REDIRECT_LIMIT');
  assert.deepEqual(chain.fixture.calls.map((call) => call.path), ['/robots.txt', '/', '/r1', '/r2']);

  const shortChain = await run({ fixture: site({ '/': hop('/landing') }) , request: { budget: { maxPages: 2 } } });
  assert.equal(shortChain.result.outcome, 'success', 'ordinary redirects still work');
});

test('host delay, tenant and deadline come from the server-built context', async () => {
  const slower = await run({ request: { budget: { maxPages: 1, perHostDelayMs: 5000 } } });
  assert.ok(slower.fixture.calls.every((call) => call.options.perHostDelayMs === 5000 && call.options.orgId === 'org-a'));
  const faster = await run({ request: { budget: { maxPages: 1, perHostDelayMs: 0 } } });
  assert.ok(faster.fixture.calls.every((call) => call.options.perHostDelayMs === 1000), 'a request cannot speed up the host rate');

  const slow = site({ '/': (_url, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))) });
  const timed = await run({ fixture: slow, request: { budget: { maxDurationMs: 1000 } } });
  assert.equal(timed.result.errors[0].legacyCode, 'CRAWL_TIMEOUT');
});

test('cancellation stops fetching and is reported as cancelled', async () => {
  const controller = new AbortController();
  const fixture = site({ '/1': async () => { controller.abort(); return { status: 200, contentType: 'text/html', body: '<title>1</title><a href="/9">9</a>' }; } });
  const { result } = await run({ fixture, signal: controller.signal });
  assert.equal(result.outcome, 'cancelled');
  assert.equal(result.errors[0].code, 'CANCELLED');
  assert.equal(result.errors[0].legacyCode, 'CRAWL_CANCELLED');
  assert.ok(fixture.calls.length <= 4, 'no further pages after cancellation');
});

test('egress policy blocks are classified, not treated as outages', async () => {
  assert.equal(egressErrorCode(422), 'UNSAFE_DESTINATION');
  assert.equal(egressErrorCode(413), 'RESPONSE_TOO_LARGE');
  assert.equal(egressErrorCode(504), 'UPSTREAM_TIMEOUT');
  assert.equal(egressErrorCode(502), 'EGRESS_UNAVAILABLE');
  assert.equal(egressErrorCode(500), 'EGRESS_UNAVAILABLE');
  const { CrawlPolicyError } = require('../dist/scraper/crawl');
  const blocked = await run({ fixture: site({ '/': async () => { throw new CrawlPolicyError('UNSAFE_DESTINATION'); } }) });
  assert.equal(blocked.result.outcome, 'restricted');
  assert.equal(blocked.result.errors[0].code, 'UNSAFE_NETWORK_DESTINATION');
  assert.equal(blocked.result.errors[0].retryable, false);
});

test('restricted targets, disabled or unconfigured engines never reach the network', async () => {
  const fixture = site();
  const social = await planExtraction({ contractVersion: 1, mode: 'crawl', targets: [{ kind: 'url', url: 'https://www.instagram.com/someone' }] },
    { registry: new EngineRegistry().register(new PlanKEngine({ configured: true, probe: async () => true, fetchPage: fixture.respond })),
      job, policy, adminBudget });
  assert.equal(social.error.code, 'CONNECTOR_UNAVAILABLE');
  assert.equal(social.error.legacyCode, 'CONNECTOR_UNAVAILABLE');
  const disabled = await run({ fixture, disabled: disabledEngines(' plan-k-crawler , ') });
  assert.equal(disabled.plan.error.code, 'CAPABILITY_UNAVAILABLE');
  const unconfigured = await run({ fixture, engineOptions: { configured: false } });
  assert.equal(unconfigured.plan.status, 'rejected');
  assert.equal(fixture.calls.length, 0);
});

test('health reflects egress reachability and configuration', async () => {
  const healthy = new PlanKEngine({ configured: true, probe: async () => true, fetchPage: async () => assert.fail() });
  assert.equal((await healthy.healthCheck()).status, 'healthy');
  const down = new PlanKEngine({ configured: true, probe: async () => { throw new Error('ECONNREFUSED'); }, fetchPage: async () => assert.fail() });
  assert.deepEqual([(await down.healthCheck()).status, (await down.healthCheck()).detail], ['unavailable', 'egress unreachable']);
  const missing = new PlanKEngine({ configured: false, probe: async () => true, fetchPage: async () => assert.fail() });
  assert.equal((await missing.healthCheck()).detail, 'egress not configured');
  assert.equal(missing.available(), false);
  assert.deepEqual(planKDefinition.capabilities, ['http-acquisition', 'static-html-extraction', 'link-discovery', 'source-evidence']);
});
