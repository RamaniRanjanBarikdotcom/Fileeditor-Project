const assert = require('node:assert/strict');
const test = require('node:test');
const { extract, fixture, byGroup, value, evidenceFor } = require('./helpers.cjs');

const field = (key, source, extra = {}) => ({ key, type: 'string', source, ...extra });
const schema = (fields, extra = {}) => ({ schema: { id: 'test-fields', version: 1, fields, ...extra } });

test('one acquisition serves both extractors, and every value names the artifact and its hash', async () => {
  const result = await extract(fixture('product-jsonld.html'));
  assert.equal(result.acquisitionCalls, 1);
  assert.deepEqual(result.engines?.map((engine) => engine.engineId ?? engine.id).filter(Boolean).sort(), ['html-dom', 'memory-http', 'structured-data']);
  assert.equal(result.artifacts.length, 1);
  for (const item of result.evidence) {
    assert.equal(item.artifactRef, 'artifact:fixture');
    assert.match(item.contentHash, /^sha256:[0-9a-f]{64}$/);
    assert.ok(['html-dom', 'structured-data'].includes(item.engineId));
  }
  const product = byGroup(result, 'product')[0];
  const [skuEvidence] = evidenceFor(result, product, 'sku');
  assert.equal(skuEvidence.method, 'json-ld');
  assert.equal(skuEvidence.locator, 'jsonld[0]["@graph"][0].sku');
});

test('custom CSS fields: every read mode, collections, required and missing values', async () => {
  const html = `<html><body><main>
    <h1 class="t">  Widget   Pro </h1><a class="more" href="/details?id=7">More</a>
    <img class="hero" data-src="/hero.jpg" src="data:image/gif;base64,AAAA">
    <span class="qty">1.234,5</span><span class="flag">in stock</span>
    <div class="desc"><p onclick="steal()">Safe <b>bold</b></p><script>bad()</script></div>
    <ul><li class="c">red</li><li class="c">blue</li></ul>
    <span class="sku" data-sku="W-1">W-1</span></main></body></html>`;
  const result = await extract(html, schema([
    field('title', { kind: 'css', selector: '.t' }, { required: true }),
    field('link', { kind: 'css', selector: 'a.more', extract: 'link' }),
    field('image', { kind: 'css', selector: 'img.hero', extract: 'image' }),
    { key: 'qty', type: 'number', source: { kind: 'css', selector: '.qty', extract: 'number' } },
    { key: 'in_stock', type: 'boolean', source: { kind: 'css', selector: '.flag', extract: 'boolean' } },
    { key: 'on_sale', type: 'boolean', source: { kind: 'css', selector: '.sale', extract: 'boolean' } },
    field('desc', { kind: 'css', selector: '.desc', extract: 'html' }),
    field('colours', { kind: 'css', selector: 'li.c', multiple: true }),
    field('sku', { kind: 'css', selector: '.sku', extract: 'attribute', attribute: 'data-sku' }),
    field('size', { kind: 'css', selector: '.size' }, { required: true }),
  ]), { url: 'https://shop.example/w' });
  const [record] = byGroup(result, 'custom');
  assert.equal(value(record, 'title'), 'Widget Pro');
  assert.equal(value(record, 'link'), 'https://shop.example/details?id=7');
  assert.equal(value(record, 'image'), 'https://shop.example/hero.jpg');
  assert.equal(value(record, 'qty'), 1234.5);
  assert.equal(value(record, 'in_stock'), true);
  assert.equal(value(record, 'on_sale'), false);
  assert.equal(value(record, 'desc').includes('<b>bold</b>'), true);
  assert.equal(/onclick|script|steal|bad\(\)/.test(value(record, 'desc')), false);
  assert.deepEqual(value(record, 'colours'), ['red', 'blue']);
  assert.equal(value(record, 'sku'), 'W-1');
  // Missing stays explicitly missing: no value is invented.
  assert.equal(record.fields.size.status, 'missing');
  assert.equal(record.fields.size.value, null);
  assert.equal(result.outcome, 'partial');
  assert.ok(result.warnings.some((warning) => warning.code === 'REQUIRED_FIELD_MISSING'));
});

test('a value that cannot be coerced is kept raw and marked invalid, never replaced', async () => {
  const result = await extract('<main><span class="n">about ten</span></main>',
    schema([{ key: 'n', type: 'number', source: { kind: 'css', selector: '.n', extract: 'number' } }]));
  const [record] = byGroup(result, 'custom');
  assert.equal(record.fields.n.status, 'invalid');
  assert.equal(record.fields.n.value, 'about ten');
});

test('repeated records follow the record selector and respect maxRecords', async () => {
  const items = Array.from({ length: 12 }, (_, index) => `<li class="row"><b>${index}</b></li>`).join('');
  const result = await extract(`<ul>${items}</ul>`, schema([field('n', { kind: 'css', selector: 'b' })], { recordSelector: 'li.row', maxRecords: 5 }));
  assert.deepEqual(byGroup(result, 'custom').map((record) => value(record, 'n')), ['0', '1', '2', '3', '4']);
  assert.ok(result.warnings.some((warning) => /RECORD/.test(warning.code)));
});

test('a rejected selector is reported, and the rest of the run continues', async () => {
  const result = await extract('<main><h1>x</h1></main>', schema([
    field('bad', { kind: 'css', selector: 'h1::before' }), field('ok', { kind: 'css', selector: 'h1' })]));
  const [record] = byGroup(result, 'custom');
  assert.equal(value(record, 'ok'), 'x');
  assert.equal(record.fields.bad.status, 'missing');
  assert.ok(result.warnings.some((warning) => warning.code === 'SELECTOR_REJECTED'));
});

test('meta fields read <meta> content only', async () => {
  const result = await extract('<head><meta name="author" content="Ana"><meta property="og:type" content="article"></head>',
    schema([field('author', { kind: 'meta', name: 'author' }), field('type', { kind: 'meta', name: 'og:type' })]));
  const [record] = byGroup(result, 'custom');
  assert.equal(value(record, 'author'), 'Ana');
  assert.equal(value(record, 'type'), 'article');
});

test('links: resolved, classified, non-http skipped, bounded', async () => {
  const links = Array.from({ length: 400 }, (_, index) => `<a href="/p/${index}">p${index}</a>`).join('');
  const result = await extract(`<nav><a href="/">Home</a></nav><main><a rel="nofollow" href="https://other.example/x">out</a><a href="javascript:void(0)">js</a>${links}</main>`,
    { include: ['links'] }, { url: 'https://shop.example/' });
  const all = byGroup(result, 'link');
  assert.equal(all.length, 300);
  const out = all.find((record) => value(record, 'url') === 'https://other.example/x');
  assert.equal(value(out, 'internal'), false);
  assert.equal(value(out, 'nofollow'), true);
  assert.equal(all.some((record) => String(value(record, 'url')).startsWith('javascript')), false);
  assert.ok(result.warnings.some((warning) => warning.code === 'LINKS_SKIPPED'));
  assert.ok(result.warnings.some((warning) => /TRUNCATED|LIMIT/.test(warning.code)));
});

test('images: lazy attributes, largest srcset, picture sources; images are not downloaded', async () => {
  const result = await extract(fixture('listing-cards.html'), { include: ['images'] }, { url: 'https://shop.example/running' });
  const urls = byGroup(result, 'image').map((record) => value(record, 'url'));
  assert.deepEqual(urls, ['https://shop.example/img/a.jpg', 'https://shop.example/img/b-800.jpg', 'https://shop.example/img/c.jpg']);
  assert.equal(result.acquisitionCalls, 1);
});

test('forms: structure and labels only, never values', async () => {
  const result = await extract(fixture('tables-forms.html'), { include: ['forms'] }, { url: 'https://shop.example/plans' });
  const text = JSON.stringify(result);
  assert.equal(text.includes('HIDDEN-TOKEN-VALUE'), false);
  assert.equal(text.includes('person@example.org'), false);
  const forms = byGroup(result, 'form');
  assert.equal(forms.length, 2);
  // A javascript: action is not reported as a URL.
  assert.equal(forms[1].fields.action?.value ?? null, null);
});

test('tables: spans expanded, header source observed or generated, layout tables skipped, bounds enforced', async () => {
  const result = await extract(fixture('tables-forms.html'), { include: ['tables'] }, { url: 'https://shop.example/plans' });
  const tables = byGroup(result, 'table');
  assert.equal(tables.length, 3);
  assert.equal(value(tables[0], 'header_source'), 'observed');
  assert.equal(value(tables[1], 'header_source'), 'generated');
  const big = `<table>${Array.from({ length: 1200 }, (_, row) => `<tr><td>${row}</td><td colspan="1000">x</td></tr>`).join('')}</table>`;
  const bounded = await extract(big, { include: ['tables'] });
  const [table] = byGroup(bounded, 'table');
  assert.equal(value(table, 'rows').length, 1000);
  assert.ok(value(table, 'column_count') <= 101);
  assert.ok(bounded.warnings.some((warning) => /TABLE/.test(warning.code)));
});

test('headings keep document order and level', async () => {
  const result = await extract('<h1>A</h1><h3>B</h3><h2>C</h2>', { include: ['headings'] });
  assert.deepEqual(byGroup(result, 'heading').map((record) => [value(record, 'level'), value(record, 'text')]), [[1, 'A'], [3, 'B'], [2, 'C']]);
});

test('metadata keeps conflicting candidates instead of choosing one', async () => {
  const result = await extract(fixture('conflicting-metadata.html'), {}, { url: 'https://maison.example/chaise' });
  const [metadata] = byGroup(result, 'metadata');
  assert.equal(metadata.fields.title.status, 'conflict');
  assert.ok(metadata.fields.title.value.includes('Chaise longue en rotin'));
  assert.ok(metadata.fields.title.evidenceIds.length >= 2);
  assert.equal(metadata.fields.description.status, 'observed');
});

test('JSON-LD: @graph references, malformed blocks reported, breadcrumb ordered, children linked', async () => {
  const result = await extract(fixture('product-jsonld.html'), {}, { url: 'https://shop.example/products/atr2' });
  const [product] = byGroup(result, 'product');
  assert.equal(value(product, 'brand'), 'Northpeak');
  for (const group of ['offer', 'rating', 'review']) assert.equal(byGroup(result, group)[0].parentId, product.id);
  const variants = await extract(fixture('product-group-variants.html'));
  assert.ok(variants.warnings.some((warning) => warning.code === 'JSON_LD_INVALID'));
  assert.ok(variants.warnings.some((warning) => warning.code === 'VARIANT_MISMATCH'));
  // Separate variants are not merged, and no combination is invented.
  assert.equal(byGroup(variants, 'product').length, 2);
  assert.equal(byGroup(variants, 'offer').length, 2);
});

test('publisher claims are labelled as claims, not verified facts', async () => {
  const result = await extract(fixture('product-jsonld.html'));
  assert.ok(result.warnings.some((warning) => warning.code === 'PUBLISHER_CLAIMS'));
  assert.equal(result.records.some((record) => Object.values(record.fields).some((item) => item.status === 'verified')), false);
});

test('paywalled sections are excluded from every output', async () => {
  const result = await extract(fixture('article-paywall.html'));
  const text = JSON.stringify(result);
  assert.equal(text.includes('SECRET PREMIUM'), false);
  assert.equal(text.includes('PAYWALLED FULL TEXT'), false);
  assert.ok(result.warnings.some((warning) => warning.code === 'CONTENT_RESTRICTED'));
});

test('embedded state: keys only, secrets never reported, scripts never run', async () => {
  const before = globalThis.__EVIL__;
  const result = await extract(fixture('state-embedded.html'));
  const text = JSON.stringify(result);
  assert.equal(text.includes('sk-live'), false);
  assert.equal(text.includes('apiKey'), false);
  assert.equal(globalThis.__EVIL__, before);
  assert.equal(globalThis.__INITIAL_STATE__, undefined);
  // An IIFE is code, not data: it is not read.
  assert.equal(byGroup(result, 'embedded-json').some((record) => value(record, 'name') === '__EVIL__'), false);
  const shell = await extract(fixture('app-shell.html'), schema([{ key: 'name', type: 'string', source: { kind: 'json-path', path: '$.props.pageProps.product.name' } },
    { key: 'token', type: 'string', source: { kind: 'json-path', path: '$.props.pageProps.session.token' } }]));
  const [record] = byGroup(shell, 'custom');
  assert.equal(value(record, 'name'), 'Hidden Widget');
  assert.equal(record.fields.token.status, 'missing');
  assert.equal(JSON.stringify(shell).includes('abc-secret'), false);
});

test('rendering diagnostics recommend a browser only from signals, and never launch one', async () => {
  const shell = await extract(fixture('app-shell.html'));
  assert.equal(shell.rendering.assessment, 'dynamic-recommended');
  assert.equal(shell.rendering.recommendation, 'browser-rendering');
  assert.ok(shell.rendering.signals.some((signal) => signal.code === 'APP_SHELL'));
  const article = await extract(fixture('article-news.html'));
  assert.equal(article.rendering.recommendation, 'none');
});

test('field discovery is deterministic and suggests, never fetches', async () => {
  const first = await extract(fixture('product-jsonld.html'), { discover: true });
  const second = await extract(fixture('product-jsonld.html'), { discover: true });
  assert.ok(first.discoveredFields.length > 0);
  assert.deepEqual(first.discoveredFields, second.discoveredFields);
  assert.ok(first.discoveredFields.some((item) => item.key === 'weight'));
  assert.equal(first.acquisitionCalls, 1);
});

test('the same input always gives the same records and evidence', async () => {
  const a = await extract(fixture('faq-event-business.html'), { discover: true });
  const b = await extract(fixture('faq-event-business.html'), { discover: true });
  const strip = (result) => JSON.stringify({ records: result.records, evidence: result.evidence, warnings: result.warnings });
  assert.equal(strip(a), strip(b));
});

test('layout product: nested price elements count once, as the outermost; several prices mean a listing', async () => {
  const page = (body) => `<html><body><main><h1>Desk lamp</h1>${body}</main></body></html>`;
  const heuristic = (result) => byGroup(result, 'product').filter((record) => record.entityType === 'html-heuristic');
  // A price wrapper holding a price element is one price; the outermost element is the evidence.
  const nested = await extract(page('<div class="price-box"><span class="price">$24.00</span></div>'), {});
  assert.equal(heuristic(nested).length, 1);
  assert.equal(value(heuristic(nested)[0], 'price'), 24);
  assert.match(evidenceFor(nested, heuristic(nested)[0], 'price')[0].locator, /div/);
  // Deeper nesting is still one price.
  const deep = await extract(page('<div class="price"><p class="price-now"><b class="amount">$24.00</b></p></div>'), {});
  assert.equal(heuristic(deep).length, 1);
  // Two separate prices (a listing, or a price and a second offer) give no layout product.
  const listing = await extract(page('<p class="price">$24.00</p><p class="price">$30.00</p>'), {});
  assert.equal(heuristic(listing).length, 0);
  // Two separate prices where one of them has a nested price inside: still two outermost prices.
  const mixed = await extract(page('<div class="price"><span class="amount">$24.00</span></div><p class="price">$30.00</p>'), {});
  assert.equal(heuristic(mixed).length, 0);
});
