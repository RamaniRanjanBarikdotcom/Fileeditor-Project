const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const { safeRequest } = require('../dist');

test('handles real HTTP relative redirects and rejects a private redirect target', async (t) => {
  const seen = [];
  const server = http.createServer((request, response) => {
    seen.push(request.url);
    if (request.url === '/start') return response.writeHead(302, { location: '/finished' }).end();
    if (request.url === '/private') {
      return response.writeHead(302, { location: 'http://127.0.0.1/never' }).end();
    }
    return response.writeHead(200).end('fixture response');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });

  // Substitute only the test transport. Production URL classification remains
  // active and must refuse the private Location before it reaches this shim.
  const request = http.request.bind(http);
  t.mock.method(http, 'request', (url, options, callback) => {
    assert.equal(url.hostname, 'fixture.example');
    return request(new URL(url.pathname, `http://127.0.0.1:${server.address().port}`),
      { ...options, lookup: undefined }, callback);
  });
  const response = await safeRequest('http://fixture.example/start');
  assert.equal(response.body.toString(), 'fixture response');
  assert.equal(response.url, 'http://fixture.example/finished');
  await assert.rejects(safeRequest('http://fixture.example/private'), { code: 'REDIRECT_BLOCKED' });
  assert.deepEqual(seen, ['/start', '/finished', '/private']);
});
