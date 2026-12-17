const assert = require('node:assert/strict');
const test = require('node:test');
const { extractionOptions, sameJson } = require('../dist/products/scraper/scraper.module');

const url = 'https://shop.example/p';
const css = (key, selector, extra = {}) => ({ key, type: 'string', source: { kind: 'css', selector, extract: 'text' }, ...extra });

test('stored extraction options compare equal whatever order Postgres returns their keys in', () => {
  const stored = extractionOptions(url, { fields: [css('sku', '.sku')], recordSelector: 'li' });
  const reverse = (value) => (Array.isArray(value) ? value.map(reverse)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).reverse().map((key) => [key, reverse(value[key])])) : value);
  const reordered = reverse(stored);
  assert.notEqual(JSON.stringify(reordered), JSON.stringify(stored), 'the reordering is real');
  const fromJsonb = { discover: true, schema: { version: 1, id: 'user-fields', recordSelector: 'li',
    fields: [{ source: { selector: '.sku', kind: 'css', extract: 'text' }, type: 'string', key: 'sku' }] } };
  assert.equal(sameJson(fromJsonb, stored), true);
  assert.equal(sameJson(reordered, stored), true);
  assert.equal(sameJson({ a: [1, 2] }, { a: [2, 1] }), false, 'array order still matters');
  assert.equal(sameJson(null, {}), false);
});

test('extraction options accept declarative fields only and build the contract schema', () => {
  const stored = extractionOptions(url, { fields: [css('sku', '.sku', { required: true })], include: ['metadata'], discover: false });
  assert.deepEqual(stored.schema.fields[0].key, 'sku');
  assert.equal(stored.schema.id, 'user-fields');
  assert.deepEqual(stored.include, ['metadata']);
  assert.equal(stored.discover, false);
  assert.deepEqual(extractionOptions(url, undefined), { discover: true });
  const refused = [
    [{ template: '{{x}}' }, /Unknown extraction option/],
    [{ fields: Array.from({ length: 51 }, (_, index) => css(`f${index}`, 'p')) }, /at most 50/],
    [{ fields: [{ key: 'x', type: 'string', source: { kind: 'css', selector: 'p', extract: 'script' } }] }, /extract/],
    [{ fields: [{ key: 'x', type: 'string', source: { kind: 'css', selector: 'p', extract: 'attribute' } }] }, /attribute/i],
    [{ fields: [{ key: 'x', type: 'string', source: { kind: 'json-path', path: 'process.env' } }] }, /JSON path/],
    [{ fields: [{ key: 'x', type: 'string', source: { kind: 'shell', command: 'ls' } }] }, /source/],
    [{ recordSelector: 'li' }, /record selector needs at least one field/],
  ];
  for (const [input, message] of refused) {
    assert.throws(() => extractionOptions(url, input), (error) => error.getStatus?.() === 400 && message.test(error.message), JSON.stringify(input));
  }
});
