const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { setImmediate: nextTick } = require('node:timers/promises');
const { RequestContext } = require('../dist/access/request-context');

function withRequest(incomingId, userAgent, run) {
  const headers = new Map([['X-Request-Id', incomingId], ['User-Agent', userAgent]]);
  const response = new Map();
  const request = { ip: '192.0.2.15', get: (name) => headers.get(name) };
  const reply = { setHeader: (name, value) => response.set(name, value) };
  let result;
  RequestContext.middleware(request, reply, () => { result = run(response); });
  return result;
}

test('valid inbound request ID and trusted Express metadata propagate', () => {
  const id = randomUUID();
  withRequest(id, 'fixture-agent/1', (response) => {
    assert.equal(response.get('X-Request-Id'), id);
    assert.deepEqual(RequestContext.get(), {
      requestId: id, ip: '192.0.2.15', userAgent: 'fixture-agent/1',
    });
    assert.equal(RequestContext.access(), undefined);
  });
  assert.equal(RequestContext.get(), undefined);
});

test('missing, malformed and ambiguous request IDs get a generated UUID', () => {
  const ids = new Set();
  for (const value of [undefined, 'not-a-uuid', `${randomUUID()}, ${randomUUID()}`]) {
    withRequest(value, undefined, (response) => {
      const id = response.get('X-Request-Id');
      assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
      assert.equal(RequestContext.get().requestId, id);
      ids.add(id);
    });
  }
  assert.equal(ids.size, 3);
});

test('concurrent asynchronous requests keep their own context', async () => {
  const requestIds = [randomUUID(), randomUUID()];
  await Promise.all(requestIds.map((id) => withRequest(id, undefined, async () => {
    RequestContext.get().access = { userId: id };
    await nextTick();
    assert.equal(RequestContext.get().requestId, id);
    assert.equal(RequestContext.access().userId, id);
  })));
  assert.equal(RequestContext.get(), undefined);
});

test('system work uses its own context and restores its caller', async () => {
  const id = randomUUID();
  await withRequest(id, 'fixture-agent/2', async () => {
    await RequestContext.runAsSystem('fixture-tenant', async () => {
      await nextTick();
      const { requestId, ...system } = RequestContext.get();
      assert.match(requestId, /^[0-9a-f-]{36}$/);
      assert.notEqual(requestId, id);
      assert.deepEqual(system, {
        actorType: 'SYSTEM',
        organizationId: 'fixture-tenant',
      });
    });
    assert.equal(RequestContext.get().requestId, id);
  });
});

test('the logging mixin follows actor changes and concurrent job scope', async () => {
  const { getLogContext } = require('@docconv/logging');
  const [first, second] = await Promise.all(['one', 'two'].map((label) =>
    RequestContext.runAsSystem(`org-${label}`, async () => {
      await Promise.resolve();
      return getLogContext();
    }, { userId: `actor-${label}`, requestId: `request-${label}` })));
  assert.deepEqual(first, { organizationId: 'org-one', userId: 'actor-one', requestId: 'request-one' });
  assert.deepEqual(second, { organizationId: 'org-two', userId: 'actor-two', requestId: 'request-two' });
  assert.deepEqual(getLogContext(), { organizationId: null, userId: null, requestId: null });
});
