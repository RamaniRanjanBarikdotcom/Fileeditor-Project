const assert = require('node:assert/strict');
const dns = require('node:dns');
const http = require('node:http');
const test = require('node:test');
const { createScraperEgress } = require('../dist/scraper/egress');

// The real egress service, in-process. Private, metadata and rebinding targets
// must be refused by the egress itself; loopback "victim" servers count
// connections to prove nothing reached them.

const token = 'egress-test-token-0123456789abcdef';

async function listen(t, server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  return server.address().port;
}

async function victim(t) {
  let connections = 0;
  const server = http.createServer((_request, response) => response.end('internal secret'));
  server.on('connection', () => { connections++; });
  return { port: await listen(t, server), connections: () => connections };
}

async function egress(t) {
  const port = await listen(t, createScraperEgress(token));
  // Captured before any test mocks http.request.
  const request = http.request.bind(http);
  return async (target, auth = `Bearer ${token}`) => new Promise((resolve, reject) => {
    const outgoing = request({ host: '127.0.0.1', port, path: '/page', method: 'POST',
      headers: { authorization: auth, 'content-type': 'text/plain' } }, (response) => {
      let body = '';
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body }));
    });
    outgoing.on('error', reject);
    outgoing.end(target);
  });
}

test('the egress refuses unauthenticated callers and serves only its health endpoints otherwise', async (t) => {
  const post = await egress(t);
  assert.equal((await post('https://example.com/', 'Bearer wrong-token-0123456789abcdef0000')).status, 404);
  assert.equal((await post('https://example.com/', '')).status, 404);
  assert.throws(() => createScraperEgress('short'), /dedicated scraper egress token/);
});

test('private, loopback, metadata and malformed targets are refused with 422 and never contacted', async (t) => {
  const target = await victim(t);
  const post = await egress(t);
  const cases = [
    [`http://127.0.0.1:${target.port}/`, 'BLOCKED_PRIVATE_NETWORK'],
    [`http://localhost:${target.port}/`, 'BLOCKED_PRIVATE_NETWORK'],
    [`http://[::ffff:127.0.0.1]:${target.port}/`, 'BLOCKED_PRIVATE_NETWORK'],
    [`http://2130706433:${target.port}/`, 'BLOCKED_PRIVATE_NETWORK'],
    ['http://169.254.169.254/latest/meta-data/iam/', 'BLOCKED_PRIVATE_NETWORK'],
    ['http://metadata.google.internal/computeMetadata/v1/', 'BLOCKED_PRIVATE_NETWORK'],
    ['file:///etc/passwd', 'UNSUPPORTED_PROTOCOL'],
    ['http://example.com:25/', 'FORBIDDEN_PORT'],
    ['http://user:pw@example.com/', 'INVALID_URL'],
    ['x'.repeat(5000), 'INVALID_URL'],
  ];
  for (const [url, code] of cases) {
    const response = await post(url);
    assert.equal(response.status, 422, url.slice(0, 60));
    assert.deepEqual(JSON.parse(response.body), { error: code });
  }
  assert.equal(target.connections(), 0);
});

test('a hostname that rebinds to loopback is refused by the egress (real transport)', async (t) => {
  const target = await victim(t);
  const post = await egress(t);
  t.mock.method(dns.promises, 'lookup', async () => [{ address: '127.0.0.1', family: 4 }]);
  const response = await post(`http://rebind.example:${target.port}/`);
  assert.equal(response.status, 422);
  assert.equal(target.connections(), 0);
});

test('an approved fixture host is fetched without following redirects, and oversize bodies get 413', async (t) => {
  const fixture = http.createServer((request, response) => {
    if (request.url === '/move') return response.writeHead(302, { location: 'http://169.254.169.254/' }).end();
    if (request.url === '/busy') return response.writeHead(429, { 'retry-after': '17' }).end();
    if (request.url === '/gone') return response.writeHead(410, { 'retry-after': '17' }).end();
    if (request.url === '/huge') return response.writeHead(200, { 'content-type': 'text/html' }).end('x'.repeat(600 * 1024));
    return response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<title>Fixture</title>');
  });
  const port = await listen(t, fixture);
  const post = await egress(t);
  const request = http.request.bind(http);
  t.mock.method(http, 'request', (url, options, callback) => {
    assert.equal(url.hostname, 'fixture.example', `the egress must not contact ${url.href}`);
    return request(new URL(url.pathname, `http://127.0.0.1:${port}`), { ...options, lookup: undefined }, callback);
  });
  const page = await post('http://fixture.example/');
  assert.equal(page.status, 200);
  assert.deepEqual(JSON.parse(page.body), { status: 200, body: '<title>Fixture</title>', contentType: 'text/html; charset=utf-8', challenge: false });
  const moved = JSON.parse((await post('http://fixture.example/move')).body);
  assert.equal(moved.status, 302);
  assert.equal(moved.location, 'http://169.254.169.254/', 'returned to the crawler, which only follows same-origin locations');
  const busy = JSON.parse((await post('http://fixture.example/busy')).body);
  assert.deepEqual([busy.status, busy.retryAfter], [429, '17'], 'Retry-After reaches the crawler for 429');
  assert.equal(JSON.parse((await post('http://fixture.example/gone')).body).retryAfter, undefined, 'and only for 429');
  const huge = await post('http://fixture.example/huge');
  assert.deepEqual([huge.status, JSON.parse(huge.body)], [413, { error: 'RESPONSE_TOO_LARGE' }]);
});

test('egress v2: JSON requests get raw bytes, allowlisted headers and a cap that can only be lowered', async (t) => {
  const fixture = http.createServer((request, response) => {
    if (request.url === '/sjis') {
      return response.writeHead(200, { 'content-type': 'text/html; charset=Shift_JIS', 'set-cookie': 'sid=secret', etag: '"e1"',
        'x-powered-by': 'internal' }).end(Buffer.from([0x93, 0xfa, 0x96, 0x7b]));
    }
    if (request.url === '/move') return response.writeHead(302, { location: 'http://169.254.169.254/latest' }).end();
    if (request.url === '/busy') return response.writeHead(503, { 'retry-after': '9' }).end();
    if (request.url === '/big') return response.writeHead(200, { 'content-type': 'text/html' }).end('x'.repeat(4096));
    return response.writeHead(200).end('ok');
  });
  const port = await listen(t, fixture);
  const egressPort = await listen(t, createScraperEgress(token));
  const request = http.request.bind(http);
  const contacted = [];
  t.mock.method(http, 'request', (url, options, callback) => {
    contacted.push(url.href);
    assert.equal(url.hostname, 'fixture.example', `the egress must not contact ${url.href}`);
    assert.equal(options.headers?.cookie, undefined, 'no cookie is ever sent');
    assert.equal(options.headers?.authorization, undefined, 'no credentials are ever sent');
    return request(new URL(url.pathname, `http://127.0.0.1:${port}`), { ...options, lookup: undefined }, callback);
  });
  const post = (body) => new Promise((resolve, reject) => {
    const outgoing = request({ host: '127.0.0.1', port: egressPort, path: '/page', method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } }, (response) => {
      let text = '';
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body: text ? JSON.parse(text) : null }));
    });
    outgoing.on('error', reject);
    outgoing.end(typeof body === 'string' ? body : JSON.stringify(body));
  });

  const sjis = await post({ url: 'http://fixture.example/sjis', maxBytes: 4096 });
  assert.equal(sjis.status, 200);
  assert.deepEqual(Buffer.from(sjis.body.bodyBase64, 'base64'), Buffer.from([0x93, 0xfa, 0x96, 0x7b]), 'bytes arrive undecoded');
  assert.equal(sjis.body.byteLength, 4);
  assert.deepEqual(sjis.body.headers, { 'content-type': 'text/html; charset=Shift_JIS', etag: '"e1"' });
  assert.doesNotMatch(JSON.stringify(sjis.body), /sid=secret|internal/);

  const moved = await post({ url: 'http://fixture.example/move' });
  assert.equal(moved.body.status, 302);
  assert.equal(moved.body.location, 'http://169.254.169.254/latest', 'returned, not followed: the engine classifies each hop');
  assert.equal(contacted.some((href) => href.includes('169.254')), false);

  assert.equal((await post({ url: 'http://fixture.example/busy' })).body.retryAfter, '9', 'Retry-After for 503 reaches the engine');
  const capped = await post({ url: 'http://fixture.example/big', maxBytes: 2048 });
  assert.deepEqual([capped.status, capped.body], [413, { error: 'RESPONSE_TOO_LARGE' }], 'a lowered cap is enforced');
  assert.equal((await post({ url: 'http://fixture.example/big', maxBytes: 10 ** 12 })).status, 200, 'a larger cap falls back to the egress maximum');
  for (const bad of ['{not json', { url: 42 }, { url: 'http://127.0.0.1/' }, { url: 'http://10.0.0.1/' }, { url: 'file:///etc/passwd' }]) {
    const refused = await post(bad);
    assert.ok(refused.status >= 400 && refused.status < 500, JSON.stringify(bad));
  }
});
