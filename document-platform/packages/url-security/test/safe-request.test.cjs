const assert = require('node:assert/strict');
const dns = require('node:dns');
const { EventEmitter } = require('node:events');
const http = require('node:http');
const { Readable } = require('node:stream');
const test = require('node:test');
const { safeRequest, UrlSecurityService } = require('../dist');

const publicAddress = { address: '8.8.8.8', family: 4 };

function mockResponses(t, respond) {
  return t.mock.method(http, 'request', (url, options, onResponse) => {
    const request = new EventEmitter();
    request.destroy = (error) => {
      if (error) request.emit('error', error);
    };
    request.end = () => {
      options.lookup(url.hostname, { family: 4, all: true }, (error) => {
        if (error) return request.emit('error', error);
        const { statusCode, headers = {}, chunks = [] } = respond(url, options);
        const response = Readable.from(chunks.map((chunk) => Buffer.from(chunk)));
        Object.assign(response, { statusCode, headers });
        onResponse(response);
      });
    };
    return request;
  });
}

test('connection lookup rejects a change from a previously validated address', async (t) => {
  let calls = 0;
  t.mock.method(dns.promises, 'lookup', async (_host, options) => {
    assert.equal(options.all, true);
    return ++calls === 1 ? [publicAddress] : [{ address: '127.0.0.1', family: 4 }];
  });
  let connected = false;
  mockResponses(t, () => { connected = true; });
  const url = 'http://public.example/';
  await new UrlSecurityService().validateUrl(url);
  await assert.rejects(safeRequest(url), { code: 'BLOCKED_PRIVATE_NETWORK' });
  assert.equal(connected, false);
});

test('rejects mixed public and private DNS answers before filtering by family', async (t) => {
  t.mock.method(dns.promises, 'lookup', async () => [
    publicAddress,
    { address: '::1', family: 6 },
  ]);
  mockResponses(t, () => assert.fail('the request reached the transport'));
  await assert.rejects(safeRequest('http://public.example/'), { code: 'BLOCKED_PRIVATE_NETWORK' });
});

test('validates a redirect before opening another connection', async (t) => {
  t.mock.method(dns.promises, 'lookup', async () => [publicAddress]);
  const requests = mockResponses(t, () => ({
    statusCode: 302,
    headers: { location: 'http://127.0.0.1/' },
  }));
  await assert.rejects(safeRequest('http://public.example/'), { code: 'REDIRECT_BLOCKED' });
  assert.equal(requests.mock.callCount(), 1);
});

test('follows at most ten redirects', async (t) => {
  t.mock.method(dns.promises, 'lookup', async () => [publicAddress]);
  const requests = mockResponses(t, () => ({ statusCode: 302, headers: { location: '/next' } }));
  await assert.rejects(safeRequest('http://public.example/'), { code: 'REDIRECT_LIMIT' });
  assert.equal(requests.mock.callCount(), 11);
});

test('aborts when the streamed body exceeds the limit', async (t) => {
  t.mock.method(dns.promises, 'lookup', async () => [publicAddress]);
  mockResponses(t, () => ({ statusCode: 200, chunks: ['abc', 'def'] }));
  await assert.rejects(safeRequest('http://public.example/', { maxBytes: 5 }), {
    code: 'RESPONSE_TOO_LARGE',
  });
});

test('cross-origin redirects do not forward credentials or caller headers', async (t) => {
  t.mock.method(dns.promises, 'lookup', async () => [publicAddress]);
  mockResponses(t, (url, options) => {
    if (url.hostname === 'public.example') {
      return { statusCode: 302, headers: { location: 'http://another.example/' } };
    }
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.headers['X-Provider-Token'], undefined);
    assert.equal(options.headers.Accept, 'application/json');
    return { statusCode: 200, chunks: ['{}'] };
  });
  const response = await safeRequest('http://public.example/', {
    headers: { Authorization: 'test-only', 'X-Provider-Token': 'test-only', Accept: 'application/json' },
  });
  assert.equal(response.url, 'http://another.example/');
  assert.equal(response.body.toString(), '{}');
});
