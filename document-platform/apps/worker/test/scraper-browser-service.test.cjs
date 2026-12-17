// Phase 03: the browser service's HTTP surface and its egress client (no browser needed).
const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const { createBrowserService, egressClient } = require('../dist/scraper/browser/service');
const { BrowserManager } = require('../dist/scraper/browser/manager');

const TOKEN = 'browser-service-token-0123456789';

async function listen(t, server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

function idleManager() {
  // Never launched: the provider throws if anything tries to.
  return new BrowserManager({ provider: { id: 'playwright-chromium', launch: () => { throw new Error('no launch in this test'); } },
    launch: { executablePath: '/nonexistent', headless: true, args: [], launchTimeoutMs: 1000 },
    maxContexts: 1, maxWaiting: 1, recycleAfterTasks: 1, recycleAfterMs: 1000, closeTimeoutMs: 1000 });
}

test('the browser service refuses a short token', () => {
  assert.throws(() => createBrowserService({ token: 'short', manager: idleManager(), egress: async () => ({}), headless: true,
    providerId: 'playwright-chromium' }), /dedicated browser service token/);
});

test('the render endpoint needs the token and a valid task; health needs neither', async (t) => {
  let egressCalls = 0;
  const base = await listen(t, createBrowserService({ token: TOKEN, manager: idleManager(),
    egress: async () => { egressCalls++; return { error: 'EGRESS_UNAVAILABLE' }; }, headless: true, providerId: 'playwright-chromium' }));
  const post = (body, token = TOKEN) => fetch(`${base}/render`, { method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) } });
  assert.equal((await fetch(`${base}/health/live`)).status, 200);
  const ready = await fetch(`${base}/health/ready`);
  assert.equal(ready.status, 200);
  assert.deepEqual(Object.keys(await ready.json()).sort(), ['activeContexts', 'provider', 'state'], 'no process details are published');
  assert.equal((await post({}, null)).status, 404, 'no token');
  assert.equal((await post({}, 'x'.repeat(TOKEN.length))).status, 404, 'wrong token of the same length');
  assert.equal((await fetch(`${base}/render`, { headers: { authorization: `Bearer ${TOKEN}` } })).status, 404, 'GET is not served');
  assert.equal((await fetch(`${base}/json/version`)).status, 404, 'no debugging endpoints');
  const invalid = await post({ url: 'file:///etc/passwd', orgId: 'o', taskId: 't' });
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), { ok: false, code: 'INVALID_TASK' });
  const policy = { policyVersion: 'v1', acceptedVersion: 'v1', robots: 'respect', stopOnChallenge: true, stopOnAuthorizationRequired: true,
    connectorOnlyPlatforms: [], blockedPlatforms: [] };
  const limits = { timeoutMs: 10000, maxRequests: 10, maxBytes: 1048576, maxRedirects: 2, maxResponseBytes: 1048576 };
  const tooLarge = await post({ url: 'https://shop.example/', orgId: 'o', taskId: 't', policy, options: {}, limits: { ...limits, maxBytes: 1e9 } });
  assert.equal(tooLarge.status, 400, 'limits above the service bounds are refused');
  const badSelector = await post({ url: 'https://shop.example/', orgId: 'o', taskId: 't', policy, limits,
    options: { waitFor: 'div:has(> p:has(> a:has(> span:has(> b))))' } });
  assert.equal(badSelector.status, 400);
  const oversized = await fetch(`${base}/render`, { method: 'POST', body: 'x'.repeat(70 * 1024),
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' } });
  assert.equal(oversized.status, 413);
  assert.equal(egressCalls, 0, 'nothing was fetched for a refused task');
});

test('the egress client maps egress statuses, sends no browser state and limits concurrency', async (t) => {
  let active = 0;
  let peak = 0;
  const seen = [];
  const base = await listen(t, http.createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk) => { raw += chunk; });
    request.on('end', () => {
      seen.push({ authorization: request.headers.authorization, cookie: request.headers.cookie, body: JSON.parse(raw) });
      const { url } = JSON.parse(raw);
      active++;
      peak = Math.max(peak, active);
      setTimeout(() => {
        active--;
        const status = { '/unsafe': 422, '/big': 413, '/slow': 504, '/busy': 503 }[new URL(url).pathname];
        if (status) { response.writeHead(status).end(); return; }
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 200, bodyBase64: '', byteLength: 0, headers: {} }));
      }, 80);
    });
  }));
  const egress = egressClient(base, 'egress-token-0123456789abcdef', 2);
  const signal = new AbortController().signal;
  assert.deepEqual(await egress('https://a.example/unsafe', 1000, signal), { error: 'UNSAFE_DESTINATION' });
  assert.deepEqual(await egress('https://a.example/big', 1000, signal), { error: 'RESPONSE_TOO_LARGE' });
  assert.deepEqual(await egress('https://a.example/slow', 1000, signal), { error: 'UPSTREAM_TIMEOUT' });
  assert.deepEqual(await egress('https://a.example/busy', 1000, signal), { error: 'EGRESS_UNAVAILABLE' });
  const pages = await Promise.all(Array.from({ length: 6 }, (_, i) => egress(`https://a.example/${i}`, 1000, signal)));
  assert.ok(pages.every((result) => result.page?.status === 200));
  assert.equal(peak, 2, 'at most two egress requests at a time');
  assert.ok(seen.every((call) => call.authorization === 'Bearer egress-token-0123456789abcdef' && call.cookie === undefined));
  assert.deepEqual(Object.keys(seen[0].body).sort(), ['maxBytes', 'url'], 'only the URL and the byte cap are sent');
  assert.deepEqual(await egressClient('http://127.0.0.1:1', 'egress-token-0123456789abcdef')('https://a.example/', 1000, signal),
    { error: 'EGRESS_UNAVAILABLE' });
});
