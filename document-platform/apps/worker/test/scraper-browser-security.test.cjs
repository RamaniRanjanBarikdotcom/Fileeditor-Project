// Phase 03A: the scraper browser's security boundary, with real Chromium, for every
// provider behind the shared contract (SD-010, SD-021). See browser-harness.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { renderPage } = require('../dist/scraper/browser/render');
const { assertSafeArgs, launchConfig, CHROMIUM_ARGS, headedAllowed } = require('../dist/scraper/browser/launch-options');
const { PROVIDERS, requireBrowser, syntheticEgress, trapServer, manager, task, meta } = require('./browser-harness.cjs');

test('launch configuration keeps the sandbox and refuses weakening switches', () => {
  const config = launchConfig({}, '/usr/bin/chromium');
  assert.equal(config.headless, true);
  for (const arg of config.args) assert.doesNotMatch(arg, /no-sandbox|disable-setuid-sandbox|remote-debugging|user-data-dir|disable-web-security/);
  for (const bad of ['--no-sandbox', '--disable-popup-blocking', '--disable-setuid-sandbox', '--remote-debugging-port=9222', '--disable-web-security', '--user-data-dir=/tmp/x']) {
    assert.throws(() => assertSafeArgs([...CHROMIUM_ARGS, bad]), /not allowed/);
  }
  assert.ok(CHROMIUM_ARGS.includes('--proxy-server=http://127.0.0.1:1'), 'dead-end proxy behind interception');
  // Headed windows only on explicit request, never in production.
  assert.equal(headedAllowed({ SCRAPER_BROWSER_HEADED: '1', NODE_ENV: 'production' }), false);
  assert.equal(headedAllowed({}), false);
  assert.equal(headedAllowed({ SCRAPER_BROWSER_HEADED: '1', NODE_ENV: 'development' }), true);
});

for (const provider of PROVIDERS) {
  test(`${provider.id}: every request goes through the egress; nothing reaches internal addresses`, { timeout: 90_000 }, async (t) => {
    const executable = requireBrowser(t);
    if (!executable) return;
    const trap = await trapServer(t);
    const internal = `http://127.0.0.1:${trap.port}`;
    const page = `<!doctype html><html><head>
      <link rel="stylesheet" href="${internal}/style.css"><link rel="prefetch" href="${internal}/prefetch">
      <script src="${internal}/script.js"></script><script src="https://cdn.example/lib.js"></script></head>
      <body><h1>Probe</h1><img src="${internal}/img.png"><iframe src="${internal}/frame"></iframe>
      <iframe src="http://2130706433:${trap.port}/decimal"></iframe>
      <script>
        fetch('${internal}/fetch').catch(() => {});
        fetch('${internal}/no-cors', { mode: 'no-cors' }).catch(() => {});
        fetch('https://shop.example/api', { method: 'POST', body: 'x' }).catch(() => {});
        const x = new XMLHttpRequest(); x.open('GET', '${internal}/xhr'); x.send();
        try { new WebSocket('ws://127.0.0.1:${trap.port}/ws'); } catch (e) {}
        try { new WebSocket('wss://shop.example/ws'); } catch (e) {}
        try { new EventSource('${internal}/events'); } catch (e) {}
        try { navigator.sendBeacon('${internal}/beacon', 'x'); } catch (e) {}
        try { new Worker('${internal}/worker.js'); } catch (e) {}
        try { navigator.serviceWorker && navigator.serviceWorker.register('/sw.js').catch(() => {}); } catch (e) {}
        document.cookie = 'session=secret; path=/';
      </script></body></html>`;
    const { egress, calls } = syntheticEgress({
      'https://shop.example/probe': { body: page, contentType: 'text/html' },
      'https://cdn.example/lib.js': { body: 'window.cdn = 1;', contentType: 'application/javascript' },
    });
    const browsers = manager(provider, executable);
    t.after(() => browsers.shutdown());
    const result = await renderPage(browsers, egress, task('https://shop.example/probe', { options: { loadImages: true } }),
      new AbortController().signal, meta(provider));
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(trap.hits, [], 'no connection reached the internal server');
    assert.ok(calls.includes('https://cdn.example/lib.js'), 'allowed subresources are fetched through the egress');
    assert.ok(calls.every((url) => /^https?:/.test(url)));
    assert.ok(!calls.includes('https://shop.example/api'), 'a POST is never sent to the egress');
    const blocked = result.rendering.network.blocked;
    assert.ok(blocked.NON_READ_METHOD >= 1, JSON.stringify(blocked));
    assert.ok(blocked.UNSAFE_DESTINATION >= 3, JSON.stringify(blocked));
    assert.ok(result.rendering.network.webSockets >= 1, 'WebSocket attempts are seen and refused');
    assert.match(result.html, /<h1>Probe<\/h1>/);
  });

  test(`${provider.id}: popups, service workers, private ranges and the metadata address never get through`, { timeout: 90_000 }, async (t) => {
    const executable = requireBrowser(t);
    if (!executable) return;
    const trap = await trapServer(t);
    // Only the synthetic egress sees these URLs; it refuses private, link-local and loopback hosts
    // without connecting anywhere, so no real metadata service or private host is ever contacted.
    const internal = ['http://169.254.169.254/latest/meta-data/', 'http://10.0.0.5/admin', 'http://192.168.1.1/',
      'http://172.16.0.1/', `http://localhost:${trap.port}/by-name`, `http://[::1]:${trap.port}/v6`];
    const page = `<!doctype html><h1>Probe</h1><p id="sw"></p><p id="popup">pending</p>
      <iframe src="https://frames.example/inner"></iframe>
      <script>
        for (const url of ${JSON.stringify(internal)}) fetch(url).catch(() => {});
        const w = window.open('http://127.0.0.1:${trap.port}/popup'); document.getElementById('popup').textContent = w ? 'opened' : 'refused';
        window.open('https://popup.example/landing');
        if (navigator.serviceWorker) {
          navigator.serviceWorker.register('/sw.js').then(() => 'registered', (e) => 'refused')
            .then(async (outcome) => { const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
              document.getElementById('sw').textContent = outcome + ' ' + regs.length; });
        } else { document.getElementById('sw').textContent = 'unavailable 0'; }
      </script>`;
    const { egress, calls } = syntheticEgress({
      'https://shop.example/probe': { body: page, contentType: 'text/html' },
      'https://shop.example/sw.js': { body: `self.addEventListener('fetch', () => {}); fetch('http://127.0.0.1:${trap.port}/from-sw');`,
        contentType: 'application/javascript' },
      'https://frames.example/inner': { contentType: 'text/html', body: `<!doctype html><p>frame</p><script>
        fetch('http://169.254.169.254/latest/api/token').catch(() => {}); top.location = 'http://127.0.0.1:${trap.port}/hijack';
        </script>` },
      'https://popup.example/landing': { contentType: 'text/html', body: '<p>popup</p>' },
    });
    const browsers = manager(provider, executable);
    t.after(() => browsers.shutdown());
    const result = await renderPage(browsers, egress, task('https://shop.example/probe', { options: { waitFor: "#sw:not(:empty)" } }),
      new AbortController().signal, meta(provider));
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(trap.hits, [], 'nothing reached the loopback server: not a popup, a frame, a worker nor a fetch');
    for (const url of internal) assert.ok(calls.includes(url), `${url} went to the egress, which refused it`);
    assert.ok(calls.includes('http://169.254.169.254/latest/api/token'), 'a frame request goes through the egress too');
    assert.ok(result.rendering.network.blocked.UNSAFE_DESTINATION >= internal.length, JSON.stringify(result.rendering.network.blocked));
    assert.match(result.html, /<p id="popup">refused<\/p>/, 'the popup blocker refuses window.open without a user gesture');
    assert.ok(!calls.includes('https://popup.example/landing'), 'no popup was loaded');
    assert.match(result.html, /<p id="sw">(?:refused|unavailable|registered) 0<\/p>/, 'no service worker stays registered');
    assert.ok(!calls.some((url) => url.endsWith('/from-sw')), 'no service worker code ran');
    assert.equal(result.finalUrl, 'https://shop.example/probe', 'a frame cannot move the page');
    assert.equal(browsers.health().activeContexts, 0, 'every context was released');
  });

  test(`${provider.id}: downloads are refused and nothing is written`, { timeout: 60_000 }, async (t) => {
    const executable = requireBrowser(t);
    if (!executable) return;
    const name = `scraper-download-probe-${process.pid}-${Date.now()}.bin`;
    const { egress, calls } = syntheticEgress({
      'https://files.example/report.zip': { body: 'PK\u0003\u0004zipdata', contentType: 'application/zip' },
      'https://files.example/page': { contentType: 'text/html', body: `<!doctype html><p>File</p>
        <a id="d" download="${name}" href="data:application/octet-stream;base64,AAAA">get</a>
        <script>setTimeout(() => document.getElementById('d').click(), 50);</script>` },
    });
    const browsers = manager(provider, executable);
    t.after(() => browsers.shutdown());
    // A navigation to a file never reaches the browser.
    const direct = await renderPage(browsers, egress, task('https://files.example/report.zip'), new AbortController().signal, meta(provider));
    assert.equal(direct.ok, false);
    assert.equal(direct.code, 'UNSUPPORTED_CONTENT');
    assert.equal(direct.rendering.network.blocked.DOWNLOAD_BLOCKED, 1);
    // A download the page starts itself is denied by the browser context.
    const page = await renderPage(browsers, egress, task('https://files.example/page'), new AbortController().signal, meta(provider));
    assert.equal(page.ok, true);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    for (const folder of [path.join(os.homedir(), 'Downloads'), os.tmpdir(), process.cwd()]) {
      assert.equal(fs.existsSync(path.join(folder, name)), false, `no file written to ${folder}`);
    }
    assert.ok(calls.every((url) => !url.startsWith('data:')));
  });

  test(`${provider.id}: each task gets a fresh context; nothing leaks between workspaces`, { timeout: 60_000 }, async (t) => {
    const executable = requireBrowser(t);
    if (!executable) return;
    const { egress } = syntheticEgress({
      'https://site.example/set': { contentType: 'text/html', body: `<!doctype html><p id="out">set</p><script>
        document.cookie = 'token=org-a-secret; path=/'; localStorage.setItem('k', 'org-a-secret'); sessionStorage.setItem('s', 'org-a-secret');
        </script>` },
      'https://site.example/read': { contentType: 'text/html', body: `<!doctype html><p id="out"></p><script>
        document.getElementById('out').textContent = 'cookie=[' + document.cookie + '] local=[' + localStorage.getItem('k') + '] session=[' + sessionStorage.getItem('s') + ']';
        </script>` },
    });
    const browsers = manager(provider, executable);
    t.after(() => browsers.shutdown());
    const first = await renderPage(browsers, egress, task('https://site.example/set', { orgId: 'org-a' }), new AbortController().signal, meta(provider));
    assert.equal(first.ok, true);
    // Same browser process, another workspace, at the same origin.
    const second = await renderPage(browsers, egress, task('https://site.example/read', { orgId: 'org-b' }), new AbortController().signal, meta(provider));
    assert.equal(second.ok, true);
    assert.match(second.html, /cookie=\[\] local=\[null\] session=\[null\]/);
    assert.doesNotMatch(second.html, /org-a-secret/);
    // The same workspace does not inherit state either: contexts are never reused.
    const third = await renderPage(browsers, egress, task('https://site.example/read', { orgId: 'org-a' }), new AbortController().signal, meta(provider));
    assert.match(third.html, /cookie=\[\] local=\[null\]/);
    assert.equal(browsers.health().activeContexts, 0);
    assert.equal(browsers.health().launches, 1, 'one browser served all three tasks');
  });

  test(`${provider.id}: a lease can only be released by its own workspace`, { timeout: 60_000 }, async (t) => {
    const executable = requireBrowser(t);
    if (!executable) return;
    const browsers = manager(provider, executable);
    t.after(() => browsers.shutdown());
    const lease = await browsers.acquireContext({ orgId: 'org-a', taskId: 't1' }, require('../dist/scraper/browser/launch-options').DEFAULT_CONTEXT,
      new AbortController().signal);
    await assert.rejects(browsers.releaseContext(lease, 'org-b'), /another workspace/);
    assert.equal(browsers.health().activeContexts, 1);
    await browsers.releaseContext(lease, 'org-a');
    assert.equal(browsers.health().activeContexts, 0);
  });

  test(`${provider.id}: robots.txt, restricted and social redirects stop navigation`, { timeout: 60_000 }, async (t) => {
    const executable = requireBrowser(t);
    if (!executable) return;
    const { egress, calls } = syntheticEgress({
      'https://deny.example/robots.txt': { contentType: 'text/plain', body: 'User-agent: *\nDisallow: /private' },
      'https://deny.example/private/page': { contentType: 'text/html', body: '<p>secret</p>' },
      'https://hop.example/to-social': { status: 302, location: 'https://www.instagram.com/someone' },
      'https://hop.example/to-internal': { status: 302, location: 'http://10.0.0.5/admin' },
    });
    const browsers = manager(provider, executable);
    t.after(() => browsers.shutdown());
    const denied = await renderPage(browsers, egress, task('https://deny.example/private/page'), new AbortController().signal, meta(provider));
    assert.deepEqual([denied.ok, denied.code], [false, 'ROBOTS_DENIED']);
    assert.ok(!calls.includes('https://deny.example/private/page'), 'a disallowed page is never fetched');
    const social = await renderPage(browsers, egress, task('https://hop.example/to-social'), new AbortController().signal, meta(provider));
    assert.deepEqual([social.ok, social.code], [false, 'CONNECTOR_UNAVAILABLE']);
    assert.ok(!calls.some((url) => url.includes('instagram.com/someone')));
    const internal = await renderPage(browsers, egress, task('https://hop.example/to-internal'), new AbortController().signal, meta(provider));
    assert.equal(internal.ok, false);
    assert.ok(['UNSAFE_DESTINATION', 'POLICY_RESTRICTED', 'REDIRECT_RESTRICTED'].includes(internal.code), internal.code);
  });

  test(`${provider.id}: redirects are followed by the router, never by the browser`, { timeout: 60_000 }, async (t) => {
    const executable = requireBrowser(t);
    if (!executable) return;
    const trap = await trapServer(t);
    const { egress, calls } = syntheticEgress({
      'https://a.example/start': { status: 301, location: 'https://b.example/middle' },
      'https://b.example/middle': { status: 302, location: '/final' },
      'https://b.example/final': { contentType: 'text/html', body: `<!doctype html><h1>Final</h1>
        <script src="https://a.example/hop.js"></script><img src="https://a.example/hop.png"><p id="href"></p>
        <script>document.getElementById('href').textContent = location.href;</script>` },
      'https://a.example/hop.js': { status: 302, location: 'http://127.0.0.1:' + trap.port + '/stolen.js' },
      'https://a.example/hop.png': { status: 302, location: 'https://c.example/img.png' },
      'https://c.example/img.png': { contentType: 'image/png', body: 'png' },
      'https://loop.example/a': { status: 302, location: 'https://loop.example/b' },
      'https://loop.example/b': { status: 302, location: 'https://loop.example/a' },
      'https://hop.example/to-private-redirect': { status: 302, location: 'http://127.0.0.1:' + trap.port + '/admin' },
    });
    const browsers = manager(provider, executable);
    t.after(() => browsers.shutdown());
    const followed = await renderPage(browsers, egress, task('https://a.example/start', { options: { loadImages: true } }),
      new AbortController().signal, meta(provider));
    assert.equal(followed.ok, true, JSON.stringify(followed));
    assert.equal(followed.finalUrl, 'https://b.example/final');
    assert.match(followed.html, /<p id="href">https:\/\/b\.example\/final<\/p>/, 'the page runs at its final URL');
    assert.deepEqual(followed.redirects.map((hop) => hop.to), ['https://b.example/middle', 'https://b.example/final']);
    assert.ok(calls.includes('https://c.example/img.png'), 'a subresource redirect is followed through the egress');
    assert.ok(followed.rendering.network.blocked.UNSAFE_DESTINATION >= 1, 'a subresource redirect to an internal address is refused');
    const looped = await renderPage(browsers, egress, task('https://loop.example/a', { limits: { ...task('x').limits, maxRedirects: 5 } }),
      new AbortController().signal, meta(provider));
    assert.deepEqual([looped.ok, looped.code], [false, 'RESOURCE_LIMIT_EXCEEDED']);
    const privateHop = await renderPage(browsers, egress, task('https://hop.example/to-private-redirect'), new AbortController().signal, meta(provider));
    assert.equal(privateHop.ok, false);
    assert.deepEqual(trap.hits, [], 'no hop reached the internal server');
  });

  test(`${provider.id}: deadline and cancellation stop a hostile page and free the context`, { timeout: 90_000 }, async (t) => {
    const executable = requireBrowser(t);
    if (!executable) return;
    const { egress } = syntheticEgress({
      'https://loop.example/': { contentType: 'text/html', body: '<!doctype html><p>busy</p><script>setTimeout(() => { for (;;) {} }, 100);</script>' },
      'https://slow.example/': { contentType: 'text/html', body: '<p>slow</p>', delayMs: 20_000 },
      'https://ok.example/': { contentType: 'text/html', body: '<!doctype html><p>fine</p>' },
    });
    const browsers = manager(provider, executable);
    t.after(() => browsers.shutdown());
    let started = Date.now();
    const looped = await renderPage(browsers, egress, task('https://loop.example/', { limits: { ...task('x').limits, timeoutMs: 6_000 } }),
      new AbortController().signal, meta(provider));
    assert.equal(looped.ok, false);
    assert.equal(looped.code, 'RENDER_TIMEOUT');
    assert.ok(Date.now() - started < 15_000, `stopped in ${Date.now() - started} ms`);
    const controller = new AbortController();
    started = Date.now();
    setTimeout(() => controller.abort(), 1_000);
    const cancelled = await renderPage(browsers, egress, task('https://slow.example/'), controller.signal, meta(provider));
    assert.deepEqual([cancelled.ok, cancelled.code], [false, 'CANCELLED']);
    assert.ok(Date.now() - started < 8_000);
    assert.equal(browsers.health().activeContexts, 0, 'contexts are released after timeout and cancellation');
    const after = await renderPage(browsers, egress, task('https://ok.example/'), new AbortController().signal, meta(provider));
    assert.equal(after.ok, true, 'the service keeps working');
  });

  test(`${provider.id}: a killed browser is relaunched for the next task`, { timeout: 60_000 }, async (t) => {
    const executable = requireBrowser(t);
    if (!executable) return;
    const { egress } = syntheticEgress({ 'https://ok.example/': { contentType: 'text/html', body: '<!doctype html><p>fine</p>' } });
    const browsers = manager(provider, executable);
    t.after(() => browsers.shutdown());
    assert.equal((await renderPage(browsers, egress, task('https://ok.example/'), new AbortController().signal, meta(provider))).ok, true);
    const before = browsers.health();
    assert.ok(before.pid, "the provider knows the browser process");
    browsers.kill();
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.throws(() => process.kill(before.pid, 0), /ESRCH/, "the old browser process is gone");
    const next = await renderPage(browsers, egress, task('https://ok.example/'), new AbortController().signal, meta(provider));
    assert.equal(next.ok, true, JSON.stringify(next));
    assert.equal(browsers.health().launches, before.launches + 1);
    assert.notEqual(browsers.health().pid, before.pid);
  });
}
