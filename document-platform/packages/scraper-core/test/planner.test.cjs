const assert = require('node:assert/strict');
const test = require('node:test');
const { EngineRegistry, planExtraction, executePlan, resolveBudget, extractionResultSchema } = require('../dist');
const { adminBudget, crawlRequest, fakeEngine, job, policy } = require('./helpers.cjs');

const planning = (registry, overrides = {}) => ({ registry, job: job(), policy: policy(), adminBudget: adminBudget(), ...overrides });

test('a supported target selects an eligible engine and records why', async () => {
  const engine = fakeEngine();
  const plan = await planExtraction(crawlRequest('https://shop.example/products/a'), planning(new EngineRegistry().register(engine)));
  assert.equal(plan.status, 'ready');
  assert.equal(plan.engineId, 'fake-crawler');
  assert.deepEqual(plan.requiredCapabilities.sort(), ['http-acquisition', 'link-discovery', 'static-html-extraction']);
  assert.match(plan.selectionReason, /fake-crawler is the first registered eligible engine.*ecommerce-product targets in crawl mode/);
  assert.equal(plan.classification.type, 'ecommerce-product');
  assert.equal(engine.calls.execute, 0, 'planning never executes');
});

test('restricted and unsupported targets are refused before any engine runs', async () => {
  const engine = fakeEngine();
  const registry = new EngineRegistry().register(engine);
  const social = await planExtraction(crawlRequest('https://x.com/someone'), planning(registry));
  assert.equal(social.status, 'rejected');
  assert.equal(social.error.code, 'CONNECTOR_UNAVAILABLE', 'a generic crawler is never a fallback for a social target');
  assert.equal(social.error.legacyCode, 'CONNECTOR_UNAVAILABLE');
  assert.equal(social.error.retryable, false);
  assert.equal(social.outcome, 'unsupported');
  assert.deepEqual(social.missingCapabilities, ['social-extraction']);
  const blocked = await planExtraction(crawlRequest('https://x.com/someone'), planning(registry, { policy: policy({ blockedPlatforms: ['x'] }) }));
  assert.equal(blocked.error.code, 'POLICY_RESTRICTED');
  assert.equal(blocked.error.legacyCode, 'TARGET_RESTRICTED');
  assert.equal(blocked.outcome, 'restricted');
  const notAccepted = await planExtraction(crawlRequest(), planning(registry, { policy: policy({ acceptedVersion: null }) }));
  assert.equal(notAccepted.error.code, 'POLICY_RESTRICTED');
  const document = await planExtraction({ contractVersion: 1, mode: 'crawl', targets: [{ kind: 'document', artifactId: '3f1d2c4b-1a2b-4c3d-8e9f-0a1b2c3d4e5f' }] }, planning(registry));
  assert.equal(document.error.code, 'UNSUPPORTED_TARGET');
  assert.equal(document.outcome, 'unsupported');
  const bulk = await planExtraction(crawlRequest('https://a.example/', { targets: [{ kind: 'url', url: 'https://a.example/' }, { kind: 'url', url: 'https://b.example/' }] }), planning(registry));
  assert.equal(bulk.error.code, 'UNSUPPORTED_TARGET');
  assert.equal(engine.calls.execute, 0);
  assert.equal(engine.calls.supports, 0, 'a refused target never reaches engine selection');
});

test('missing capabilities are reported by name', async () => {
  const registry = new EngineRegistry().register(fakeEngine());
  const scroll = await planExtraction(crawlRequest('https://a.example/', { pagination: { strategy: 'infinite-scroll' } }), planning(registry));
  assert.equal(scroll.error.code, 'CAPABILITY_UNAVAILABLE');
  assert.deepEqual(scroll.missingCapabilities.sort(), ['dynamic-rendering', 'infinite-scroll']);
  const session = await planExtraction(crawlRequest('https://a.example/', { session: { sessionRef: '3f1d2c4b-1a2b-4c3d-8e9f-0a1b2c3d4e5f' } }), planning(registry));
  assert.deepEqual(session.missingCapabilities, ['authorized-session']);
  const jsonPath = await planExtraction(crawlRequest('https://a.example/', { schema: { id: 's1', version: 1, fields: [
    { key: 'price', type: 'currency', source: { kind: 'json-path', path: '$.price' } }] } }), planning(registry));
  assert.deepEqual(jsonPath.missingCapabilities, ['structured-data-extraction']);
});

test('disabled, unavailable, excluded and unsuitable engines are never selected', async () => {
  const off = await planExtraction(crawlRequest(), planning(new EngineRegistry({ disabled: ['fake-crawler'] }).register(fakeEngine())));
  assert.equal(off.error.code, 'CAPABILITY_UNAVAILABLE');
  const unconfigured = await planExtraction(crawlRequest(), planning(new EngineRegistry().register(fakeEngine({ available: () => false }))));
  assert.equal(unconfigured.error.code, 'CAPABILITY_UNAVAILABLE');
  const registry = new EngineRegistry().register(fakeEngine()).register(fakeEngine({ definition: { id: 'second-crawler' } }));
  const excluded = await planExtraction(crawlRequest('https://a.example/', { enginePreferences: { excluded: ['fake-crawler'] } }), planning(registry));
  assert.equal(excluded.engineId, 'second-crawler');
  const preferred = await planExtraction(crawlRequest('https://a.example/', { enginePreferences: { preferred: ['second-crawler'] } }), planning(registry));
  assert.equal(preferred.engineId, 'second-crawler');
  assert.match(preferred.selectionReason, /requested and eligible/);
  const unknownPreference = await planExtraction(crawlRequest('https://a.example/', { enginePreferences: { preferred: ['playwright-browser'] } }), planning(registry));
  assert.equal(unknownPreference.engineId, 'fake-crawler', 'an unregistered preference cannot be selected');
  const wrongFields = await planExtraction(crawlRequest('https://a.example/', { schema: { id: 's1', version: 1, fields: [
    { key: 'price', type: 'currency', source: { kind: 'css', selector: '.price' } }] } }), planning(registry));
  assert.equal(wrongFields.error.code, 'ENGINE_UNAVAILABLE');
  const extractMode = await planExtraction(crawlRequest('https://a.example/', { mode: 'extract' }), planning(registry));
  assert.equal(extractMode.error.code, 'ENGINE_UNAVAILABLE', 'no registered engine supports extract mode yet');
});

test('invalid requests and identity injection are rejected with field-level warnings', async () => {
  const registry = new EngineRegistry().register(fakeEngine());
  const injected = await planExtraction({ ...crawlRequest(), orgId: 'org-b' }, planning(registry));
  assert.equal(injected.error.code, 'INVALID_REQUEST');
  assert.ok(injected.warnings.some((warning) => warning.code === 'INVALID_FIELD'));
  const bad = await planExtraction(crawlRequest('http://user:pw@a.example/'), planning(registry));
  assert.equal(bad.error.code, 'INVALID_REQUEST');
  assert.match(bad.warnings[0].message, /targets\.0\.url/);
  await assert.rejects(planExtraction(crawlRequest(), planning(registry, { job: { orgId: '' } })), 'the server context is validated too');
});

test('budgets: requests can only narrow administrator limits', async () => {
  const { budget, warnings } = resolveBudget(adminBudget(), { maxPages: 5, maxRequests: 500, perHostDelayMs: 5000, maxResponseBytes: 2048 });
  assert.equal(budget.maxPages, 5);
  assert.equal(budget.maxRequests, 55, 'a larger request is not applied');
  assert.equal(budget.perHostDelayMs, 5000, 'a slower host rate is stricter, so it applies');
  assert.equal(budget.maxResponseBytes, 2048);
  assert.deepEqual(warnings.map((warning) => warning.code), ['BUDGET_CLAMPED']);
  assert.equal(resolveBudget(adminBudget(), { perHostDelayMs: 0 }).budget.perHostDelayMs, 1000, 'a faster host rate is ignored');
  assert.throws(() => resolveBudget({ ...adminBudget(), maxPages: 0 }), 'administrator limits are validated');
  const plan = await planExtraction(crawlRequest('https://a.example/', { budget: { maxPages: 500 }, pagination: { strategy: 'links', maxPages: 3 } }),
    planning(new EngineRegistry().register(fakeEngine())));
  assert.equal(plan.budget.maxPages, 3);
  assert.ok(plan.warnings.some((warning) => warning.code === 'BUDGET_CLAMPED'));
});

test('executePlan runs the engine with the effective budget and returns a valid, redacted result', async () => {
  const engine = fakeEngine();
  const registry = new EngineRegistry().register(engine);
  const plan = await planExtraction(crawlRequest('https://a.example/?q=1&access_token=abc123', { budget: { maxPages: 2 } }), planning(registry));
  const result = await executePlan(plan, registry, job(), policy(), new AbortController().signal);
  assert.doesNotThrow(() => extractionResultSchema.parse(result));
  assert.equal(result.outcome, 'success');
  assert.equal(engine.calls.lastContext.budget.maxPages, 2);
  assert.equal(engine.calls.lastContext.job.orgId, 'org-a', 'tenant comes from the server context');
  assert.ok(engine.calls.lastContext.deadline > Date.now());
  assert.equal(result.diagnostics.engineId, 'fake-crawler');
  assert.equal(result.diagnostics.target, 'https://a.example/?q=1&access_token=REDACTED');
  assert.equal(result.diagnostics.correlationId, 'corr-1');
});

test('executePlan classifies engine failures, cancellation, deadlines and bad evidence safely', async () => {
  const run = async (overrides, signal = new AbortController().signal, budget) => {
    const registry = new EngineRegistry().register(fakeEngine(overrides));
    const plan = await planExtraction(crawlRequest('https://a.example/', budget && { budget }), planning(registry));
    return executePlan(plan, registry, job(), policy(), signal);
  };
  const thrown = await run({ execute: async () => { throw new Error('ECONNREFUSED 10.0.0.5:5432 password=hunter2'); } });
  assert.equal(thrown.errors[0].code, 'INTERNAL_ERROR');
  assert.doesNotMatch(JSON.stringify(thrown), /hunter2|10\.0\.0\.5|ECONNREFUSED/);

  const controller = new AbortController();
  const cancelled = await run({ execute: async (_request, context) => {
    controller.abort();
    context.signal.throwIfAborted();
  } }, controller.signal);
  assert.equal(cancelled.outcome, 'cancelled');
  assert.equal(cancelled.errors[0].code, 'CANCELLED');
  assert.equal(cancelled.errors[0].retryable, false);

  const slow = await run({ execute: (_request, context) => new Promise((_resolve, reject) => {
    context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true });
  }) }, undefined, { maxDurationMs: 1000 });
  assert.equal(slow.errors[0].code, 'REQUEST_TIMEOUT');

  const callerTimeout = await run({ execute: () => new Promise(() => {}) }, AbortSignal.timeout(50));
  assert.equal(callerTimeout.errors[0].code, 'REQUEST_TIMEOUT', 'a job timeout is a timeout, not a cancellation');
  assert.equal(callerTimeout.errors[0].legacyCode, 'CRAWL_TIMEOUT');
  assert.equal(callerTimeout.outcome, 'failed');

  const ignoresSignal = await run({ execute: () => new Promise(() => {}) }, undefined, { maxDurationMs: 1000 });
  assert.equal(ignoresSignal.errors[0].code, 'REQUEST_TIMEOUT', 'the deadline holds even if an engine ignores its signal');

  const mislinked = await run({ execute: async () => ({
    engineId: 'fake-crawler', engineVersion: '1.0.0', outcome: 'success',
    records: [{ id: 'r1', fields: { title: { value: 'A', status: 'observed', evidenceIds: ['r2#title'] } } }],
    evidence: [{ id: 'r2#title', recordId: 'r2', field: 'title', status: 'observed', engineId: 'fake-crawler', engineVersion: '1.0.0', method: 'html-css', artifactRef: null }],
    warnings: [], errors: [], usage: { requests: 1, bytes: 1, pages: 1, redirects: 0, durationMs: 1 },
  }) });
  assert.equal(mislinked.errors[0].code, 'INTERNAL_ERROR', 'evidence pointing at another record is refused');
  assert.deepEqual(mislinked.records, []);

  const registry = new EngineRegistry({ disabled: ['fake-crawler'] }).register(fakeEngine());
  const plan = await planExtraction(crawlRequest(), planning(new EngineRegistry().register(fakeEngine())));
  const disabledAtRun = await executePlan(plan, registry, job(), policy(), new AbortController().signal);
  assert.equal(disabledAtRun.errors[0].code, 'ENGINE_UNAVAILABLE');
});

test('social targets go only to a connector that declares social-extraction and supports the platform', async () => {
  const generic = fakeEngine();
  const connector = fakeEngine({ definition: { id: 'test-connector', capabilities: ['social-extraction', 'source-evidence'], targetKinds: ['url', 'social'] },
    supports: { supported: true, reason: 'test connector for x' } });
  const registry = new EngineRegistry().register(generic).register(connector);
  const plan = await planExtraction(crawlRequest('https://x.com/someone', { enginePreferences: { preferred: ['fake-crawler'] } }), planning(registry));
  assert.equal(plan.status, 'ready');
  assert.equal(plan.engineId, 'test-connector', 'even a preferred generic engine is never chosen for a social target');
  assert.deepEqual(plan.requiredCapabilities, ['social-extraction']);
  assert.equal(generic.calls.supports, 0);
  const declined = fakeEngine({ definition: { id: 'other-connector', capabilities: ['social-extraction'], targetKinds: ['url', 'social'] },
    supports: { supported: false, reason: 'another platform' } });
  const none = await planExtraction(crawlRequest('https://x.com/someone'), planning(new EngineRegistry().register(generic).register(declined)));
  assert.equal(none.error.code, 'CONNECTOR_UNAVAILABLE');
  const web = await planExtraction(crawlRequest(), planning(new EngineRegistry().register(generic).register(connector)));
  assert.equal(web.engineId, 'fake-crawler', 'a connector without web capabilities is not chosen for a web page');
});

test('the end of executePlan revokes the engine\'s network capability, even for an engine that ignores its signal', async () => {
  const { executionScoped } = require('../dist');
  const started = [];
  let late;
  let retained;
  const engine = fakeEngine({ execute: (request, context) => {
    // Ignores context.signal entirely and keeps "fetching" until something stops it.
    const fetchPage = executionScoped(context.signal, async (signal, n) => {
      started.push(n);
      await new Promise((resolve) => setTimeout(resolve, 15));
      return n;
    });
    retained = fetchPage;
    (async () => {
      for (let n = 0; ; n++) {
        try { late = await fetchPage(undefined, n); } catch { break; }
      }
    })();
    return new Promise(() => {});
  } });
  const registry = new EngineRegistry().register(engine);
  const plan = await planExtraction(crawlRequest(), planning(registry));
  const caller = new AbortController();
  setTimeout(() => caller.abort(), 80);
  const result = await executePlan(plan, registry, job(), policy(), caller.signal);
  assert.equal(result.errors[0].code, 'CANCELLED');
  const startedAtReturn = started.length;
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.ok(startedAtReturn > 0);
  assert.equal(started.length, startedAtReturn, 'no operation starts after executePlan returned');
  await assert.rejects(retained(undefined, 99), { name: 'AbortError' });
  assert.equal(started.includes(99), false);
  assert.notEqual(late, startedAtReturn - 1, 'the operation in flight at the abort delivers no result');

  // A successful run also ends with the capability revoked.
  let kept;
  const finished = fakeEngine();
  const wrapped = finished.execute.bind(finished);
  finished.execute = async (request, context) => { kept = executionScoped(context.signal, async () => 'fetched'); return wrapped(request, context); };
  const okRegistry = new EngineRegistry().register(finished);
  const okPlan = await planExtraction(crawlRequest(), planning(okRegistry));
  assert.equal((await executePlan(okPlan, okRegistry, job(), policy(), new AbortController().signal)).outcome, 'success');
  await assert.rejects(kept(undefined), { name: 'AbortError' });
});
