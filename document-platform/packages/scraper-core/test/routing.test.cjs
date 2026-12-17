// Phase 03C (SD-039): acquisition modes and the single HTTP-to-browser escalation.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const { EngineRegistry, planExtraction, executePlan, extractionResultSchema, evidenceId } = require('../dist');
const { adminBudget, job, policy } = require('./helpers.cjs');

const planning = (registry, overrides = {}) => ({ registry, job: job(), policy: policy(), adminBudget: adminBudget(), ...overrides });
const URL_A = 'https://shop.example/products/a';
const PRICE_SCHEMA = { id: 's1', version: 1, fields: [{ key: 'price', type: 'text', required: true, source: { kind: 'css', selector: '.price' } }] };
const request = (overrides = {}) => ({ contractVersion: 1, mode: 'extract', targets: [{ kind: 'url', url: URL_A }], schema: PRICE_SCHEMA, ...overrides });

function artifact(engineId, content) {
  return {
    id: `artifact:${engineId}`, requestedUrl: URL_A, finalUrl: URL_A, status: 200, headers: { 'content-type': 'text/html' },
    mediaType: 'text/html', contentKind: 'html', charset: 'utf-8', charsetSource: 'header', retrievedAt: '2026-12-17T00:00:00.000Z',
    byteLength: Buffer.byteLength(content), content, contentHash: `sha256:${crypto.createHash('sha256').update(content).digest('hex')}`,
    acquisitionEngineId: engineId, acquisitionEngineVersion: '1.0.0', redirects: [], policyDecision: 'allowed',
  };
}

function acquisition(id, capabilities, content, overrides = {}) {
  const calls = { acquire: 0, contexts: [] };
  return {
    calls,
    definition: { id, version: '1.0.0', description: id, stage: 'acquisition', capabilities, targetKinds: ['url'], modes: ['extract', 'preview'], fields: [] },
    available: () => true,
    async supports() { return { supported: true, reason: id }; },
    async healthCheck() { return { status: 'healthy', checkedAt: new Date().toISOString() }; },
    async acquire(target, context) {
      calls.acquire++;
      calls.contexts.push(context);
      if (overrides.acquire) return overrides.acquire(target, context);
      return { outcome: 'success', artifact: artifact(id, content), errors: [], warnings: [],
        usage: { requests: 1, bytes: content.length, pages: 1, redirects: 0, durationMs: 1 } };
    },
  };
}

const staticEngine = (content = '<div id="app"></div>', overrides) => acquisition('fake-http', ['http-acquisition', 'source-evidence'], content, overrides);
const browserEngine = (content = '<span class="price">9.99</span>', overrides) => acquisition('fake-browser',
  ['dynamic-rendering', 'headless-browser', 'javascript-execution', 'screenshot-capture', 'network-response-observation', 'source-evidence'],
  content, overrides);

/** Reads `.price` from the artifact; an empty app shell also reports the APP_SHELL signal. */
function priceExtractor() {
  const calls = { engines: [] };
  return {
    calls,
    definition: { id: 'fake-html', version: '1.0.0', description: 'price', stage: 'extraction', contentKinds: ['html'],
      capabilities: ['static-html-extraction'], targetKinds: ['url'], modes: ['extract', 'preview'], fields: [] },
    available: () => true,
    accepts: () => ({ supported: true, reason: 'html' }),
    async healthCheck() { return { status: 'healthy', checkedAt: new Date().toISOString() }; },
    async extract(page) {
      calls.engines.push(page.acquisitionEngineId);
      const match = /class="price">([^<]+)</.exec(page.content);
      const recordId = `fake-html:${page.acquisitionEngineId}`;
      const evidence = evidenceId(recordId, 'price');
      return {
        records: [{ id: recordId, group: 'custom', fields: { price: match
          ? { value: match[1], status: 'observed', evidenceIds: [evidence] } : { value: null, status: 'missing', evidenceIds: [evidence] } } }],
        evidence: [{ id: evidence, recordId, field: 'price', status: match ? 'observed' : 'missing', engineId: 'fake-html', engineVersion: '1.0.0',
          method: 'html-css', locator: '.price', artifactRef: page.id, contentHash: page.contentHash }],
        warnings: [],
        signals: page.content.includes('id="app"></div>') ? [{ code: 'APP_SHELL', detail: 'empty application root' }] : [],
      };
    },
  };
}

async function run(registry, body, signal = new AbortController().signal) {
  const plan = await planExtraction(body, planning(registry));
  if (plan.status !== 'ready') return { plan };
  const result = await executePlan(plan, registry, job(), policy(), signal);
  extractionResultSchema.parse(result);
  return { plan, result };
}

test('automatic mode keeps a complete static page and never starts the browser', async () => {
  const http = staticEngine('<span class="price">5.00</span>');
  const browser = browserEngine();
  const registry = new EngineRegistry().register(http).register(browser).register(priceExtractor());
  const { plan, result } = await run(registry, request());
  assert.deepEqual(plan.routing, { mode: 'auto', escalation: { engineId: 'fake-browser', engineVersion: '1.0.0' } });
  assert.equal(result.outcome, 'success');
  assert.equal(browser.calls.acquire, 0, 'no browser when static extraction is enough');
  assert.equal(result.routing.escalated, false);
  assert.match(result.routing.reason, /static page was enough/);
  assert.equal(result.records[0].fields.price.value, '5.00');
});

test('automatic mode escalates once when the static page is an app shell, and keeps both artifacts', async () => {
  const http = staticEngine();
  const browser = browserEngine();
  const extractor = priceExtractor();
  const registry = new EngineRegistry().register(http).register(browser).register(extractor);
  const { result } = await run(registry, request());
  assert.equal(http.calls.acquire, 1);
  assert.equal(browser.calls.acquire, 1);
  assert.deepEqual(extractor.calls.engines, ['fake-http', 'fake-browser']);
  assert.equal(result.outcome, 'success');
  assert.equal(result.records[0].fields.price.value, '9.99');
  assert.equal(result.diagnostics.engineId, 'fake-browser');
  assert.equal(result.routing.escalated, true);
  assert.deepEqual(result.routing.attempts.map((attempt) => [attempt.engineId, attempt.outcome, attempt.used]),
    [['fake-http', 'partial', false], ['fake-browser', 'success', true]]);
  assert.deepEqual(result.routing.attempts[0].missingRequiredFields, ['price']);
  assert.deepEqual(result.artifacts.map((summary) => summary.id), ['artifact:fake-browser', 'artifact:fake-http'], 'used artifact first');
  assert.equal(result.diagnostics.usage.requests, 2, 'both attempts are counted');
  assert.equal(browser.calls.contexts[0].request.schema.id, 's1', 'the engine receives the validated request');
  assert.ok(!result.warnings.some((warning) => warning.code === 'REQUIRED_FIELD_MISSING'));
});

test('a restricted or failed static attempt never escalates', async () => {
  for (const outcome of ['restricted', 'failed', 'unsupported']) {
    const http = staticEngine(undefined, { acquire: async () => ({ outcome, errors: [{ code: outcome === 'restricted' ? 'ROBOTS_RESTRICTED' : 'EXTRACTION_FAILED',
      message: 'stop', retryable: false }], warnings: [], usage: { requests: 1, bytes: 0, pages: 0, redirects: 0, durationMs: 1 } }) });
    const browser = browserEngine();
    const registry = new EngineRegistry().register(http).register(browser).register(priceExtractor());
    const { result } = await run(registry, request());
    assert.equal(result.outcome, outcome);
    assert.equal(browser.calls.acquire, 0, `no browser after a ${outcome} static attempt`);
    assert.equal(result.routing.escalated, false);
  }
});

test('static and browser modes never switch engine; browser mode without a browser is refused', async () => {
  const http = staticEngine();
  const browser = browserEngine();
  const registry = new EngineRegistry().register(http).register(browser).register(priceExtractor());
  const forced = await run(registry, request({ acquisition: 'static' }));
  assert.equal(forced.result.outcome, 'partial');
  assert.equal(browser.calls.acquire, 0, 'static mode never renders');
  assert.equal(forced.plan.routing.escalation, undefined);
  const rendered = await run(registry, request({ acquisition: 'browser' }));
  assert.equal(rendered.plan.engineId, 'fake-browser');
  assert.equal(rendered.result.outcome, 'success');
  assert.equal(http.calls.acquire, 1, 'browser mode does not fetch statically first');
  const noBrowser = await run(new EngineRegistry().register(staticEngine()).register(priceExtractor()), request({ acquisition: 'browser' }));
  assert.equal(noBrowser.plan.status, 'rejected');
  assert.equal(noBrowser.plan.error.code, 'CAPABILITY_UNAVAILABLE');
  assert.deepEqual(noBrowser.plan.missingCapabilities, ['dynamic-rendering'], 'no silent fallback to static');
  const excluded = await run(registry, request({ enginePreferences: { excluded: ['fake-browser'] } }));
  assert.equal(excluded.plan.routing.escalation, undefined, 'an excluded browser is never an escalation target');
});

test('browser settings route automatic mode to the browser, are refused in static mode and in crawls', async () => {
  const http = staticEngine();
  const browser = browserEngine();
  const registry = new EngineRegistry().register(http).register(browser).register(priceExtractor());
  const withSettings = await run(registry, request({ browser: { waitFor: '.price', screenshot: true } }));
  assert.equal(withSettings.plan.engineId, 'fake-browser');
  assert.ok(withSettings.plan.requiredCapabilities.includes('screenshot-capture'));
  assert.equal(http.calls.acquire, 0);
  const staticWithSettings = await planExtraction(request({ acquisition: 'static', browser: { waitFor: '.price' } }), planning(registry));
  assert.equal(staticWithSettings.error.code, 'INVALID_REQUEST');
  assert.equal(staticWithSettings.warnings[0].code, 'BROWSER_SETTINGS_NEED_BROWSER');
  const crawl = await planExtraction({ contractVersion: 1, mode: 'crawl', targets: [{ kind: 'url', url: URL_A }], acquisition: 'browser' }, planning(registry));
  assert.equal(crawl.error.code, 'CAPABILITY_UNAVAILABLE');
  assert.equal(crawl.warnings[0].code, 'BROWSER_CRAWL_NOT_AVAILABLE');
});

test('a rendered attempt that fails or adds nothing keeps the static result, with a warning', async () => {
  const failing = browserEngine(undefined, { acquire: async () => ({ outcome: 'failed', errors: [{ code: 'EXTRACTION_FAILED', legacyCode: 'BROWSER_CRASHED',
    message: 'crash', retryable: true }], warnings: [], usage: { requests: 3, bytes: 10, pages: 0, redirects: 0, durationMs: 1 } }) });
  let registry = new EngineRegistry().register(staticEngine()).register(failing).register(priceExtractor());
  let { result } = await run(registry, request());
  assert.equal(result.diagnostics.engineId, 'fake-http');
  assert.equal(result.outcome, 'partial');
  assert.ok(result.warnings.some((warning) => warning.code === 'BROWSER_ESCALATION_FAILED'));
  assert.equal(result.diagnostics.usage.requests, 4, 'the failed render still counts');
  const same = browserEngine('<div id="app"></div>');
  registry = new EngineRegistry().register(staticEngine()).register(same).register(priceExtractor());
  ({ result } = await run(registry, request()));
  assert.equal(result.diagnostics.engineId, 'fake-http');
  assert.ok(result.warnings.some((warning) => warning.code === 'BROWSER_ESCALATION_NO_GAIN'));
});

test('cancellation during the rendered attempt publishes nothing; too little time left skips escalation', async () => {
  const controller = new AbortController();
  const hanging = browserEngine(undefined, { acquire: (_target, context) => {
    setTimeout(() => controller.abort(), 20);
    return new Promise((_resolve, reject) => context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true }));
  } });
  const registry = new EngineRegistry().register(staticEngine()).register(hanging).register(priceExtractor());
  const { result } = await run(registry, request(), controller.signal);
  assert.equal(result.outcome, 'cancelled');
  assert.deepEqual(result.records, []);
  assert.deepEqual(result.artifacts, []);

  // Too little time left: no escalation at all.
  const browser = browserEngine();
  const tight = new EngineRegistry().register(staticEngine()).register(browser).register(priceExtractor());
  const plan = await planExtraction(request({ budget: { maxDurationMs: 10_000 } }), planning(tight));
  const quick = await executePlan(plan, tight, job(), policy(), new AbortController().signal);
  assert.equal(browser.calls.acquire, 0);
  assert.ok(quick.warnings.some((warning) => warning.code === 'BROWSER_ESCALATION_SKIPPED'));
  assert.equal(quick.outcome, 'partial');
});

test('a render that overruns its own deadline is stopped and the static result is kept', { timeout: 40_000 }, async () => {
  const hanging = browserEngine(undefined, { acquire: (_target, context) => new Promise((_resolve, reject) => {
    context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true });
  }) });
  const registry = new EngineRegistry().register(staticEngine()).register(hanging).register(priceExtractor());
  // 21 s for the job: the render gets 16 s (5 s are kept back for storing the result).
  const plan = await planExtraction(request({ budget: { maxDurationMs: 21_000 } }), planning(registry));
  const started = Date.now();
  const result = await executePlan(plan, registry, job(), policy(), new AbortController().signal);
  const took = Date.now() - started;
  assert.equal(hanging.calls.acquire, 1);
  assert.ok(took >= 15_000 && took < 20_000, `stopped at the render deadline (${took} ms)`);
  assert.equal(result.outcome, 'partial');
  assert.equal(result.diagnostics.engineId, 'fake-http');
  assert.ok(result.warnings.some((warning) => warning.code === 'BROWSER_ESCALATION_FAILED'));
  assert.deepEqual(result.routing.attempts.map((attempt) => attempt.outcome), ['partial', 'failed']);
});
