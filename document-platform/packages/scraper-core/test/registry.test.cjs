const assert = require('node:assert/strict');
const test = require('node:test');
const { EngineRegistry, SCRAPER_CATALOG, ENGINE_CAPABILITIES, classifyTarget } = require('../dist');
const { fakeEngine, policy } = require('./helpers.cjs');

const context = (url = 'https://a.example/') => ({ classification: classifyTarget({ kind: 'url', url }), policy: policy() });

test('registers, retrieves and lists engines; rejects duplicates and invalid definitions', () => {
  const registry = new EngineRegistry();
  const engine = fakeEngine();
  registry.register(engine);
  assert.equal(registry.get('fake-crawler'), engine);
  assert.equal(registry.has('fake-crawler'), true);
  assert.deepEqual(registry.list(), [{ id: 'fake-crawler', version: '1.0.0', stage: 'complete', enabled: true, available: true,
    capabilities: ['http-acquisition', 'static-html-extraction', 'link-discovery', 'source-evidence'] }]);
  assert.throws(() => registry.register(fakeEngine()), /already registered/);
  assert.throws(() => registry.register(fakeEngine({ definition: { id: 'Bad Id' } })));
  assert.throws(() => registry.register(fakeEngine({ definition: { id: 'no-caps', capabilities: [] } })));
  assert.throws(() => registry.register(fakeEngine({ definition: { id: 'bogus-cap', capabilities: ['mind-reading'] } })));
});

test('unknown engine identifiers are handled safely', () => {
  const registry = new EngineRegistry({ disabled: ['typo-engine'] }).register(fakeEngine());
  assert.equal(registry.get('missing'), undefined);
  assert.equal(registry.get('__proto__'), undefined);
  assert.equal(registry.isUsable('missing'), false);
  assert.equal(registry.isEnabled('missing'), false);
  assert.deepEqual(registry.unknownDisabled(), ['typo-engine']);
});

test('capability discovery returns only usable engines and only declared capabilities', async () => {
  const registry = new EngineRegistry({ disabled: ['disabled-engine'] })
    .register(fakeEngine())
    .register(fakeEngine({ definition: { id: 'disabled-engine', capabilities: ['http-acquisition', 'dynamic-rendering'] } }))
    .register(fakeEngine({ definition: { id: 'unconfigured', capabilities: ['ocr'] }, available: () => false }));
  assert.deepEqual(registry.withCapabilities(['http-acquisition']).map((e) => e.definition.id), ['fake-crawler']);
  assert.deepEqual(registry.withCapabilities(['dynamic-rendering']), [], 'disabled engine excluded');
  assert.deepEqual(registry.withCapabilities(['ocr']), [], 'unavailable engine excluded');
  const available = registry.availableCapabilities();
  assert.equal(available.has('dynamic-rendering'), false);
  assert.equal(available.has('ocr'), false);
  assert.equal(available.has('link-discovery'), true);
  const list = registry.list();
  assert.equal(list.find((e) => e.id === 'disabled-engine').enabled, false);
  assert.equal(list.find((e) => e.id === 'unconfigured').available, false);
});

test('eligibility respects target kind, mode and the engine\'s own support decision', async () => {
  const declining = fakeEngine({ definition: { id: 'declining' }, supports: { supported: false, reason: 'not for this site' } });
  const registry = new EngineRegistry().register(declining).register(fakeEngine());
  const eligible = await registry.eligible({ kind: 'url', url: 'https://a.example/' }, 'crawl', context(), ['http-acquisition']);
  assert.deepEqual(eligible.map(({ engine }) => engine.definition.id), ['fake-crawler']);
  assert.deepEqual(await registry.eligible({ kind: 'url', url: 'https://a.example/' }, 'extract', context(), ['http-acquisition']), []);
  assert.deepEqual(await registry.eligible({ kind: 'feed', url: 'https://a.example/feed' }, 'crawl', context(), []), []);
});

test('health reports per engine; disabled and failing engines are unavailable without leaking detail', async () => {
  const registry = new EngineRegistry({ disabled: ['off'] })
    .register(fakeEngine())
    .register(fakeEngine({ definition: { id: 'off' } }))
    .register(fakeEngine({ definition: { id: 'broken' }, healthThrows: true }));
  const health = await registry.health();
  assert.equal(health['fake-crawler'].status, 'healthy');
  assert.equal(health.off.status, 'unavailable');
  assert.equal(health.off.detail, 'disabled');
  assert.equal(health.broken.status, 'unavailable');
  assert.doesNotMatch(JSON.stringify(health), /postgres|secret/);
});

test('the planned catalogue covers 15 engines and 12 modules and is not executable', () => {
  assert.equal(SCRAPER_CATALOG.filter((entry) => entry.id.startsWith('E')).length, 15);
  assert.equal(SCRAPER_CATALOG.filter((entry) => entry.id.startsWith('S')).length, 12);
  assert.equal(SCRAPER_CATALOG.some((entry) => entry.status === 'implemented'), false, 'nothing is claimed complete');
  for (const entry of SCRAPER_CATALOG) {
    assert.equal(typeof entry.execute, 'undefined');
    if (entry.status !== 'planned') assert.ok(entry.scope, `${entry.id} states its actual scope`);
  }
  const empty = new EngineRegistry();
  assert.equal(empty.availableCapabilities().size, 0, 'no capability is available without a registered engine');
  assert.equal(ENGINE_CAPABILITIES.length, 20);
});
