// Phase 03C end to end with real Chromium: the HTTP engine, the browser service (over HTTP),
// the real HTML and structured-data extractors, the planner and the pipeline. One synthetic
// internet serves both the static fetches and the browser (see browser-harness.cjs).
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { DEFAULT_ACCESS_POLICY, EngineRegistry, executePlan, planExtraction, extractionResultSchema } = require('@docconv/scraper-core');
const { HtmlDomEngine, StructuredDataEngine } = require('@docconv/scraper-engines');
const { HttpAcquisitionEngine } = require('../dist/scraper/http-engine');
const { BrowserAcquisitionEngine } = require('../dist/scraper/browser-engine');
const { minimizeRenderedHtml } = require('../dist/scraper/browser/minimize');
const { storedArtifact } = require('../dist/scraper/artifact-store');
const { loadDocument } = require('@docconv/scraper-engines');
const { createBrowserService } = require('../dist/scraper/browser/service');
const { CrawlPolicyError } = require('../dist/scraper/crawl');
const { PROVIDERS, requireBrowser, syntheticEgress, manager } = require('./browser-harness.cjs');

const TOKEN = 'pipeline-browser-token-0123456789';
const policy = { ...DEFAULT_ACCESS_POLICY, policyVersion: 'v1', acceptedVersion: 'v1' };
const budget = { maxPages: 1, maxRequests: 40, maxRedirects: 10, maxDurationMs: 90_000, maxResponseBytes: 2 * 1024 * 1024, maxConcurrency: 1, perHostDelayMs: 0 };
const PRICE = { id: 'price', version: 1, fields: [
  { key: 'name', type: 'text', required: true, source: { kind: 'css', selector: 'h1.name' } },
  { key: 'price', type: 'text', required: true, source: { kind: 'css', selector: '.price' } },
] };

const PAGES = {
  // A client-rendered product: an empty root that a script fills in after a short delay.
  'https://shop.example/app': { contentType: 'text/html', body: `<!doctype html><html><head><title>Shop</title>
    <script>window.__STATE__ = { sessionToken: "s3cr3t-session" };</script></head><body><div id="app"></div>
    <script src="https://shop.example/app.js"></script></body></html>` },
  'https://shop.example/app.js': { contentType: 'application/javascript', body: `setTimeout(function () {
    document.getElementById('app').innerHTML = '<h1 class="name">Kettle</h1><span class="price">$19.99</span>'
      + '<form><input type="hidden" name="csrf" value="tok-123"><input type="password" value="hunter2"></form>'
      + '<script type="application/ld+json">{"@type":"Product","name":"Kettle","csrfToken":"tok-456"}<\\/script>';
  }, 200);` },
  'https://shop.example/static': { contentType: 'text/html', body: '<!doctype html><title>Plain</title><h1 class="name">Mug</h1><span class="price">$5.00</span>' },
  // A server-rendered page with data an extractor reads and things a stored copy must not keep.
  'https://shop.example/lamp': { contentType: 'text/html', body: `<!doctype html><html><head><title>Lamp</title>
    <meta name="csrf-token" content="meta-tok-secret"><meta name="description" content="A desk lamp">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Lamp","sku":"L1",
      "offers":{"@type":"Offer","price":"12.50","priceCurrency":"USD"},"apiKey":"ld-secret"}</script>
    <script>window.__STATE__ = {"product":{"name":"Lamp","stock":7},"authToken":"state-secret"};</script>
    <script>window.__CFG__ = JSON.parse("{\\"region\\":\\"eu\\",\\"sessionId\\":\\"parse-secret\\"}");</script>
    <script>trackUser("tracking-code-secret"); document.write('x');</script>
    <script src="https://cdn.example/a.js?key=src-secret" integrity="sha384-abc" nonce="n0nce-secret"></script>
    <style>.price { color: red }</style></head>
    <body><h1 class="name">Lamp</h1><div><span class="price">$12.50</span></div>
    <form><input type="hidden" name="csrf" value="hidden-secret"><input type="password" value="pw-secret"><input name="q" value="tea"></form>
    <a href="/next" onclick="steal()">More</a></body></html>` },
  'https://deny.example/robots.txt': { contentType: 'text/plain', body: 'User-agent: *\nDisallow: /' },
  'https://deny.example/app': { contentType: 'text/html', body: '<div id="app"></div>' },
  // A challenge interstitial served as 200, shaped like an app shell a browser would otherwise render.
  'https://guard.example/app': { contentType: 'text/html', body: `<!doctype html><html><head><title>Just a moment...</title></head>
    <body><div id="app"></div><script src="https://guard.example/solve.js"></script></body></html>` },
  'https://guard.example/solve.js': { contentType: 'application/javascript', body: 'document.title = "PASSED";' },
};

async function setup(t, provider, executable) {
  const { egress, calls } = syntheticEgress(PAGES);
  const browsers = manager(provider, executable);
  t.after(() => browsers.shutdown());
  const server = createBrowserService({ token: TOKEN, manager: browsers, egress, headless: true, providerId: provider.id });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const serviceUrl = `http://127.0.0.1:${server.address().port}/render`;
  const renders = [];
  const reservations = [];
  const artifacts = [];
  const screenshots = [];
  const httpEngine = new HttpAcquisitionEngine({
    configured: true, probe: async () => true,
    fetchPage: async (url, signal, { maxBytes }) => {
      const result = await egress(url.href, maxBytes, signal);
      if (result.error) throw new CrawlPolicyError(result.error);
      return result.page;
    },
    onArtifact: (_jobId, artifact) => artifacts.push(artifact),
  });
  const browserEngine = new BrowserAcquisitionEngine({
    configured: true, probe: async () => true,
    reserve: async (url, _signal, orgId, _delay, bytes) => { reservations.push({ url: url.href, orgId, bytes }); },
    render: async (task, signal) => {
      renders.push(task.url);
      const response = await fetch(serviceUrl, { method: 'POST', body: JSON.stringify(task), signal,
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' } });
      if (!response.ok) throw new CrawlPolicyError('BROWSER_UNAVAILABLE');
      return response.json();
    },
    onArtifact: (_jobId, artifact) => artifacts.push(artifact),
    onScreenshot: (_jobId, artifactId, png) => screenshots.push({ artifactId, png }),
  });
  const registry = new EngineRegistry().register(httpEngine).register(browserEngine).register(new HtmlDomEngine()).register(new StructuredDataEngine());
  const extract = async (url, overrides = {}) => {
    const job = { orgId: 'org-a', roles: [], jobId: `job-${randomUUID()}`, correlationId: randomUUID(), requestedAt: new Date().toISOString() };
    const plan = await planExtraction({ contractVersion: 1, mode: 'extract', targets: [{ kind: 'url', url }], schema: PRICE, ...overrides },
      { registry, job, policy, adminBudget: budget });
    assert.equal(plan.status, 'ready', JSON.stringify(plan.error ?? {}));
    const result = await executePlan(plan, registry, job, policy, new AbortController().signal);
    extractionResultSchema.parse(result);
    return result;
  };
  return { extract, renders, reservations, artifacts, screenshots, calls };
}

const field = (result, key) => result.records.find((record) => record.group === 'custom' && record.fields[key]?.status !== 'missing')?.fields[key];

for (const provider of PROVIDERS) {
  test(`${provider.id}: a client-rendered page escalates once and is extracted from the rendered DOM`, { timeout: 90_000 }, async (t) => {
    const executable = requireBrowser(t);
    if (!executable) return;
    const env = await setup(t, provider, executable);
    const result = await env.extract('https://shop.example/app');
    assert.equal(result.outcome, 'success', JSON.stringify(result.warnings));
    assert.equal(field(result, 'name').value, 'Kettle');
    assert.equal(field(result, 'price').value, '$19.99');
    assert.equal(result.routing.escalated, true);
    assert.deepEqual(result.routing.attempts.map((attempt) => [attempt.engineId, attempt.used]), [['http-static', false], ['browser-chromium', true]]);
    assert.deepEqual(env.renders, ['https://shop.example/app'], 'one render');
    assert.equal(env.reservations.length, 1, 'bandwidth is reserved before the browser starts');
    assert.equal(env.reservations[0].orgId, 'org-a');
    // Both artifacts are listed, the rendered one first, and evidence points at it.
    const [rendered, original] = result.artifacts;
    assert.equal(rendered.acquisitionEngineId, 'browser-chromium');
    assert.equal(original.acquisitionEngineId, 'http-static');
    assert.ok(result.evidence.filter((item) => item.status !== 'missing').every((item) => item.artifactRef === rendered.id));
    assert.equal(rendered.rendering.provider, provider.id);
    assert.equal(rendered.rendering.readiness.ready, true);
    // The stored artifact is minimized.
    const stored = env.artifacts.find((artifact) => artifact.id === rendered.id).content;
    assert.doesNotMatch(stored, /s3cr3t-session|tok-123|hunter2|tok-456/, 'no session, CSRF or password values are kept');
    assert.doesNotMatch(stored, /<script(?![^>]*application\/ld\+json)/i, 'no executable script is kept');
    assert.match(stored, /"csrfToken":"\[redacted\]"/);
    // The serializer may write the dollar sign as a character reference; both decode to the same text.
    assert.match(stored, /<span class="price">(?:\$|&#x24;)19\.99<\/span>/);
  });

  test(`${provider.id}: a static page never starts the browser; a robots stop never escalates`, { timeout: 90_000 }, async (t) => {
    const executable = requireBrowser(t);
    if (!executable) return;
    const env = await setup(t, provider, executable);
    const plain = await env.extract('https://shop.example/static');
    assert.equal(plain.outcome, 'success');
    assert.equal(field(plain, 'price').value, '$5.00');
    assert.equal(plain.routing.escalated, false);
    const denied = await env.extract('https://deny.example/app');
    assert.equal(denied.outcome, 'restricted');
    assert.equal(denied.routing.escalated, false);
    assert.deepEqual(env.renders, [], 'the browser was never asked');
    assert.ok(!env.calls.includes('https://deny.example/app'), 'the disallowed page was never fetched');
  });

  test(`${provider.id}: a static page's stored copy keeps its evidence and nothing executable`, { timeout: 90_000 }, async (t) => {
    const executable = requireBrowser(t);
    if (!executable) return;
    const env = await setup(t, provider, executable);
    const result = await env.extract('https://shop.example/lamp', { acquisition: 'static' });
    assert.equal(result.outcome, 'success', JSON.stringify(result.warnings));
    assert.equal(field(result, 'name').value, 'Lamp');
    assert.equal(field(result, 'price').value, '$12.50');
    assert.ok(result.records.some((record) => record.group === 'embedded-json' && record.fields.name?.value === '__STATE__'),
      'embedded state is still extracted from the full source');
    assert.ok(result.records.some((record) => record.fields.sku?.value === 'L1'), 'JSON-LD is still extracted');
    assert.deepEqual(env.renders, []);
    const source = env.artifacts.find((artifact) => artifact.acquisitionEngineId === 'http-static');
    const stored = storedArtifact(source);
    // Identities: the source hash evidence cites, and the stored copy's own.
    assert.equal(stored.contentHash, source.contentHash);
    assert.equal(stored.byteLength, source.byteLength);
    assert.notEqual(stored.stored.contentHash, source.contentHash);
    assert.equal(stored.stored.byteLength, Buffer.byteLength(stored.content));
    assert.equal(stored.stored.minimization, 'in-place');
    for (const secret of ['meta-tok-secret', 'ld-secret', 'state-secret', 'parse-secret', 'tracking-code-secret', 'src-secret', 'n0nce-secret',
      'hidden-secret', 'pw-secret', 'steal()', 'color: red']) {
      assert.ok(!stored.content.includes(secret), `${secret} is not stored`);
    }
    assert.match(stored.content, /window\.__STATE__ = \{"product":\{"name":"Lamp","stock":7\},"authToken":"\[redacted\]"\};/);
    assert.match(stored.content, /window\.__CFG__ = \{"region":"eu","sessionId":"\[redacted\]"\};/);
    assert.match(stored.content, /"sku":"L1"/);
    assert.match(stored.content, /<meta name="description" content="A desk lamp">/);
    assert.match(stored.content, /<input name="q" value="tea">/);
    assert.equal(stored.stored.emptiedScripts, 2);
    // Every evidence locator finds the same element in the stored copy as in the source.
    const limits = { maxHtmlChars: 8_000_000, maxNodes: 250_000 };
    const before = loadDocument(source.content, source.finalUrl, limits).$;
    const after = loadDocument(stored.content, source.finalUrl, limits).$;
    const located = result.evidence.filter((item) => item.locator && item.artifactRef === source.id && item.status !== 'missing');
    assert.ok(located.length >= 5, `${located.length} located evidence items`);
    let checked = 0;
    for (const item of located) {
      let inSource;
      try {
        inSource = before(item.locator);
      } catch {
        continue; // A JSON path or meta name, not a CSS selector.
      }
      const inStored = after(item.locator);
      assert.equal(inStored.length, inSource.length, item.locator);
      if (inSource.length && inSource.first().is('script')) assert.notEqual(inStored.first().text().trim(), '', `${item.locator} keeps its data`);
      else assert.equal(inStored.first().text(), inSource.first().text(), item.locator);
      checked++;
    }
    assert.ok(checked >= 3, `${checked} CSS locators checked`);
    // Rendered snapshots are stored as read: they were minimized before extraction.
    const rendered = await env.extract('https://shop.example/app');
    const snapshot = env.artifacts.find((artifact) => artifact.id === rendered.artifacts[0].id);
    assert.equal(storedArtifact(snapshot), snapshot);
    const shell = env.artifacts.find((artifact) => artifact.id === rendered.artifacts[1].id);
    assert.doesNotMatch(storedArtifact(shell).content, /s3cr3t-session/, 'the escalated page\'s static shell is minimized too');
  });

  test(`${provider.id}: a challenge stops every mode; no escalation, switch or retry gets past it`, { timeout: 90_000 }, async (t) => {
    const executable = requireBrowser(t);
    if (!executable) return;
    const env = await setup(t, provider, executable);
    for (const acquisition of ['auto', 'auto', 'static']) {
      const result = await env.extract('https://guard.example/app', { acquisition });
      assert.deepEqual([result.outcome, result.routing.escalated], ['restricted', false], acquisition);
      assert.equal(result.records.length, 0);
    }
    assert.deepEqual(env.renders, [], 'automatic mode never starts the browser after a challenge, however often it is asked');
    // Browser mode asked for directly: the router hands Chromium an empty document, so nothing of it runs.
    const direct = await env.extract('https://guard.example/app', { acquisition: 'browser' });
    assert.deepEqual([direct.outcome, direct.routing.escalated, direct.routing.attempts.length], ['restricted', false, 1]);
    assert.equal(env.renders.length, 1);
    assert.ok(!env.calls.includes('https://guard.example/solve.js'), 'the challenge script was never fetched, let alone run');
    assert.deepEqual(env.screenshots, []);
    assert.ok(!env.artifacts.some((artifact) => artifact.acquisitionEngineId === 'browser-chromium'), 'nothing of a rendered challenge is kept');
  });

  test(`${provider.id}: browser mode renders directly and keeps an opt-in screenshot`, { timeout: 90_000 }, async (t) => {
    const executable = requireBrowser(t);
    if (!executable) return;
    const env = await setup(t, provider, executable);
    const result = await env.extract('https://shop.example/app', { acquisition: 'browser', browser: { waitFor: '.price', screenshot: true } });
    assert.equal(result.outcome, 'success');
    assert.equal(result.routing.escalated, false);
    assert.equal(result.routing.attempts.length, 1);
    assert.equal(result.artifacts[0].rendering.readiness.basis, 'selector');
    assert.equal(result.artifacts[0].rendering.screenshot, true);
    assert.equal(env.screenshots.length, 1);
    assert.deepEqual([...env.screenshots[0].png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'a PNG');
    assert.ok(!env.calls.some((url) => url === 'https://shop.example/app' && env.renders.length === 0));
    const without = await env.extract('https://shop.example/app', { acquisition: 'browser' });
    assert.equal(without.artifacts[0].rendering.screenshot, false, 'no screenshot unless asked');
    assert.equal(env.screenshots.length, 1);
  });
}

test('minimization removes code and credentials and keeps content', () => {
  const { html, report } = minimizeRenderedHtml(`<!doctype html><html><head>
    <meta name="csrf-token" content="meta-secret"><meta name="description" content="A kettle">
    <script>var apiKey = "js-secret";</script><style>.x{}</style>
    <script type="application/json" id="__NEXT_DATA__">{"props":{"sessionId":"abc","title":"Kettle"}}</script>
    <script type="application/ld+json">not json at all</script>
    <script type="application/json">{"a":"</script><script>alert(1)</script>"}</script></head>
    <body><div data-session-token="dt-secret" data-sku="K1" onclick="x()"><p>Kettle</p></div>
    <input type="hidden" name="nonce" value="hidden-secret"><input type="password" value="pw-secret"><input name="q" value="tea"></body></html>`,
  'https://shop.example/');
  for (const secret of ['meta-secret', 'js-secret', 'abc', 'dt-secret', 'hidden-secret', 'pw-secret']) assert.ok(!html.includes(secret), secret);
  assert.match(html, /<meta name="description" content="A kettle">/);
  assert.match(html, /"title":"Kettle"/);
  assert.match(html, /data-sku="K1"/);
  assert.match(html, /<input name="q" value="tea">/, 'ordinary values stay');
  assert.match(html, /<p>Kettle<\/p>/);
  assert.doesNotMatch(html, /onclick|<style|alert\(1\)/);
  assert.ok(report.removedScripts >= 2);
  assert.ok(report.clearedValues >= 4);
});
