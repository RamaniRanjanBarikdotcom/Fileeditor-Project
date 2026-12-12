const test = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');

const { toolSettings } = require('../dist/products/docs/tools/anonymous-tools.service');

test('the executed tool, not the client, decides the server PDF operation', () => {
  // A client cannot run OCR (or any other operation) through a different tool.
  assert.equal(toolSettings('compress-pdf', { pdfOperation: 'pdf.ocrSearchable' }).pdfOperation, 'pdf.compress');
  assert.equal('pdfOperation' in toolSettings('pdf-to-docx', { pdfOperation: 'pdf.ocrSearchable' }), false);
  assert.equal('pdfOperation' in toolSettings('unknown-tool', { pdfOperation: 'pdf.unlock' }), false);
});

test('other tool settings pass through unchanged', () => {
  assert.deepEqual(
    toolSettings('redact-pdf', { operationOptions: { redactTerms: 'secret' }, pageSize: 'A4' }),
    { operationOptions: { redactTerms: 'secret' }, pageSize: 'A4', pdfOperation: 'pdf.redact' },
  );
  assert.deepEqual(toolSettings('url-to-pdf', undefined), {});
});

test('public conversion caching is limited to identical file inputs from the same anonymous browser', () => {
  const { anonymousFileCacheKey } = require('../dist/products/docs/tools/anonymous-conversion-cache');
  const source = { anonId: 'device-a', slug: 'convert', target: 'pdf', filename: 'fixture.txt', body: Buffer.from('sample') };
  assert.equal(anonymousFileCacheKey({ ...source, settings: { a: 1, b: 2 } }),
    anonymousFileCacheKey({ ...source, settings: { b: 2, a: 1 } }));
  assert.notEqual(anonymousFileCacheKey(source), anonymousFileCacheKey({ ...source, anonId: 'device-b' }));
  assert.notEqual(anonymousFileCacheKey(source), anonymousFileCacheKey({ ...source, body: Buffer.from('different') }));
  assert.equal(anonymousFileCacheKey({ ...source, password: 'synthetic' }), undefined);
  assert.equal(anonymousFileCacheKey({ ...source, body: undefined }), undefined);
});
