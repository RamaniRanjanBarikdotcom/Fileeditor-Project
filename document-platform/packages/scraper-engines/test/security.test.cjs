const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { extract, byGroup, value } = require('./helpers.cjs');

const dist = path.join(__dirname, '..', 'dist');
const sources = fs.readdirSync(dist, { recursive: true }).filter((file) => String(file).endsWith('.js'))
  .map((file) => ({ file: String(file), text: fs.readFileSync(path.join(dist, String(file)), 'utf8') }));
const ALLOWED_IMPORTS = ['@docconv/scraper-core', 'cheerio/slim', 'css-what', 'domhandler', 'parse5', 'parse5-htmlparser2-tree-adapter'];

test('boundary: the engines package has no network, filesystem, process or dynamic-code access', () => {
  assert.ok(sources.length > 10);
  const forbidden = [/require\("(?:node:)?(?:http|https|http2|net|tls|dgram|dns|fs|fs\/promises|child_process|worker_threads|vm|cluster)"\)/,
    /\beval\s*\(/, /\bnew\s+Function\s*\(/, /\bFunction\s*\(\s*['"`]/, /process\.env/, /\bfetch\s*\(/, /XMLHttpRequest|WebSocket/, /require\("undici"\)/];
  for (const { file, text } of sources) for (const pattern of forbidden) assert.equal(pattern.test(text), false, `${file}: ${pattern}`);
  const imported = new Set(sources.flatMap(({ text }) => [...text.matchAll(/require\("([^".][^"]*)"\)/g)].map((match) => match[1])));
  for (const name of imported) assert.ok(ALLOWED_IMPORTS.includes(name), `unexpected import ${name}`);
  const manifest = require('../package.json');
  assert.deepEqual(Object.keys(manifest.dependencies).sort(), ['@docconv/scraper-core', 'cheerio', 'css-what', 'domhandler', 'parse5', 'parse5-htmlparser2-tree-adapter']);
});

test('no script, handler or noscript content runs or leaks into values', async () => {
  let ran = false;
  globalThis.__p02_ran = () => { ran = true; };
  try {
    const html = `<html><body><main><h1 onmouseover="__p02_ran()">T</h1><script>__p02_ran()</script>
      <img src="x" onerror="__p02_ran()"><iframe srcdoc="<script>__p02_ran()</script>"></iframe>
      <svg><script>__p02_ran()</script></svg><p>Body text for the article that is long enough to be read.</p></main></body></html>`;
    const result = await extract(html, { include: ['metadata', 'article', 'headings', 'images'] });
    assert.equal(ran, false);
    assert.equal(JSON.stringify(result.records).includes('__p02_ran'), false);
  } finally {
    globalThis.__p02_ran = undefined;
  }
});

test('remote JSON-LD contexts are never fetched; non-schema.org vocabularies are ignored', async () => {
  const originalFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = async () => { fetched++; throw new Error('no network'); };
  try {
    const html = `<script type="application/ld+json">{"@context":"https://evil.example/context.jsonld","@type":"Product","name":"X"}</script>
      <script type="application/ld+json">{"@context":{"@vocab":"https://schema.org/"},"@type":"Product","name":"Y","sku":"Y1"}</script>`;
    const result = await extract(html);
    assert.equal(fetched, 0);
    assert.deepEqual(byGroup(result, 'product').map((record) => value(record, 'name')), ['Y']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('JSON-LD prototype pollution, excessive depth, size and block counts are contained', async () => {
  const deep = `${'{"a":'.repeat(200)}1${'}'.repeat(200)}`;
  const blocks = Array.from({ length: 80 }, (_, index) => `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Thing","name":"n${index}"}</script>`).join('');
  const html = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"P","__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}}}</script>
    <script type="application/ld+json">${deep}</script>
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"${'x'.repeat(3 * 1024 * 1024)}"}</script>${blocks}`;
  const result = await extract(html);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  assert.ok(byGroup(result, 'product').some((record) => value(record, 'name') === 'P'));
  const codes = result.warnings.map((warning) => warning.code);
  assert.ok(codes.includes('JSON_LD_INVALID') || codes.includes('JSON_LD_TOO_LARGE'), codes.join());
  assert.ok(codes.some((code) => /LIMIT|TOO_MANY|TRUNCATED|SKIPPED/.test(code)), codes.join());
});

test('reference cycles and self-references in @graph terminate', async () => {
  const html = `<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
    {"@type":"Product","@id":"#a","name":"A","isRelatedTo":{"@id":"#b"},"brand":{"@id":"#a"}},
    {"@type":"Product","@id":"#b","name":"B","isRelatedTo":{"@id":"#a"}}]}</script>`;
  const result = await extract(html);
  assert.deepEqual(byGroup(result, 'product').map((record) => value(record, 'name')).sort(), ['A', 'B']);
});

test('microdata itemref loops are bounded', async () => {
  const html = `<div itemscope itemtype="https://schema.org/Product" itemref="a"><span itemprop="name">Loop</span></div>
    <div id="a" itemprop="isRelatedTo" itemscope itemtype="https://schema.org/Product" itemref="a b"><span itemprop="name">Inner</span></div>
    <div id="b"></div>`;
  const result = await extract(html);
  assert.ok(byGroup(result, 'product').some((record) => value(record, 'name') === 'Loop'));
});

test('HTML fragments are sanitised: no handlers, scripts, styles, forms or unsafe URLs', async () => {
  const html = `<div class="d"><a href="javascript:alert(1)" style="x" onclick="x()">a</a><img src="data:image/svg+xml,<svg onload=x()>">
    <form action="/x"><input name="p" value="secret-value"></form><object data="/o"></object><p>kept</p></div>`;
  const result = await extract(html, { schema: { id: 'frag', version: 1, fields: [{ key: 'd', type: 'string', source: { kind: 'css', selector: '.d', extract: 'html' } }] } });
  const fragment = value(byGroup(result, 'custom')[0], 'd');
  assert.match(fragment, /<p>kept<\/p>/);
  assert.equal(/javascript:|onclick|style=|data:image|<form|secret-value|<object/i.test(fragment), false, fragment);
});

test('performance: a large document is processed within bounds and in reasonable time', async () => {
  const rows = Array.from({ length: 3000 }, (_, index) => `<li class="card"><a href="/p/${index}">Item ${index}</a><span class="price">$${index}.00</span><img src="/i/${index}.jpg" alt=""></li>`).join('');
  const html = `<html><head><title>Big</title></head><body><main><h1>Catalogue</h1><ul>${rows}</ul></main></body></html>`;
  const started = performance.now();
  const result = await extract(html, { discover: true, schema: { id: 'big', version: 1, recordSelector: 'li.card',
    fields: [{ key: 'name', type: 'string', source: { kind: 'css', selector: 'a' } }, { key: 'price', type: 'currency', source: { kind: 'css', selector: '.price' } }] } });
  const elapsed = performance.now() - started;
  assert.equal(byGroup(result, 'custom').length, 500);
  assert.equal(byGroup(result, 'link').length, 300);
  assert.equal(byGroup(result, 'image').length, 200);
  assert.ok(result.discoveredFields.length <= 100);
  assert.ok(elapsed < 15_000, `took ${Math.round(elapsed)} ms`);
});

test('a page over the node limit fails the extractor cleanly without leaking content', async () => {
  const html = `<div>${'<i>x</i>'.repeat(5000)}</div><p>needle-content</p>`;
  const result = await extract(html, {}, { limits: { maxNodes: 1000 } });
  assert.ok(['failed', 'partial'].includes(result.outcome), result.outcome);
  assert.ok(result.warnings.some((warning) => warning.code === 'EXTRACTOR_FAILED' || /LIMIT/.test(warning.code)));
  assert.equal(JSON.stringify(result.warnings).includes('needle-content'), false);
});
