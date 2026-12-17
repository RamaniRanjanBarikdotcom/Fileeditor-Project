// Phase 03F: the MASTER_PLAN §26 B5 browser fixtures not already covered by the security,
// actions and pipeline suites, with real Chromium on every provider (TEST_MATRIX maps all ten).
const assert = require('node:assert/strict');
const test = require('node:test');
const { renderPage } = require('../dist/scraper/browser/render');
const { BrowserAcquisitionEngine } = require('../dist/scraper/browser-engine');
const { PROVIDERS, requireBrowser, syntheticEgress, manager, task, meta } = require('./browser-harness.cjs');

const html = (body, title = 'Fixture') => ({ contentType: 'text/html', body: `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>` });

const PAGES = {
  // The placeholder carries the real element's class until the price arrives.
  'https://shop.example/skeleton': html(`<h1>Kettle</h1><span class="price skeleton">$0.00</span><script>
    setTimeout(() => { const p = document.querySelector('.price'); p.className = 'price'; p.textContent = '$19.99'; }, 600);</script>`),
  // A long-poll that never answers and a socket: global network idle would never come.
  'https://shop.example/live': html(`<div id="app"></div><script>
    fetch('/poll').catch(() => {}); try { new WebSocket('wss://shop.example/socket'); } catch (e) {}
    setTimeout(() => { document.getElementById('app').innerHTML = '<h1>Grinder</h1><span class="price">$45.00</span>'; }, 300);</script>`),
  'https://shop.example/poll': { contentType: 'application/json', body: '{}', delayMs: 60_000 },
  // A challenge page served as 200 without the egress flag: recognised by its content.
  'https://shop.example/guarded': html(`<p>Checking your browser</p><script>document.title = 'PASSED'; fetch('/challenge-solve');</script>`, 'Just a moment...'),
};

async function render(t, provider, url, options = {}) {
  const executable = requireBrowser(t);
  if (!executable) return null;
  const { egress, calls } = syntheticEgress(PAGES);
  const browsers = manager(provider, executable);
  t.after(() => browsers.shutdown());
  const started = Date.now();
  const result = await renderPage(browsers, egress, task(url, { options }), new AbortController().signal, meta(provider));
  return { result, calls, elapsed: Date.now() - started, browsers, egress };
}

for (const provider of PROVIDERS) {
  test(`${provider.id}: a skeleton sharing the real class is waited out and never kept`, { timeout: 90_000 }, async (t) => {
    for (const options of [{}, { waitFor: '.price' }]) {
      const run = await render(t, provider, 'https://shop.example/skeleton', options);
      if (!run) return;
      assert.equal(run.result.ok, true);
      assert.equal(run.result.rendering.readiness.ready, true, JSON.stringify(run.result.rendering.readiness));
      assert.equal(run.result.rendering.readiness.placeholderSeen, true);
      assert.match(run.result.html, /<span class="price">\$19\.99<\/span>/);
      assert.doesNotMatch(run.result.html, /\$0\.00|skeleton/);
    }
  });

  test(`${provider.id}: readiness completes beside a long-poll and a socket, without global network idle`, { timeout: 90_000 }, async (t) => {
    const run = await render(t, provider, 'https://shop.example/live');
    if (!run) return;
    assert.equal(run.result.ok, true);
    const { readiness } = run.result.rendering;
    assert.deepEqual([readiness.ready, readiness.basis], [true, 'settled'], JSON.stringify(readiness));
    assert.ok(readiness.waitedMs < 10_000, `settled in ${readiness.waitedMs} ms`);
    assert.match(run.result.html, /\$45\.00/);
    assert.ok(run.calls.includes('https://shop.example/poll'), 'the long-poll was really outstanding');
    assert.ok(run.result.rendering.network.webSockets >= 1);
  });

  test(`${provider.id}: a challenge page is recognised by its content, not run, and stops as restricted`, { timeout: 90_000 }, async (t) => {
    const run = await render(t, provider, 'https://shop.example/guarded');
    if (!run) return;
    assert.equal(run.result.ok, true);
    assert.equal(run.result.challenge, true);
    assert.doesNotMatch(run.result.html, /PASSED|Checking your browser/, 'the challenge page reached the browser empty');
    assert.ok(!run.calls.includes('https://shop.example/challenge-solve'), 'no challenge script ran');
    // Through the engine: restricted, and the pipeline never escalates or switches after it (routing.test.cjs).
    const engine = new BrowserAcquisitionEngine({ configured: true, probe: async () => true, reserve: async () => {},
      render: async (renderTask, signal) => renderPage(run.browsers, run.egress, renderTask, signal, meta(provider)) });
    const context = {
      job: { orgId: 'org-a', roles: [], jobId: 'j1', correlationId: '00000000-0000-4000-8000-000000000000', requestedAt: new Date().toISOString() },
      policy: { policyVersion: 'v1', acceptedVersion: 'v1', robots: 'respect', stopOnChallenge: true, stopOnAuthorizationRequired: true,
        connectorOnlyPlatforms: [], blockedPlatforms: [] },
      budget: { maxPages: 1, maxRequests: 40, maxRedirects: 5, maxDurationMs: 60_000, maxResponseBytes: 2 * 1024 * 1024, maxConcurrency: 1, perHostDelayMs: 0 },
      classification: { type: 'webpage', policy: 'allowed', reason: 'test' }, signal: new AbortController().signal, deadline: Date.now() + 60_000,
    };
    const outcome = await engine.acquire({ kind: 'url', url: 'https://shop.example/guarded' }, context);
    assert.equal(outcome.outcome, 'restricted', JSON.stringify(outcome).slice(0, 400));
    assert.equal(outcome.errors[0].code, 'CHALLENGE_DETECTED');
    assert.equal(outcome.artifact, undefined, 'nothing of a challenge page is kept');
  });
}
