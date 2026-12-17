const assert = require('node:assert/strict');
const test = require('node:test');
const { EngineRegistry, executePlan, planExtraction, extractionResultSchema, DEFAULT_ACCESS_POLICY } = require('@docconv/scraper-core');
const { HtmlDomEngine, StructuredDataEngine } = require('@docconv/scraper-engines');
const { HttpAcquisitionEngine, EGRESS_V2_MAX_BYTES } = require('../dist/scraper/http-engine');
const { CrawlPolicyError } = require('../dist/scraper/crawl');

// The HTTP acquisition engine against a synthetic egress (the real egress v2 is
// exercised in scraper-egress.test.cjs). Every response is what the egress
// would return: status, base64 body, allowlisted headers, Location.

const base = 'https://shop.example';
const job = { orgId: 'org-a', roles: [], jobId: 'job-1', correlationId: 'corr-1', requestedAt: '2026-12-17T00:00:00.000Z' };
const policy = { ...DEFAULT_ACCESS_POLICY, acceptedVersion: DEFAULT_ACCESS_POLICY.policyVersion };
const adminBudget = { maxPages: 1, maxRequests: 12, maxRedirects: 3, maxDurationMs: 30_000, maxResponseBytes: EGRESS_V2_MAX_BYTES,
  maxConcurrency: 1, perHostDelayMs: 0 };
const fast = { rateLimit: { maxRetries: 2, maxWaitMs: 50, defaultWaitMs: 1 }, transientRetry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 2 }, random: () => 0 };

const page = (status, body = '', headers = { 'content-type': 'text/html; charset=utf-8' }, extra = {}) => {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body);
  return { status, bodyBase64: bytes.toString('base64'), byteLength: bytes.length, headers, ...extra };
};
const PRODUCT = `<!doctype html><html><head><title>Kettle</title>
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Kettle","sku":"K1",
  "offers":{"@type":"Offer","price":"20.00","priceCurrency":"EUR"}}</script></head><body><main><h1>Kettle</h1><p class="price">€20,00</p></main></body></html>`;

function site(routes = {}) {
  const calls = [];
  const fetchPage = async (url, signal, options) => {
    calls.push({ url: url.href, path: url.pathname, maxBytes: options.maxBytes });
    signal.throwIfAborted();
    const route = routes[url.href] ?? routes[url.pathname];
    if (route) return typeof route === 'function' ? route(url, signal, calls) : route;
    if (url.pathname === '/robots.txt') return page(404, '');
    return page(200, PRODUCT);
  };
  return { calls, fetchPage };
}

async function run(fixture, { url = `${base}/p`, request = {}, signal = new AbortController().signal, options = {}, admin = adminBudget } = {}) {
  const artifacts = [];
  const engine = new HttpAcquisitionEngine({ configured: true, probe: async () => true, fetchPage: fixture.fetchPage, ...fast, ...options,
    onArtifact: (jobId, artifact) => artifacts.push({ jobId, artifact }) });
  const registry = new EngineRegistry().register(engine).register(new HtmlDomEngine()).register(new StructuredDataEngine());
  const plan = await planExtraction({ contractVersion: 1, mode: 'extract', targets: [{ kind: 'url', url }], ...request },
    { registry, job, policy, adminBudget: admin });
  assert.equal(plan.status, 'ready', JSON.stringify(plan));
  const result = await executePlan(plan, registry, job, policy, signal);
  extractionResultSchema.parse(result);
  return { result, artifacts, calls: fixture.calls };
}
const legacy = (result) => result.errors[0]?.legacyCode;

test('a page is acquired once through the egress and both extractors read it', async () => {
  const { result, artifacts, calls } = await run(site());
  assert.equal(result.outcome, 'success');
  assert.deepEqual(calls.map((call) => call.path), ['/robots.txt', '/p']);
  assert.equal(artifacts.length, 1);
  const { artifact } = artifacts[0];
  assert.equal(artifacts[0].jobId, 'job-1');
  assert.match(artifact.id, /^artifact:[0-9a-f]{24}$/);
  assert.equal(artifact.acquisitionEngineId, 'http-static');
  assert.equal(artifact.contentKind, 'html');
  assert.deepEqual(result.engines.map((engine) => engine.id), ['http-static', 'html-dom', 'structured-data']);
  assert.ok(result.records.some((record) => record.group === 'product' && record.fields.sku.value === 'K1'));
  for (const item of result.evidence) assert.equal(item.artifactRef, artifact.id);
});

test('only allowlisted response headers are kept; cookies and auth headers never reach the artifact', async () => {
  const headers = { 'content-type': 'text/html', etag: '"v1"', 'set-cookie': 'sid=secret', authorization: 'Bearer x', 'x-internal': 'y' };
  const { artifacts, result } = await run(site({ '/p': page(200, PRODUCT, headers) }));
  assert.deepEqual(Object.keys(artifacts[0].artifact.headers).sort(), ['content-type', 'etag']);
  assert.doesNotMatch(JSON.stringify(result), /sid=secret|Bearer x/);
});

test('restricted statuses are final: no extraction and no fallback', async () => {
  for (const [status, code] of [[401, 'AUTHORIZATION_REQUIRED'], [403, 'SITE_ACCESS_DENIED'], [451, 'LEGALLY_UNAVAILABLE']]) {
    const { result, artifacts, calls } = await run(site({ '/p': page(status, PRODUCT) }));
    assert.equal(result.outcome, 'restricted', String(status));
    assert.equal(legacy(result), code);
    assert.equal(result.records.length, 0);
    assert.equal(artifacts.length, 0);
    assert.equal(calls.filter((call) => call.path === '/p').length, 1, 'never retried');
  }
});

test('a challenge page served with HTTP 200 is not treated as a successful extraction', async () => {
  const challenge = '<html><head><title>Just a moment...</title></head><body>Checking your browser before accessing. cf-chl</body></html>';
  for (const response of [page(200, challenge), page(200, PRODUCT, undefined, { challenge: true })]) {
    const { result, artifacts } = await run(site({ '/p': response }));
    assert.equal(result.outcome, 'restricted');
    assert.equal(legacy(result), 'BOT_CHALLENGE');
    assert.equal(result.records.length, 0);
    assert.equal(artifacts.length, 0);
  }
});

test('missing, gone, client errors and empty bodies have explicit outcomes', async () => {
  const cases = [[page(404, 'nf'), 'failed', 'RESOURCE_NOT_FOUND'], [page(410, 'gone'), 'failed', 'RESOURCE_GONE'],
    [page(418, 'teapot'), 'failed', 'HTTP_CLIENT_ERROR'], [page(204, ''), 'unsupported', 'UNSUPPORTED_CONTENT'],
    [page(200, ''), 'unsupported', 'UNSUPPORTED_CONTENT']];
  for (const [response, outcome, code] of cases) {
    const { result } = await run(site({ '/p': response }));
    assert.deepEqual([result.outcome, legacy(result)], [outcome, code], `${response.status}`);
  }
});

test('5xx and egress timeouts retry a bounded number of times', async () => {
  const flaky = site({ '/p': (_url, _signal, calls) => (calls.filter((call) => call.path === '/p').length < 3 ? page(502, 'bad gateway') : page(200, PRODUCT)) });
  assert.equal((await run(flaky)).result.outcome, 'success');
  const down = site({ '/p': page(500, 'down') });
  const failed = await run(down);
  assert.deepEqual([failed.result.outcome, legacy(failed.result)], ['failed', 'UPSTREAM_UNAVAILABLE']);
  assert.equal(failed.calls.filter((call) => call.path === '/p').length, 3, 'one try plus two retries');
  let timeouts = 0;
  const slow = site({ '/p': () => { if (timeouts++ < 2) throw new CrawlPolicyError('UPSTREAM_TIMEOUT'); return page(200, PRODUCT); } });
  assert.equal((await run(slow)).result.outcome, 'success');
  const advisedTooLong = await run(site({ '/p': page(503, 'busy', undefined, { retryAfter: '3600' }) }));
  assert.equal(advisedTooLong.calls.filter((call) => call.path === '/p').length, 1, 'a Retry-After beyond the limit is not waited for');
});

test('429 honours a bounded Retry-After and gives up beyond it', async () => {
  let count = 0;
  const once = site({ '/p': () => (count++ === 0 ? page(429, '', undefined, { retryAfter: '0' }) : page(200, PRODUCT)) });
  assert.equal((await run(once)).result.outcome, 'success');
  const long = await run(site({ '/p': page(429, '', undefined, { retryAfter: '3600' }) }));
  assert.deepEqual([long.result.outcome, legacy(long.result)], ['failed', 'SITE_RATE_LIMITED']);
  assert.equal(long.calls.filter((call) => call.path === '/p').length, 1);
  const always = await run(site({ '/p': page(429, '', undefined, { retryAfter: '0' }) }));
  assert.equal(always.calls.filter((call) => call.path === '/p').length, 3);
});

test('redirects are followed hop by hop, each destination classified and checked again', async () => {
  const ok = await run(site({ '/p': page(301, '', {}, { location: '/q' }) }));
  assert.equal(ok.result.outcome, 'success');
  assert.deepEqual(ok.artifacts[0].artifact.redirects, [{ from: `${base}/p`, to: `${base}/q`, status: 301 }]);
  assert.equal(ok.artifacts[0].artifact.finalUrl, `${base}/q`);

  const social = await run(site({ '/p': page(302, '', {}, { location: 'https://x.com/someone' }) }));
  assert.deepEqual([social.result.outcome, legacy(social.result)], ['unsupported', 'CONNECTOR_UNAVAILABLE']);
  assert.equal(social.calls.some((call) => call.url.startsWith('https://x.com')), false, 'the social host is never requested');

  for (const location of ['javascript:alert(1)', 'https://user:pw@shop.example/q', 'file:///etc/passwd']) {
    const unsafe = await run(site({ '/p': page(302, '', {}, { location }) }));
    assert.deepEqual([unsafe.result.outcome, legacy(unsafe.result)], ['restricted', 'UNSAFE_DESTINATION'], location);
  }
  const loop = await run(site({ '/p': page(302, '', {}, { location: '/p' }) }));
  assert.deepEqual([loop.result.outcome, legacy(loop.result)], ['failed', 'REDIRECT_LIMIT']);
  const noLocation = await run(site({ '/p': page(302, '', {}) }));
  assert.equal(legacy(noLocation.result), 'REDIRECT_WITHOUT_LOCATION');
});

test('a redirect to another origin checks that origin\'s robots.txt first', async () => {
  const fixture = site({ '/p': page(302, '', {}, { location: 'https://other.example/item' }),
    'https://other.example/robots.txt': page(200, 'User-agent: *\nDisallow: /item', { 'content-type': 'text/plain' }) });
  const { result, calls } = await run(fixture);
  assert.deepEqual([result.outcome, legacy(result)], ['restricted', 'ROBOTS_DENIED']);
  assert.equal(calls.some((call) => call.url === 'https://other.example/item'), false);
});

test('robots.txt is honoured; an unreadable robots.txt stops the run', async () => {
  const denied = await run(site({ '/robots.txt': page(200, 'User-agent: *\nDisallow: /p', { 'content-type': 'text/plain' }) }));
  assert.deepEqual([denied.result.outcome, legacy(denied.result)], ['restricted', 'ROBOTS_DENIED']);
  assert.deepEqual(denied.calls.map((call) => call.path), ['/robots.txt']);
  const unreadable = await run(site({ '/robots.txt': page(403, 'no') }));
  assert.deepEqual([unreadable.result.outcome, legacy(unreadable.result)], ['restricted', 'ROBOTS_UNAVAILABLE']);
});

test('the byte budget is shared across the redirect and retry chain', async () => {
  const filler = 'x'.repeat(300 * 1024);
  const fixture = site({ '/p': page(302, filler, {}, { location: '/q' }), '/q': page(302, filler, {}, { location: '/r' }) });
  const admin = { ...adminBudget, maxResponseBytes: 512 * 1024 };
  const { calls, result } = await run(fixture, { admin });
  const pages = calls.filter((call) => call.path !== '/robots.txt');
  assert.equal(pages[0].maxBytes, 512 * 1024);
  assert.equal(pages[1].maxBytes, 512 * 1024 - filler.length);
  assert.equal(pages.length, 2, 'the third hop has too little budget left to be requested');
  assert.deepEqual([result.outcome, legacy(result)], ['failed', 'CONTENT_TOO_LARGE']);
});

test('the request budget bounds the whole chain', async () => {
  const fixture = site({ '/p': page(500, 'down') });
  const { calls, result } = await run(fixture, { admin: { ...adminBudget, maxRequests: 2 } });
  assert.equal(calls.length, 2);
  assert.equal(result.outcome, 'failed');
});

test('declared and sniffed content types, and non-UTF-8 encodings, are decoded before extraction', async () => {
  const sjis = Buffer.concat([Buffer.from('<html><head><title>'), Buffer.from([0x93, 0xfa, 0x96, 0x7b]), Buffer.from('</title></head><body><h1>x</h1></body></html>')]);
  const decoded = await run(site({ '/p': page(200, sjis, { 'content-type': 'text/html; charset=Shift_JIS' }) }));
  assert.equal(decoded.artifacts[0].artifact.content.includes('日本'), true);
  assert.equal(decoded.artifacts[0].artifact.charset, 'shift_jis');
  const latin = Buffer.from([...Buffer.from('<meta charset="windows-1252"><title>caf'), 0xe9, ...Buffer.from('</title>')]);
  const meta = await run(site({ '/p': page(200, latin, { 'content-type': 'text/html' }) }));
  assert.equal(meta.artifacts[0].artifact.content.includes('café'), true);
  assert.equal(meta.artifacts[0].artifact.charsetSource, 'meta');

  const pdf = await run(site({ '/p': page(200, Buffer.from('%PDF-1.7\n...'), { 'content-type': 'text/html' }) }));
  assert.equal(pdf.result.outcome, 'unsupported');
  assert.equal(pdf.artifacts[0].artifact.mediaType, 'application/pdf');
  assert.equal(pdf.artifacts[0].artifact.content, '');
  const sniffed = await run(site({ '/p': page(200, PRODUCT, { 'content-type': 'application/octet-stream' }) }));
  assert.equal(sniffed.result.outcome, 'success');
  assert.ok(sniffed.result.warnings.some((warning) => warning.code === 'CONTENT_TYPE_SNIFFED'));
});

test('cancellation during acquisition stops the run and publishes nothing', async () => {
  const controller = new AbortController();
  const fixture = site({ '/p': (_url, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    setTimeout(() => controller.abort(new Error('user cancelled')), 5);
  }) });
  const { result, artifacts } = await run(fixture, { signal: controller.signal });
  assert.equal(result.outcome, 'cancelled');
  assert.equal(result.records.length, 0);
  assert.equal(artifacts.length, 0);
});

test('an egress policy refusal (private address) is restricted and not retried', async () => {
  const fixture = site({ '/p': () => { throw new CrawlPolicyError('UNSAFE_DESTINATION'); } });
  const { result, calls } = await run(fixture);
  assert.deepEqual([result.outcome, legacy(result)], ['restricted', 'UNSAFE_DESTINATION']);
  assert.equal(calls.filter((call) => call.path === '/p').length, 1);
});
