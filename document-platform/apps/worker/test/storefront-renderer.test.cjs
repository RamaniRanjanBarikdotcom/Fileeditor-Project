const assert = require('node:assert/strict');
const test = require('node:test');
const { routeStorefrontRequest } = require('../dist/storefront-renderer');

test('Chromium subresource requests for internal destinations are aborted', async (t) => {
  const abort = t.mock.fn(async () => undefined);
  const respond = t.mock.fn(async () => undefined);
  const onBlocked = t.mock.fn();
  await routeStorefrontRequest({
    abort,
    respond,
    method: () => 'GET',
    url: () => 'http://127.0.0.1/assets/index.js',
    headers: () => ({}),
    resourceType: () => 'script',
  }, new AbortController().signal, onBlocked, () => true);
  assert.equal(abort.mock.callCount(), 1);
  assert.equal(respond.mock.callCount(), 0);
  assert.equal(onBlocked.mock.callCount(), 1);
});
