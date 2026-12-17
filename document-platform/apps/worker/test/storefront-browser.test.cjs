// Real Chromium against the existing storefront renderer's network boundary
// (docs/scraper/DECISIONS.md SD-021). A fixture storefront page tries to reach a
// loopback "victim" server through every request type it can make; the victim
// counts TCP connections and must see none. Only loopback servers are used.
// Needs Chromium: set PUPPETEER_EXECUTABLE_PATH or have Puppeteer's browser
// installed. With WORKER_REQUIRE_NATIVE_TOOLS=1 (CI, worker image) a missing
// browser fails the test instead of skipping it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const test = require('node:test');
const { renderStorefront } = require('../dist/storefront-renderer');

async function browserPath() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;
  try {
    // A string in older Puppeteer releases, a Promise in newer ones.
    return String(await require('puppeteer').executablePath());
  } catch {
    return '';
  }
}

async function listen(t, server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  return server.address().port;
}

test('Chromium cannot reach internal addresses from a rendered page (real browser)', { timeout: 60_000 }, async (t) => {
  const executable = await browserPath();
  if (!executable || !fs.existsSync(executable)) {
    if (process.env.WORKER_REQUIRE_NATIVE_TOOLS === '1') assert.fail(`Chromium is required but not found (${executable || 'unset'}).`);
    t.skip('Chromium is not installed; set PUPPETEER_EXECUTABLE_PATH (required in CI and the worker image).');
    return;
  }
  process.env.PUPPETEER_EXECUTABLE_PATH = executable;

  const victimHits = [];
  const victim = http.createServer((request, response) => { victimHits.push(request.url); response.end('internal secret'); });
  let victimConnections = 0;
  victim.on('connection', () => { victimConnections++; });
  victim.on('upgrade', (request, socket) => { victimHits.push(`upgrade ${request.url}`); socket.destroy(); });
  const port = await listen(t, victim);
  const inside = `127.0.0.1:${port}`;

  const page = `<!doctype html><html><head><title>Storefront</title>
<link rel="stylesheet" href="http://localhost:${port}/style.css">
<link rel="prefetch" href="http://${inside}/prefetch">
<script src="http://${inside}/script.js"></script>
<script src="/app.js"></script>
</head><body>
<img src="http://${inside}/image.png">
<iframe src="http://${inside}/frame"></iframe>
<iframe src="http://2130706433:${port}/decimal"></iframe>
<script>
  const attempt = (name, run) => { try { Promise.resolve(run()).catch(() => {}); } catch {} };
  attempt('fetch', () => fetch('http://${inside}/fetch'));
  attempt('no-cors', () => fetch('http://${inside}/no-cors', { mode: 'no-cors' }));
  attempt('xhr', () => { const x = new XMLHttpRequest(); x.open('GET', 'http://${inside}/xhr'); x.send(); });
  attempt('websocket', () => new WebSocket('ws://${inside}/socket'));
  attempt('eventsource', () => new EventSource('http://${inside}/events'));
  attempt('beacon', () => navigator.sendBeacon('http://${inside}/beacon', 'x'));
  attempt('worker', () => new Worker('http://${inside}/worker.js'));
</script>
</body></html>`;
  const storefront = http.createServer((request, response) => {
    if (request.url === '/app.js') {
      response.writeHead(200, { 'content-type': 'text/javascript' }).end("document.documentElement.dataset.rendered = 'yes';");
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
  });
  const storefrontPort = await listen(t, storefront);

  // Stand-in for public DNS: the fixture host is served by the local storefront.
  // Every other address goes to the real transport, so a policy failure would reach the victim.
  const request = http.request.bind(http);
  const forwarded = [];
  t.mock.method(http, 'request', (url, options, callback) => {
    if (url.hostname === 'storefront.example') {
      return request(new URL(url.pathname + url.search, `http://127.0.0.1:${storefrontPort}`), { ...options, lookup: undefined }, callback);
    }
    // Puppeteer's own DevTools connection passes an options object, not a URL.
    forwarded.push(url instanceof URL ? url.href : `${url?.hostname ?? url?.host ?? ''}:${url?.port ?? ''}${url?.path ?? ''}`);
    return request(url, options, callback);
  });

  const blocked = [];
  const rendered = await renderStorefront('http://storefront.example/', AbortSignal.timeout(45_000), (event) => blocked.push(event));
  // Let anything the page started late settle before counting.
  await new Promise((resolve) => setTimeout(resolve, 1000));

  assert.match(rendered.html, /data-rendered="yes"/, 'the same-origin script ran, so the page really rendered');
  assert.equal(rendered.status, 200);
  assert.deepEqual(victimHits, [], 'no request reached the internal server');
  assert.equal(victimConnections, 0, 'no TCP connection reached the internal server');
  assert.ok(blocked.length > 0, 'the policy recorded the blocked internal destinations');
  assert.deepEqual(forwarded.filter((href) => href.includes(String(port))), [], 'no internal address was handed to the transport');
});
