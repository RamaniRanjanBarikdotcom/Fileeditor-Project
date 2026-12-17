const assert = require('node:assert/strict');
const test = require('node:test');
const e = require('../dist');

const bytes = (...values) => Uint8Array.from(values);
const ascii = (text) => new TextEncoder().encode(text);

test('content type parsing rejects malformed headers and keeps the charset', () => {
  assert.deepEqual(e.parseContentType('Text/HTML; Charset="Shift_JIS"'), { mediaType: 'text/html', charset: 'shift_jis' });
  assert.deepEqual(e.parseContentType('not a type'), { mediaType: '', charset: null });
  assert.deepEqual(e.parseContentType(undefined), { mediaType: '', charset: null });
});

test('sniffing: binary signatures override declared text types, generic types are sniffed, specific types are kept', () => {
  assert.equal(e.sniffContent(ascii('%PDF-1.7\n'), 'text/html').mediaType, 'application/pdf');
  assert.equal(e.sniffContent(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d), 'text/html').kind, 'image');
  assert.equal(e.sniffContent(ascii('  <!DOCTYPE html><html>'), 'text/plain').kind, 'html');
  assert.equal(e.sniffContent(ascii('<?xml version="1.0"?><rss version="2.0">'), '').kind, 'feed');
  assert.equal(e.sniffContent(ascii('{"a":1}'), 'application/octet-stream').kind, 'json');
  assert.equal(e.sniffContent(bytes(0x00, 0x01, 0x02, 0x41), '').kind, 'binary');
  const kept = e.sniffContent(ascii('<html>'), 'application/json');
  assert.equal(kept.kind, 'json');
  assert.equal(kept.sniffed, false);
  // Only the first 1024 bytes are inspected.
  assert.equal(e.SNIFF_BYTES, 1024);
  assert.equal(e.sniffContent(ascii(`${' '.repeat(2000)}<html>`), 'text/plain').kind, 'text');
});

test('charset detection order: BOM, header, meta, XML declaration, valid UTF-8, windows-1252', () => {
  assert.deepEqual(e.detectCharset(bytes(0xef, 0xbb, 0xbf, 0x41), 'iso-8859-1', 'html'), { charset: 'utf-8', source: 'bom' });
  assert.equal(e.detectCharset(ascii('<meta charset="utf-8">'), 'shift_jis', 'html').source, 'header');
  const meta = e.detectCharset(ascii('<html><head><meta http-equiv="Content-Type" content="text/html; charset=Shift_JIS">'), null, 'html');
  assert.deepEqual(meta, { charset: 'shift_jis', source: 'meta' });
  assert.equal(e.detectCharset(ascii('<?xml version="1.0" encoding="ISO-8859-1"?><r/>'), null, 'xml').source, 'xml-declaration');
  assert.equal(e.detectCharset(new TextEncoder().encode('<p>café</p>'), null, 'html').charset, 'utf-8');
  assert.equal(e.detectCharset(bytes(0x3c, 0x70, 0x3e, 0x63, 0x61, 0x66, 0xe9), null, 'html').charset, 'windows-1252');
  // A UTF-16 label inside ASCII-compatible markup cannot be true: it means UTF-8.
  assert.equal(e.detectCharset(ascii('<meta charset="utf-16">'), null, 'html').charset, 'utf-8');
  assert.equal(e.normalizeCharset('latin1'), 'windows-1252');
  assert.equal(e.normalizeCharset('no-such-charset'), null);
});

test('decoding Shift_JIS, windows-1252 and UTF-8 bytes', () => {
  // 日本 in Shift_JIS.
  assert.equal(e.decodeText(bytes(0x93, 0xfa, 0x96, 0x7b), 'shift_jis'), '日本');
  assert.equal(e.decodeText(bytes(0x80, 0x20, 0xe9), 'windows-1252'), '€ é');
  assert.equal(e.decodeText(bytes(0xef, 0xbb, 0xbf, 0x41), 'utf-8'), 'A');
});

test('values: URLs are http(s) only and never carry credentials', () => {
  assert.equal(e.resolveHttpUrl('/a?b=1#c', 'https://x.example/p/q'), 'https://x.example/a?b=1#c');
  assert.equal(e.resolveHttpUrl('javascript:alert(1)', 'https://x.example/'), null);
  assert.equal(e.resolveHttpUrl('data:text/html,hi', 'https://x.example/'), null);
  assert.equal(e.resolveHttpUrl('mailto:a@b.example', 'https://x.example/'), null);
  assert.equal(e.resolveHttpUrl('https://user:pw@x.example/', 'https://x.example/'), null);
  assert.equal(e.resolveHttpUrl('', 'https://x.example/'), null);
});

test('values: srcset, numbers, prices, booleans, dates, keys', () => {
  const set = e.parseSrcset('/a.jpg 400w, /b.jpg 800w, data:x 1x', 'https://x.example/');
  assert.deepEqual(set.map((item) => item.url), ['https://x.example/a.jpg', 'https://x.example/b.jpg']);
  assert.equal(e.parseLocaleNumber('1.234,56'), 1234.56);
  assert.equal(e.parseLocaleNumber('1,234.56'), 1234.56);
  assert.equal(e.parseLocaleNumber("1'234.50"), 1234.5);
  assert.equal(e.parseLocaleNumber('=1+1'), null);
  assert.equal(e.parseLocaleNumber('2*3'), null);
  assert.equal(e.parseLocaleNumber('no digits'), null);
  const euro = e.parsePrice('€129,90');
  assert.equal(euro.amount, 129.9);
  assert.equal(euro.currency, 'EUR');
  assert.equal(e.parsePrice('USD 10.00').currency, 'USD');
  // "$" is shared by many currencies: no code is invented for it.
  assert.equal(e.parsePrice('$10').currency ?? null, null);
  assert.equal(e.parseBooleanText('Yes'), true);
  assert.equal(e.parseBooleanText('false'), false);
  assert.equal(e.parseBooleanText('maybe'), null);
  assert.equal(e.parseIsoDate('2026-11-30T08:00:00Z'), '2026-11-30T08:00:00Z');
  assert.equal(e.parseIsoDate('30 November'), null);
  assert.equal(e.schemaTerm('https://schema.org/InStock'), 'InStock');
  assert.equal(e.fieldKeyFrom('priceCurrency'), 'price_currency');
  assert.equal(e.fieldKeyFrom('Battery life:'), 'battery_life');
  assert.equal(e.fieldKeyFrom('!!!'), null);
});

test('limits can only be narrowed', () => {
  const limits = e.resolveLimits({ maxRecords: 10, maxNodes: 10_000_000, maxLinks: -1, maxImages: Number.NaN });
  assert.equal(limits.maxRecords, 10);
  assert.equal(limits.maxNodes, e.DEFAULT_LIMITS.maxNodes);
  assert.equal(limits.maxLinks, e.DEFAULT_LIMITS.maxLinks);
  assert.equal(limits.maxImages, e.DEFAULT_LIMITS.maxImages);
  assert.ok(Object.isFrozen(e.DEFAULT_LIMITS));
  assert.equal(e.truncate('abcdef', 4), 'abc…');
});

test('selectors: an allowlist of pseudo-classes, no pseudo-elements, bounded size', () => {
  const limits = e.DEFAULT_LIMITS;
  for (const ok of ['div:has(> img)', '.price', 'main h1', 'li.card:nth-child(2) > a[href^="/p/"]', 'tr:not(.ad) td', 'a:first-of-type']) {
    assert.doesNotThrow(() => e.validateSelector(ok, limits), ok);
  }
  for (const bad of ['', 'p::before', 'a:hover', ':is(:is(:is(:is(a))))', 'a,'.repeat(9) + 'a', 'a '.repeat(40), 'a[', '<script>']) {
    assert.throws(() => e.validateSelector(bad, limits), e.SelectorRejectedError, bad);
  }
});

test('document loading enforces size and node limits', () => {
  assert.throws(() => e.loadDocument('<p>x</p>'.repeat(100), 'https://x.example/', { maxHtmlChars: 50, maxNodes: 1000 }), e.LimitExceededError);
  assert.throws(() => e.loadDocument('<p>x</p>'.repeat(100), 'https://x.example/', { maxHtmlChars: 100_000, maxNodes: 50 }), /too many elements/);
  const loaded = e.loadDocument('<base href="https://cdn.example/b/"><p>x</p>', 'https://x.example/', e.DEFAULT_LIMITS);
  assert.equal(loaded.baseUrl, 'https://cdn.example/b/');
  const unsafeBase = e.loadDocument('<base href="javascript:x"><p>x</p>', 'https://x.example/', e.DEFAULT_LIMITS);
  assert.equal(unsafeBase.baseUrl, 'https://x.example/');
});
