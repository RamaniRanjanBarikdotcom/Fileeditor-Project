// Phase 03D: declarative browser actions with real Chromium, one fixture per action, on
// every provider. Each action is bounded and reports why it stopped.
const assert = require('node:assert/strict');
const test = require('node:test');
const { renderPage } = require('../dist/scraper/browser/render');
const { PROVIDERS, requireBrowser, syntheticEgress, manager, task, meta } = require('./browser-harness.cjs');

const html = (body) => ({ contentType: 'text/html', body: `<!doctype html><html><head><title>Fixture</title></head><body>${body}</body></html>` });

const PAGES = {
  // A virtualized list: each scroll appends 10 rows and drops the oldest, 35 rows in all.
  'https://shop.example/feed': html(`<ul id="list"></ul><div style="height:3000px"></div><script>
    let next = 0; const list = document.getElementById('list');
    function more() { if (next >= 35) return; for (let i = 0; i < 10 && next < 35; i++) { const li = document.createElement('li');
      li.className = 'item'; li.dataset.id = 'row-' + next; li.textContent = 'Row ' + next; next++; list.appendChild(li); }
      while (list.children.length > 12) list.removeChild(list.firstChild); }
    more(); addEventListener('scroll', () => { if (innerHeight + scrollY >= document.body.scrollHeight - 50) { more();
      document.body.appendChild(Object.assign(document.createElement('div'), { style: 'height:1500px' })); } });</script>`),
  'https://shop.example/endless': html(`<div id="list"></div><script>let n = 0; function add() { for (let i = 0; i < 3; i++) {
    const d = document.createElement('div'); d.className = 'item'; d.dataset.id = 'e' + n; d.textContent = 'Item ' + (n++);
    d.style.height = '400px'; document.getElementById('list').appendChild(d); } } add();
    addEventListener('scroll', () => { if (innerHeight + scrollY >= document.body.scrollHeight - 50) add(); });</script>`),
  'https://shop.example/more': html(`<div id="list"></div><button id="more" type="button">Load more</button>
    <button id="buy" type="button">Buy now</button><script>let n = 0, clicks = 0; function add() { for (let i = 0; i < 5; i++) {
      const d = document.createElement('div'); d.className = 'item'; d.dataset.id = 'm' + n; d.textContent = 'Item ' + (n++);
      document.getElementById('list').appendChild(d); } } add();
    document.getElementById('more').addEventListener('click', () => { add(); if (++clicks >= 3) document.getElementById('more').remove(); });
    document.getElementById('buy').addEventListener('click', () => { document.title = 'BOUGHT'; fetch('/cart', { method: 'POST' }); });</script>`),
  'https://shop.example/p/1': html('<div class="item" data-id="p1">Page one</div><a class="next" href="/p/2">Next</a>'),
  'https://shop.example/p/2': html('<div class="item" data-id="p2">Page two</div><a class="next" href="/p/3">Next</a>'),
  'https://shop.example/p/3': html('<div class="item" data-id="p3">Page three</div><a class="next" href="/p/3">Next</a>'),
  'https://shop.example/expand': html(`<details><summary>Specs</summary><p>Weight 1.2 kg</p></details>
    <button class="toggle" type="button" aria-expanded="false">Show more</button><p id="extra" hidden>Made of steel</p>
    <script>document.querySelector('.toggle').addEventListener('click', (e) => { document.getElementById('extra').hidden = false;
      e.target.setAttribute('aria-expanded', 'true'); });</script>`),
  'https://shop.example/variant': html(`<select id="size"><option value="s">Small</option><option value="l">Large</option></select>
    <span class="price">$10</span><script>document.getElementById('size').addEventListener('change', (e) => {
      document.querySelector('.price').textContent = e.target.value === 'l' ? '$14' : '$10'; });</script>`),
  'https://shop.example/frames': html(`<h1>Outer</h1><iframe src="https://shop.example/frame-inner"></iframe>
    <iframe src="https://other.example/widget"></iframe><div id="host"></div><div id="closed"></div><script>
    document.getElementById('host').attachShadow({ mode: 'open' }).innerHTML = '<span class="price">$7 in shadow</span>';
    document.getElementById('closed').attachShadow({ mode: 'closed' }).innerHTML = '<span>clo' + 'sed secret</span>';</script>`),
  'https://shop.example/frame-inner': html('<p class="spec">Inner frame text</p>'),
  'https://other.example/widget': html('<p class="review">Cross-origin review</p>'),
  'https://shop.example/api-page': html(`<div id="out"></div><script>fetch('/api/product.json').then((r) => r.json())
    .then((d) => { document.getElementById('out').textContent = d.name; });</script>`),
  'https://shop.example/api/product.json': { contentType: 'application/json', body: '{"name":"Kettle","price":19.99,"sessionToken":"x"}' },
  'https://shop.example/slow-selector': html('<p>No price here</p>'),
  // Controls with effects beyond reading, each one leaving a trace if it ever ran.
  'https://shop.example/account': html(`<p id="log"></p>
    <button type="button" class="act">Send message</button><button type="button" class="act">Add to wishlist</button>
    <button type="button" class="act">Account settings</button><button type="button" class="act">Publish review</button>
    <button type="button" class="act" aria-label="Save changes">✓</button>
    <form method="post" action="/profile"><button class="act">Show more</button></form>
    <button type="button" id="sneaky">Show more</button><button type="button" id="poster">Load more</button>
    <a id="away" href="https://elsewhere.example/">Next</a><a id="jsnext" href="#">Next</a>
    <form method="post" action="/settings"><select id="lang" name="language" onchange="this.form.submit()">
      <option value="en">English</option><option value="de">Deutsch</option></select></form>
    <select id="delete" aria-label="Delete account"><option value="no">No</option><option value="yes">Yes</option></select>
    <script>
      for (const b of document.querySelectorAll('.act')) b.addEventListener('click', () => { document.getElementById('log').textContent += 'CLICKED ' + b.textContent; });
      document.getElementById('sneaky').addEventListener('click', () => { location.href = '/account/delete?confirm=1'; });
      document.getElementById('poster').addEventListener('click', () => { fetch('/api/cart', { method: 'POST', body: '{}' }); });
      document.getElementById('jsnext').addEventListener('click', (e) => { e.preventDefault(); location.href = 'https://elsewhere.example/p2'; });
    </script>`),
};

async function renderWith(t, provider, url, options, limits) {
  const executable = requireBrowser(t);
  if (!executable) return null;
  const { egress, calls } = syntheticEgress(PAGES);
  const browsers = manager(provider, executable);
  t.after(() => browsers.shutdown());
  const result = await renderPage(browsers, egress, task(url, { options, ...(limits && { limits: { ...task('x').limits, ...limits } }) }),
    new AbortController().signal, meta(provider));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 500));
  return { result, calls, action: result.rendering.actions[0] };
}

const ids = (htmlText) => [...htmlText.matchAll(/data-id="([^"]+)"/g)].map((match) => match[1]);

for (const provider of PROVIDERS) {
  test(`${provider.id}: infinite scroll keeps rows a virtualized list drops, and stops when nothing new appears`, { timeout: 90_000 }, async (t) => {
    const run = await renderWith(t, provider, 'https://shop.example/feed', { actions: [{ type: 'infinite-scroll', recordSelector: '.item', maxSteps: 10 }] });
    if (!run) return;
    assert.equal(run.action.status, 'done');
    assert.equal(run.action.stopReason, 'no-new-records');
    assert.equal(run.action.records, 35);
    const seen = new Set(ids(run.result.html));
    for (let i = 0; i < 35; i++) assert.ok(seen.has(`row-${i}`), `row-${i} kept`);
    // The 12 rows still in the list are in the DOM; the 23 it dropped are appended from what was collected.
    assert.equal(run.result.rendering.snapshot.collectedRecords, 23);
  });

  test(`${provider.id}: an endless page stops at the step limit`, { timeout: 90_000 }, async (t) => {
    const run = await renderWith(t, provider, 'https://shop.example/endless', { actions: [{ type: 'infinite-scroll', recordSelector: '.item', maxSteps: 4 }] });
    if (!run) return;
    assert.deepEqual([run.action.status, run.action.stopReason, run.action.steps], ['done', 'step-limit', 4]);
    assert.ok(run.action.records <= 3 * 5, 'bounded by the steps');
  });

  test(`${provider.id}: load more clicks until the control is gone; a purchase control is refused`, { timeout: 90_000 }, async (t) => {
    const run = await renderWith(t, provider, 'https://shop.example/more', { actions: [
      { type: 'load-more', selector: '#more', recordSelector: '.item', maxClicks: 10 },
      { type: 'load-more', selector: '#buy', maxClicks: 2 },
    ] });
    if (!run) return;
    assert.deepEqual([run.action.status, run.action.stopReason, run.action.steps, run.action.records], ['done', 'control-gone', 3, 20]);
    const buy = run.result.rendering.actions[1];
    assert.deepEqual([buy.status, buy.stopReason], ['refused', 'control-refused']);
    assert.doesNotMatch(run.result.html, /<title>BOUGHT/);
    assert.ok(!run.calls.includes('https://shop.example/cart'));
  });

  test(`${provider.id}: steps never buy, send, publish, change an account or leave the page`, { timeout: 120_000 }, async (t) => {
    const run = await renderWith(t, provider, 'https://shop.example/account', { actions: [
      { type: 'load-more', selector: '.act', maxClicks: 3 },
      { type: 'expand', selector: '.act', max: 10 },
      { type: 'load-more', selector: '#sneaky', maxClicks: 1 },
      { type: 'load-more', selector: '#poster', maxClicks: 1 },
      { type: 'paginate', nextSelector: '#away', recordSelector: 'p', maxPages: 2 },
      { type: 'paginate', nextSelector: '#jsnext', recordSelector: 'p', maxPages: 2 },
      { type: 'select', selector: '#lang', value: 'de' },
      { type: 'select', selector: '#delete', value: 'yes' },
    ] });
    if (!run) return;
    const [loadMore, expand, sneaky, poster, away, jsNext, language, deletion] = run.result.rendering.actions;
    assert.deepEqual([loadMore.status, loadMore.stopReason], ['refused', 'control-refused'], 'side-effect labels and submit buttons are refused');
    assert.deepEqual([expand.status, expand.stopReason], ['refused', 'control-refused']);
    assert.match(run.result.html, /<p id="log"><\/p>/, 'no refused control was clicked (each would have written to the log)');
    assert.equal(sneaky.status, 'done', 'a harmless-looking button may be clicked ...');
    assert.ok(!run.calls.some((url) => url.includes('/account/delete')), '... but the navigation it starts is refused before any fetch');
    assert.equal(poster.status, 'done');
    assert.ok(!run.calls.includes('https://shop.example/api/cart'), 'a POST never leaves the browser');
    assert.deepEqual([away.status, away.stopReason], ['refused', 'control-refused'], 'a link to another origin is refused');
    assert.equal(jsNext.stopReason, 'no-progress', 'a script that navigates elsewhere is refused and the page stays');
    assert.ok(!run.calls.some((url) => url.startsWith('https://elsewhere.example/')), 'pagination never leaves the origin');
    assert.doesNotMatch(run.result.html, /neterror|main-frame-error/, 'never Chromium\'s error page');
    assert.equal(language.status, 'done', 'choosing an option is allowed ...');
    assert.ok(!run.calls.includes('https://shop.example/settings'), '... but the form it submits is not');
    assert.ok(run.result.rendering.network.blocked.NON_READ_METHOD >= 2, 'the form post and the fetch POST were both refused');
    assert.deepEqual([deletion.status, deletion.stopReason], ['refused', 'control-refused']);
    assert.equal(run.result.finalUrl, 'https://shop.example/account', 'the page never moved');
    assert.ok(run.result.rendering.network.blocked.NAVIGATION_REFUSED >= 2, JSON.stringify(run.result.rendering.network.blocked));
  });

  test(`${provider.id}: pagination follows next links through the guard and stops when the page does not change`, { timeout: 90_000 }, async (t) => {
    const run = await renderWith(t, provider, 'https://shop.example/p/1', { actions: [{ type: 'paginate', nextSelector: 'a.next', recordSelector: '.item', maxPages: 10 }] });
    if (!run) return;
    assert.equal(run.action.status, 'done', JSON.stringify(run.action));
    assert.equal(run.action.stopReason, 'no-progress');
    assert.equal(run.action.records, 3);
    assert.deepEqual(ids(run.result.html).sort(), ['p1', 'p2', 'p3']);
    assert.equal(run.result.finalUrl, 'https://shop.example/p/3');
    assert.ok(run.calls.includes('https://shop.example/p/2') && run.calls.includes('https://shop.example/p/3'));
  });

  test(`${provider.id}: pagination stops at its page limit`, { timeout: 90_000 }, async (t) => {
    const run = await renderWith(t, provider, 'https://shop.example/p/1', { actions: [{ type: 'paginate', nextSelector: 'a.next', recordSelector: '.item', maxPages: 2 }] });
    if (!run) return;
    assert.deepEqual([run.action.stopReason, run.action.records], ['page-limit', 2]);
    assert.ok(!run.calls.includes('https://shop.example/p/3'));
  });

  test(`${provider.id}: expandable content is opened`, { timeout: 90_000 }, async (t) => {
    const run = await renderWith(t, provider, 'https://shop.example/expand', { actions: [{ type: 'expand', selector: 'details, .toggle' }] });
    if (!run) return;
    assert.deepEqual([run.action.status, run.action.stopReason], ['done', 'expanded']);
    assert.match(run.result.html, /<details open/);
    assert.match(run.result.html, /<p id="extra">Made of steel<\/p>/);
  });

  test(`${provider.id}: a variant is selected and the page updates`, { timeout: 90_000 }, async (t) => {
    const run = await renderWith(t, provider, 'https://shop.example/variant', { actions: [{ type: 'select', selector: '#size', value: 'l' }] });
    if (!run) return;
    assert.deepEqual([run.action.status, run.action.stopReason], ['done', 'selected']);
    assert.match(run.result.html, /<span class="price">\$14<\/span>/);
  });

  test(`${provider.id}: frames are inlined and open shadow roots flattened; closed ones stay closed`, { timeout: 90_000 }, async (t) => {
    const run = await renderWith(t, provider, 'https://shop.example/frames', {});
    if (!run) return;
    assert.match(run.result.html, /Inner frame text/);
    assert.match(run.result.html, /Cross-origin review/);
    assert.match(run.result.html, /data-scraper-shadow-root="open"><span class="price">\$7 in shadow<\/span>/);
    assert.doesNotMatch(run.result.html, /closed secret/);
    assert.equal(run.result.rendering.snapshot.framesInlined, 2);
    assert.ok(run.result.rendering.snapshot.shadowRoots >= 1);
  });

  test(`${provider.id}: the page's own JSON responses are observed only when asked`, { timeout: 90_000 }, async (t) => {
    const run = await renderWith(t, provider, 'https://shop.example/api-page', { observeResponses: true, waitFor: '#out:not(:empty)' });
    if (!run) return;
    assert.match(run.result.html, /<div id="out">Kettle<\/div>/);
    assert.match(run.result.html, /<script type="application\/json" id="observed_response_1"[^>]*>\{"name":"Kettle"/);
    assert.equal(run.result.rendering.snapshot.observedResponses, 1);
    const plain = await renderWith(t, provider, 'https://shop.example/api-page', {});
    assert.doesNotMatch(plain.result.html, /observed_response_/);
  });

  test(`${provider.id}: waiting for a selector is bounded`, { timeout: 90_000 }, async (t) => {
    const started = Date.now();
    const run = await renderWith(t, provider, 'https://shop.example/slow-selector', { actions: [{ type: 'wait-for', selector: '.price', timeoutMs: 1000 }] });
    if (!run) return;
    assert.deepEqual([run.action.status, run.action.stopReason], ['stopped', 'timeout']);
    assert.ok(Date.now() - started < 20_000);
  });
}

test('no step type can carry script, a URL to open or an unbounded limit', () => {
  const { browserOptionsSchema } = require('@docconv/scraper-core');
  for (const bad of [
    { actions: [{ type: 'evaluate', script: 'alert(1)' }] },
    { actions: [{ type: 'click', selector: '#buy' }] },
    { actions: [{ type: 'navigate', url: 'https://elsewhere.example/' }] },
    { actions: [{ type: 'load-more', selector: '#more', script: 'x()' }] },
    { actions: [{ type: 'select', selector: '#size', value: 'l', submit: true }] },
    { actions: [{ type: 'scroll', steps: 1000 }] },
    { actions: [{ type: 'paginate', nextSelector: 'a', recordSelector: '.item', maxPages: 100 }] },
    { actions: Array.from({ length: 11 }, () => ({ type: 'scroll' })) },
    { actions: [{ type: 'wait-for', selector: 'javascript:alert(1)' }] },
  ]) assert.equal(browserOptionsSchema.safeParse(bad).success, false, JSON.stringify(bad).slice(0, 80));
  assert.equal(browserOptionsSchema.safeParse({ actions: [{ type: 'scroll', steps: 3 }] }).success, true);
});
