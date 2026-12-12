const assert = require('node:assert/strict');
const test = require('node:test');
const { cursorListArgs, cursorPage } = require('../dist/common/cursor-page.js');
const { PublicReadCache } = require('../dist/common/public-read-cache.js');

test('cursor pages use deterministic ordering and reject malformed cursors', () => {
  const first = cursorListArgs('start', '2');
  assert.deepEqual(first, { take: 3 });
  const { data, nextCursor } = cursorPage([{ id: 'one' }, { id: 'two' }, { id: 'three' }], 2);
  assert.deepEqual(data, [{ id: 'one' }, { id: 'two' }]);
  assert.deepEqual(cursorListArgs(nextCursor, '2'), { take: 3, cursor: { id: 'two' }, skip: 1 });
  assert.throws(() => cursorListArgs('/invalid', '10'), { status: 400 });
  assert.throws(() => cursorListArgs('start', '-1'), { status: 400 });
});

test('catalog cache invalidation prevents a stale reader from warming the new generation', async () => {
  process.env.FEATURE_PLATFORM_READ_CACHE = 'true';
  const values = new Map();
  const cache = new PublicReadCache({
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => values.set(key, value),
  });
  let release;
  let cold = 0;
  const old = cache.read('catalog', ['default'], () => {
    cold++;
    return new Promise((resolve) => { release = resolve; });
  });
  await new Promise(setImmediate);
  await cache.invalidate('catalog');
  release(['old']);
  assert.deepEqual(await old, ['old']);
  const fresh = () => { cold++; return Promise.resolve(['new']); };
  assert.deepEqual(await cache.read('catalog', ['default'], fresh), ['new']);
  assert.deepEqual(await cache.read('catalog', ['default'], fresh), ['new']);
  assert.equal(cold, 2);
  delete process.env.FEATURE_PLATFORM_READ_CACHE;
});
