const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const {
  EngineRegistry, planExtraction, executePlan, extractionResultSchema, evidenceId, pageArtifactSchema, parseExtractionRequest,
  extractionRequestSchema,
} = require('../dist');
const { adminBudget, fakeEngine, job, policy } = require('./helpers.cjs');

const planning = (registry, overrides = {}) => ({ registry, job: job(), policy: policy(), adminBudget: adminBudget(), ...overrides });
const extractRequest = (url = 'https://shop.example/products/a', overrides = {}) => ({
  contractVersion: 1, mode: 'extract', targets: [{ kind: 'url', url }], ...overrides,
});

function artifactFor(url, content = '<html><title>A</title></html>', overrides = {}) {
  return {
    id: 'artifact:1', requestedUrl: url, finalUrl: url, status: 200, headers: { 'content-type': 'text/html; charset=utf-8' },
    mediaType: 'text/html', contentKind: 'html', charset: 'utf-8', charsetSource: 'header', retrievedAt: '2026-12-17T00:00:00.000Z',
    byteLength: Buffer.byteLength(content), content, contentHash: `sha256:${crypto.createHash('sha256').update(content).digest('hex')}`,
    acquisitionEngineId: 'fake-http', acquisitionEngineVersion: '1.0.0', redirects: [], policyDecision: 'allowed', ...overrides,
  };
}

function fakeAcquisition(overrides = {}) {
  const calls = { acquire: 0 };
  return {
    calls,
    definition: { id: 'fake-http', version: '1.0.0', description: 'Test acquisition', stage: 'acquisition',
      capabilities: ['http-acquisition'], targetKinds: ['url'], modes: ['extract', 'preview'], fields: [], ...overrides.definition },
    available: () => true,
    async supports() { return { supported: true, reason: 'public http target' }; },
    async healthCheck() { return { status: 'healthy', checkedAt: new Date().toISOString() }; },
    async acquire(target, context) {
      calls.acquire++;
      calls.context = context;
      if (overrides.acquire) return overrides.acquire(target, context);
      return { outcome: 'success', artifact: artifactFor(target.url), errors: [], warnings: [],
        usage: { requests: 1, bytes: 30, pages: 1, redirects: 0, durationMs: 1 } };
    },
  };
}

function fakeExtractor(id, overrides = {}) {
  const calls = { extract: 0, artifacts: [] };
  return {
    calls,
    definition: { id, version: '1.0.0', description: 'Test extractor', stage: 'extraction', contentKinds: ['html'],
      capabilities: ['static-html-extraction'], targetKinds: ['url'], modes: ['extract', 'preview'], fields: [], ...overrides.definition },
    available: () => true,
    accepts: (artifact) => overrides.accepts?.(artifact) ?? ({ supported: artifact.contentKind === 'html', reason: 'html' }),
    async healthCheck() { return { status: 'healthy', checkedAt: new Date().toISOString() }; },
    async extract(artifact, request, context) {
      calls.extract++;
      calls.artifacts.push(artifact);
      if (overrides.extract) return overrides.extract(artifact, request, context);
      const recordId = `${id}:1`;
      const evidence = evidenceId(recordId, 'title');
      return {
        records: [{ id: recordId, group: 'custom', fields: { title: { value: 'A', status: 'observed', evidenceIds: [evidence] } } }],
        evidence: [{ id: evidence, recordId, field: 'title', status: 'observed', engineId: id, engineVersion: '1.0.0', method: 'html-css',
          locator: 'title', artifactRef: artifact.id, contentHash: artifact.contentHash }],
        warnings: [],
      };
    },
  };
}

test('extract mode plans one acquisition and every usable extractor; crawl mode keeps the complete engine', async () => {
  const acquisition = fakeAcquisition();
  const registry = new EngineRegistry().register(fakeEngine()).register(acquisition)
    .register(fakeExtractor('fake-html')).register(fakeExtractor('fake-structured', { definition: { capabilities: ['structured-data-extraction'] } }));
  const plan = await planExtraction(extractRequest(), planning(registry));
  assert.equal(plan.status, 'ready');
  assert.equal(plan.engineId, 'fake-http');
  assert.deepEqual(plan.pipeline.extractionEngines.map((engine) => engine.id), ['fake-html', 'fake-structured']);
  assert.match(plan.selectionReason, /fake-http acquires the page once; fake-html, fake-structured read it/);
  const crawl = await planExtraction({ contractVersion: 1, mode: 'crawl', targets: [{ kind: 'url', url: 'https://shop.example/' }] }, planning(registry));
  assert.equal(crawl.engineId, 'fake-crawler');
  assert.equal(crawl.pipeline, undefined);
  assert.equal(acquisition.calls.acquire, 0, 'planning never fetches');
});

test('a pipeline is not planned when extractors cannot cover the request, nor for connector targets', async () => {
  const registry = new EngineRegistry().register(fakeAcquisition()).register(fakeExtractor('fake-html'));
  const jsonPath = await planExtraction(extractRequest(undefined, { schema: { id: 's1', version: 1, fields: [
    { key: 'price', type: 'currency', source: { kind: 'json-path', path: '$.offers.price' } }] } }), planning(registry));
  assert.equal(jsonPath.status, 'rejected');
  assert.deepEqual(jsonPath.missingCapabilities, ['structured-data-extraction']);
  const social = await planExtraction(extractRequest('https://x.com/someone'), planning(registry));
  assert.equal(social.error.code, 'CONNECTOR_UNAVAILABLE', 'a static pipeline is never a fallback for a social target');
  const noExtractors = await planExtraction(extractRequest(), planning(new EngineRegistry().register(fakeAcquisition())));
  assert.equal(noExtractors.status, 'rejected');
  const excluded = await planExtraction(extractRequest(undefined, { enginePreferences: { excluded: ['fake-http'] } }), planning(registry));
  assert.equal(excluded.status, 'rejected');
});

test('the page is acquired once and every extractor reads the same artifact', async () => {
  const acquisition = fakeAcquisition();
  const html = fakeExtractor('fake-html');
  const structured = fakeExtractor('fake-structured', { definition: { capabilities: ['structured-data-extraction'] } });
  const registry = new EngineRegistry().register(acquisition).register(html).register(structured);
  const plan = await planExtraction(extractRequest(), planning(registry));
  const result = await executePlan(plan, registry, job(), policy(), new AbortController().signal);
  extractionResultSchema.parse(result);
  assert.equal(acquisition.calls.acquire, 1);
  assert.equal(html.calls.extract, 1);
  assert.equal(structured.calls.extract, 1);
  assert.equal(html.calls.artifacts[0], structured.calls.artifacts[0], "one artifact object is shared");
  assert.equal(html.calls.artifacts[0].contentHash, structured.calls.artifacts[0].contentHash);
  assert.equal(result.outcome, 'success');
  assert.equal(result.records.length, 2);
  assert.deepEqual(result.engines.map((engine) => `${engine.stage}:${engine.id}`), ['acquisition:fake-http', 'extraction:fake-html', 'extraction:fake-structured']);
  assert.equal(result.artifacts.length, 1);
  assert.equal('content' in result.artifacts[0], false, 'results never repeat the page content');
  assert.equal(result.rendering.assessment, 'static-complete');
  assert.equal(result.diagnostics.usage.requests, 1);
});

test('a restricted acquisition is final: no extractor runs and nothing falls back', async () => {
  const restricted = fakeAcquisition({ acquire: async () => ({ outcome: 'restricted', errors: [
    { code: 'AUTHORIZATION_REQUIRED', legacyCode: 'AUTHORIZATION_REQUIRED', message: 'Sign-in required.', retryable: false }],
  warnings: [], usage: { requests: 1, bytes: 0, pages: 0, redirects: 0, durationMs: 1 } }) });
  const html = fakeExtractor('fake-html');
  const crawler = fakeEngine({ definition: { modes: ['crawl', 'extract'] } });
  const registry = new EngineRegistry().register(restricted).register(html).register(crawler);
  const plan = await planExtraction(extractRequest(), planning(registry));
  const result = await executePlan(plan, registry, job(), policy(), new AbortController().signal);
  assert.equal(result.outcome, 'restricted');
  assert.equal(result.errors[0].code, 'AUTHORIZATION_REQUIRED');
  assert.equal(html.calls.extract, 0);
  assert.equal(crawler.calls.execute, 0);
  assert.equal(result.rendering.assessment, 'restricted');
  assert.equal(result.records.length, 0);
});

test('evidence must reference the artifact it was read from, and a failing extractor makes the run partial', async () => {
  const forged = fakeExtractor('fake-forged', { extract: async (artifact) => ({
    records: [{ id: 'f:1', fields: { title: { value: 'X', status: 'observed', evidenceIds: ['e1'] } } }],
    evidence: [{ id: 'e1', recordId: 'f:1', field: 'title', status: 'observed', engineId: 'fake-forged', engineVersion: '1.0.0',
      method: 'html-css', artifactRef: 'artifact:other', contentHash: artifact.contentHash }], warnings: [] }) });
  const thrower = fakeExtractor('fake-thrower', { extract: async () => { throw new Error('parser exploded: /secret/path'); } });
  const good = fakeExtractor('fake-html');
  const registry = new EngineRegistry().register(fakeAcquisition()).register(forged).register(thrower).register(good);
  const plan = await planExtraction(extractRequest(), planning(registry));
  const result = await executePlan(plan, registry, job(), policy(), new AbortController().signal);
  assert.equal(result.outcome, 'partial');
  assert.deepEqual(result.records.map((record) => record.id), ['fake-html:1']);
  assert.equal(result.warnings.filter((warning) => warning.code === 'EXTRACTOR_FAILED').length, 2);
  assert.doesNotMatch(JSON.stringify(result), /secret\/path/);
});

test('missing required fields make the run partial and are reported; dynamic signals recommend browser rendering', async () => {
  const sparse = fakeExtractor('fake-html', { extract: async () => ({
    records: [{ id: 'c:1', group: 'custom', fields: { price: { value: null, status: 'missing', evidenceIds: [] } } }],
    evidence: [], warnings: [], signals: [{ code: 'APP_SHELL', detail: 'The body is an empty application root.' }] }) });
  const registry = new EngineRegistry().register(fakeAcquisition()).register(sparse);
  const request = extractRequest(undefined, { schema: { id: 's1', version: 1, fields: [
    { key: 'price', type: 'currency', required: true, source: { kind: 'css', selector: '.price' } }] } });
  const plan = await planExtraction(request, planning(registry));
  const result = await executePlan(plan, registry, job(), policy(), new AbortController().signal);
  assert.equal(result.outcome, 'partial');
  assert.deepEqual(result.rendering.missingRequiredFields, ['price']);
  assert.equal(result.rendering.assessment, 'dynamic-recommended');
  assert.equal(result.rendering.recommendation, 'browser-rendering');
  assert.ok(result.warnings.some((warning) => warning.code === 'REQUIRED_FIELD_MISSING'));
  assert.equal(result.records[0].fields.price.value, null, 'a missing value is never filled in');
});

test('no accepting extractor gives an explicit unsupported result', async () => {
  const json = fakeAcquisition({ acquire: async (target) => ({ outcome: 'success', artifact: artifactFor(target.url, '{}', { contentKind: 'json', mediaType: 'application/json' }),
    errors: [], warnings: [], usage: { requests: 1, bytes: 2, pages: 1, redirects: 0, durationMs: 1 } }) });
  const registry = new EngineRegistry().register(json).register(fakeExtractor('fake-html'));
  const plan = await planExtraction(extractRequest(), planning(registry));
  const result = await executePlan(plan, registry, job(), policy(), new AbortController().signal);
  assert.equal(result.outcome, 'unsupported');
  assert.equal(result.errors[0].legacyCode, 'UNSUPPORTED_CONTENT');
  assert.equal(result.rendering.assessment, 'unsupported');
});

test('cancellation and the deadline cover the whole pipeline and publish nothing', async () => {
  const slow = fakeExtractor('fake-html', { extract: () => new Promise(() => {}) });
  const registry = new EngineRegistry().register(fakeAcquisition()).register(slow);
  const plan = await planExtraction(extractRequest(undefined, { budget: { maxDurationMs: 1000 } }), planning(registry));
  const started = Date.now();
  const timedOut = await executePlan(plan, registry, job(), policy(), new AbortController().signal);
  assert.ok(Date.now() - started < 3000);
  assert.equal(timedOut.outcome, 'failed');
  assert.equal(timedOut.errors.at(-1).code, 'REQUEST_TIMEOUT');
  assert.equal(timedOut.records.length, 0);
  const controller = new AbortController();
  const hanging = fakeAcquisition({ acquire: (_target, context) => new Promise((_resolve, reject) => {
    context.signal.addEventListener('abort', () => reject(context.signal.reason));
  }) });
  const registry2 = new EngineRegistry().register(hanging).register(fakeExtractor('fake-html'));
  const plan2 = await planExtraction(extractRequest(), planning(registry2));
  setTimeout(() => controller.abort(), 20);
  const cancelled = await executePlan(plan2, registry2, job(), policy(), controller.signal);
  assert.equal(cancelled.outcome, 'cancelled');
  assert.equal(cancelled.errors[0].code, 'CANCELLED');
  assert.ok(hanging.calls.context.signal.aborted, 'the acquisition capability is revoked');
});

test('an artifact from another engine or with unsafe headers is refused', async () => {
  const wrongEngine = fakeAcquisition({ acquire: async (target) => ({ outcome: 'success',
    artifact: artifactFor(target.url, 'x', { acquisitionEngineId: 'someone-else' }), errors: [], warnings: [],
    usage: { requests: 1, bytes: 1, pages: 1, redirects: 0, durationMs: 1 } }) });
  const registry = new EngineRegistry().register(wrongEngine).register(fakeExtractor('fake-html'));
  const result = await executePlan(await planExtraction(extractRequest(), planning(registry)), registry, job(), policy(), new AbortController().signal);
  assert.equal(result.outcome, 'failed');
  assert.throws(() => pageArtifactSchema.parse(artifactFor('https://a.example/', 'x', { headers: { 'set-cookie': 'sid=1' } })));
  assert.throws(() => pageArtifactSchema.parse(artifactFor('https://a.example/', 'x', { headers: { authorization: 'Bearer x' } })));
});

test('stage registration is checked and custom field definitions stay declarative', () => {
  const registry = new EngineRegistry();
  assert.throws(() => registry.register({ ...fakeExtractor('no-kinds'), definition: { ...fakeExtractor('no-kinds').definition, contentKinds: undefined } }), /contentKinds/);
  const broken = fakeAcquisition();
  delete broken.acquire;
  assert.throws(() => registry.register(broken), /lacks acquire/);
  const request = parseExtractionRequest(extractRequest(undefined, { schema: { id: 's1', version: 1, recordSelector: '.product', maxRecords: 20, fields: [
    { key: 'name', type: 'string', required: true, source: { kind: 'css', selector: 'h2' } },
    { key: 'image', type: 'url', source: { kind: 'css', selector: 'img', extract: 'image' } },
    { key: 'tags', type: 'string', source: { kind: 'css', selector: '.tag', multiple: true } },
    { key: 'sku', type: 'string', source: { kind: 'css', selector: '[data-sku]', extract: 'attribute', attribute: 'data-sku' } }] } }));
  assert.equal(request.schema.fields[1].source.extract, 'image');
  for (const field of [
    { key: 'x', type: 'string', source: { kind: 'css', selector: 'a', extract: 'attribute' } },
    { key: 'x', type: 'string', source: { kind: 'css', selector: 'a', extract: 'script' } },
    { key: 'x', type: 'string', source: { kind: 'css', selector: 'a', template: '${x}' } },
  ]) {
    assert.equal(extractionRequestSchema.safeParse(extractRequest(undefined, { schema: { id: 's1', version: 1, fields: [field] } })).success, false);
  }
});

test('an extractor stopped by a limit makes the run partial; when every extractor stopped, the run fails', async () => {
  const limited = (id) => fakeExtractor(id, { extract: async () => ({ records: [], evidence: [], incomplete: true,
    warnings: [{ code: 'RESOURCE_LIMIT_EXCEEDED', message: 'The page has too many elements to extract.' }] }) });
  const mixed = new EngineRegistry().register(fakeAcquisition()).register(limited('fake-limited')).register(fakeExtractor('fake-html'));
  const partial = await executePlan(await planExtraction(extractRequest(), planning(mixed)), mixed, job(), policy(), new AbortController().signal);
  assert.equal(partial.outcome, 'partial');
  assert.deepEqual(partial.records.map((record) => record.id), ['fake-html:1']);
  const all = new EngineRegistry().register(fakeAcquisition()).register(limited('fake-a')).register(limited('fake-b'));
  const failed = await executePlan(await planExtraction(extractRequest(), planning(all)), all, job(), policy(), new AbortController().signal);
  assert.equal(failed.outcome, 'failed');
  assert.equal(failed.errors[0].code, 'RESOURCE_LIMIT_EXCEEDED');
  extractionResultSchema.parse(failed);
});
