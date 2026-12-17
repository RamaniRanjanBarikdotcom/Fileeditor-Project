const assert = require('node:assert/strict');
const dns = require('node:dns');
const http = require('node:http');
const test = require('node:test');
const { gzipSync } = require('node:zlib');
const { safeRequest, validateHttpUrl, isForbiddenPort, UrlSecurityService } = require('../dist');

// Real loopback servers stand in for remote sites. The policy refuses loopback,
// so tests either (a) prove a connection never reaches the server, using the
// real transport, or (b) route an approved fixture hostname to the server with a
// transport shim while URL and redirect validation stay active.

async function listen(t, handler) {
  let connections = 0;
  const server = http.createServer(handler);
  server.on('connection', () => { connections++; });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { port: server.address().port, connections: () => connections };
}

function routeFixtureHost(t, port) {
  const request = http.request.bind(http);
  t.mock.method(http, 'request', (url, options, callback) => {
    assert.equal(url.hostname, 'fixture.example', `no request may leave for ${url.href}`);
    return request(new URL(url.pathname + url.search, `http://127.0.0.1:${port}`), { ...options, lookup: undefined }, callback);
  });
}

const blocked = (value, code) => assert.throws(() => validateHttpUrl(value), { code }, value);

test('loopback, private, link-local, metadata and unspecified destinations are blocked', () => {
  for (const value of ['http://127.0.0.1/', 'http://127.255.255.254/', 'http://10.0.0.1/', 'http://172.16.5.4/', 'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data/', 'http://100.100.100.200/', 'http://0.0.0.0/', 'http://[::]/', 'http://[::1]/',
    'http://[fe80::1]/', 'http://[fc00::1]/', 'http://[fd00:ec2::254]/', 'http://224.0.0.1/', 'http://255.255.255.255/',
    'http://198.18.0.1/', 'http://192.0.2.1/', 'http://240.0.0.1/']) {
    blocked(value, 'BLOCKED_PRIVATE_NETWORK');
  }
  for (const value of ['http://localhost/', 'http://LOCALHOST./', 'http://app.localhost/', 'http://metadata.google.internal/',
    'http://metadata/', 'http://printer.local/', 'http://router.home.arpa/']) {
    blocked(value, 'BLOCKED_PRIVATE_NETWORK');
  }
});

test('encoded and unusual IP representations normalise to the blocked address', () => {
  for (const value of ['http://2130706433/', 'http://0x7f000001/', 'http://0177.0.0.1/', 'http://127.1/', 'http://0x7f.1/',
    'http://017700000001/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://[::ffff:a9fe:a9fe]/',
    'http://[64:ff9b::7f00:1]/', 'http://[2002:7f00:1::]/', 'http://[::127.0.0.1]/', 'http://%31%32%37.0.0.1/',
    'http://0xa9.0xfe.0xa9.0xfe/', 'http://169.254.43518/']) {
    blocked(value, 'BLOCKED_PRIVATE_NETWORK');
  }
});

test('unsafe schemes, embedded credentials and forbidden ports are rejected', () => {
  for (const value of ['file:///etc/passwd', 'ftp://example.com/', 'gopher://example.com/', 'javascript:alert(1)', 'data:text/html,x',
    'ws://example.com/', 'dict://example.com:11211/']) {
    blocked(value, 'UNSUPPORTED_PROTOCOL');
  }
  blocked('http://user:pass@example.com/', 'INVALID_URL');
  blocked('not a url', 'INVALID_URL');
  for (const port of [21, 22, 25, 110, 143, 587, 6667]) blocked(`http://example.com:${port}/`, 'FORBIDDEN_PORT');
  for (const value of ['http://example.com/', 'https://example.com:443/', 'http://example.com:8080/', 'https://example.com:8443/']) {
    assert.doesNotThrow(() => validateHttpUrl(value));
  }
  assert.equal(isForbiddenPort(6379), false, 'only the fetch-spec list is forbidden; private hosts are blocked by address');
});

test('DNS rebinding: a name that turns private at connection time never connects (real transport)', async (t) => {
  const target = await listen(t, (_request, response) => response.end('internal'));
  let lookups = 0;
  t.mock.method(dns.promises, 'lookup', async () => (++lookups === 1
    ? [{ address: '93.184.216.34', family: 4 }]
    : [{ address: '127.0.0.1', family: 4 }]));
  const url = `http://rebind.example:${target.port}/`;
  await new UrlSecurityService().validateUrl(url);
  await assert.rejects(safeRequest(url, { timeoutMs: 2000 }), { code: 'BLOCKED_PRIVATE_NETWORK' });
  assert.equal(lookups, 2, 'the connection performed its own validated lookup');
  assert.equal(target.connections(), 0, 'the loopback server was never contacted');
});

test('a name resolving to any private address is refused before connecting (real transport)', async (t) => {
  const target = await listen(t, (_request, response) => response.end('internal'));
  t.mock.method(dns.promises, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }, { address: '127.0.0.1', family: 4 }]);
  await assert.rejects(safeRequest(`http://mixed.example:${target.port}/`, { timeoutMs: 2000 }), { code: 'BLOCKED_PRIVATE_NETWORK' });
  t.mock.method(dns.promises, 'lookup', async () => [{ address: '::ffff:169.254.169.254', family: 6 }]);
  await assert.rejects(safeRequest(`http://mapped.example:${target.port}/`, { timeoutMs: 2000 }), { code: 'BLOCKED_PRIVATE_NETWORK' });
  assert.equal(target.connections(), 0);
});

test('redirects to metadata, private, forbidden-port or non-HTTP targets are revalidated and blocked', async (t) => {
  const seen = [];
  const fixture = await listen(t, (request, response) => {
    seen.push(request.url);
    const location = { '/metadata': 'http://169.254.169.254/latest/meta-data/', '/private': 'http://10.0.0.5/',
      '/port': 'http://fixture.example:25/', '/file': 'file:///etc/passwd', '/encoded': 'http://0x7f000001/' }[request.url];
    response.writeHead(302, { location }).end();
  });
  routeFixtureHost(t, fixture.port);
  for (const path of ['/metadata', '/private', '/port', '/file', '/encoded']) {
    await assert.rejects(safeRequest(`http://fixture.example${path}`, { timeoutMs: 2000 }), { code: 'REDIRECT_BLOCKED' }, path);
  }
  assert.deepEqual(seen, ['/metadata', '/private', '/port', '/file', '/encoded'], 'no redirect target was requested');
});

test('redirect loops stop at the redirect limit', async (t) => {
  let hits = 0;
  const fixture = await listen(t, (request, response) => {
    hits++;
    response.writeHead(302, { location: request.url === '/a' ? '/b' : '/a' }).end();
  });
  routeFixtureHost(t, fixture.port);
  await assert.rejects(safeRequest('http://fixture.example/a', { timeoutMs: 5000 }), { code: 'REDIRECT_LIMIT' });
  assert.equal(hits, 11);
  hits = 0;
  await assert.rejects(safeRequest('http://fixture.example/a', { maxRedirects: 2, timeoutMs: 5000 }), { code: 'REDIRECT_LIMIT' });
  assert.equal(hits, 3);
});

test('decompression bombs and oversize bodies stop at the byte limit', async (t) => {
  const bomb = gzipSync(Buffer.alloc(20 * 1024 * 1024));
  assert.ok(bomb.length < 64 * 1024, 'the compressed fixture is small');
  const fixture = await listen(t, (request, response) => {
    if (request.url === '/bomb') return response.writeHead(200, { 'content-encoding': 'gzip' }).end(bomb);
    if (request.url === '/declared') return response.writeHead(200, { 'content-length': String(50 * 1024 * 1024) }).end('x');
    return response.writeHead(200).end(Buffer.alloc(2 * 1024 * 1024, 120));
  });
  routeFixtureHost(t, fixture.port);
  const limit = { maxBytes: 1024 * 1024, timeoutMs: 5000 };
  await assert.rejects(safeRequest('http://fixture.example/bomb', limit), { code: 'RESPONSE_TOO_LARGE' });
  await assert.rejects(safeRequest('http://fixture.example/declared', limit), { code: 'RESPONSE_TOO_LARGE' });
  await assert.rejects(safeRequest('http://fixture.example/big', limit), { code: 'RESPONSE_TOO_LARGE' });
});

test('silent and slow servers hit the request timeout', async (t) => {
  const fixture = await listen(t, (request, response) => {
    if (request.url === '/drip') {
      response.writeHead(200);
      const timer = setInterval(() => response.write('.'), 50);
      response.on('close', () => clearInterval(timer));
    }
    // '/silent' never answers.
  });
  routeFixtureHost(t, fixture.port);
  const started = Date.now();
  await assert.rejects(safeRequest('http://fixture.example/silent', { timeoutMs: 300 }), { code: 'REQUEST_TIMEOUT' });
  await assert.rejects(safeRequest('http://fixture.example/drip', { timeoutMs: 300 }), { code: 'REQUEST_TIMEOUT' });
  assert.ok(Date.now() - started < 3000);
});
