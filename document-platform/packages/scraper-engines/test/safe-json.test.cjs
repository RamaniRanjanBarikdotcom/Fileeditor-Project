const assert = require('node:assert/strict');
const test = require('node:test');
const e = require('../dist');

const limits = { maxJsonChars: 10_000, maxJsonDepth: 8 };

test('JSON is parsed only by JSON.parse, within size and depth limits', () => {
  assert.equal(JSON.stringify(e.parseJsonSafely('{"a":[1,{"b":2}]}', limits)), '{"a":[1,{"b":2}]}');
  assert.throws(() => e.parseJsonSafely(`{"a":"${'x'.repeat(20_000)}"}`, limits), e.LimitExceededError);
  assert.throws(() => e.parseJsonSafely(`${'['.repeat(20)}${']'.repeat(20)}`, limits), e.LimitExceededError);
  // Brackets inside strings do not count as nesting.
  assert.equal(e.jsonNestingDepth('{"a":"[[[[[[[[[[[["}'), 1);
  assert.throws(() => e.parseJsonSafely('{a: 1}', limits));
  assert.throws(() => e.parseJsonSafely('(function(){})()', limits));
});

test('prototype pollution keys are dropped and objects have no prototype', () => {
  const parsed = e.parseJsonSafely('{"__proto__":{"polluted":true},"constructor":{"prototype":{"x":1}},"ok":{"prototype":2,"v":3}}', limits);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  assert.deepEqual(Object.keys(parsed), ['ok']);
  assert.deepEqual(Object.keys(parsed.ok), ['v']);
  assert.equal(Object.getPrototypeOf(parsed), null);
  assert.equal(e.isJsonObject(parsed), true);
});

test('sensitive keys are recognised and redacted', () => {
  for (const key of ['token', 'accessToken', 'api_key', 'apiKey', 'password', 'sessionId', 'csrf', 'Authorization', 'cookie', 'client_secret']) {
    assert.equal(e.isSensitiveKey(key), true, key);
  }
  for (const key of ['name', 'price', 'author', 'authors', 'description']) assert.equal(e.isSensitiveKey(key), false, key);
  const redacted = e.redactSensitive({ name: 'a', nested: { apiKey: 'sk-1', list: [{ password: 'p' }] } });
  assert.equal(JSON.stringify(redacted).includes('sk-1'), false);
  assert.equal(JSON.stringify(redacted).includes('"p"'), false);
});

test('script JSON is unwrapped from comments and CDATA', () => {
  assert.equal(e.unwrapScriptJson('<!-- {"a":1} -->').trim(), '{"a":1}');
  assert.equal(e.unwrapScriptJson('//<![CDATA[\n{"a":1}\n//]]>').trim(), '{"a":1}');
});

test('JSON paths follow the contract grammar', () => {
  const root = { items: [{ name: 'a', price: 1 }, { name: 'b', price: 2 }], 'odd key': { v: 3 } };
  assert.deepEqual(e.evaluateJsonPath(root, '$.items[*].name').map((item) => item.value), ['a', 'b']);
  assert.deepEqual(e.evaluateJsonPath(root, '$.items[1].price').map((item) => item.value), [2]);
  // Bracketed keys are outside the contract grammar (jsonPathSchema): they match nothing.
  assert.deepEqual(e.evaluateJsonPath(root, "$['odd key'].v"), []);
  assert.deepEqual(e.evaluateJsonPath(root, '$.missing.x'), []);
  assert.deepEqual(e.evaluateJsonPath(root, '$.items[*].__proto__'), []);
});
