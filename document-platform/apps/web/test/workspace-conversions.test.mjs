import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  WORKSPACE_CONVERSIONS,
  detectSourceFormat,
  conversionsFor,
  parseWebUrl,
  formatBytes,
} from '../src/lib/workspace-conversions.ts';

// The API's routing table. The workspace converter must offer exactly these paths:
// an extra entry is a guaranteed "not supported" error, a missing one hides a feature.
const routerSource = readFileSync(
  new URL('../../../packages/conversion-router/src/index.ts', import.meta.url),
  'utf8',
);
const matrixBlock = routerSource.slice(
  routerSource.indexOf('CONVERSION_MATRIX'),
  routerSource.indexOf('\n];', routerSource.indexOf('CONVERSION_MATRIX')),
);
const pair = (input, output) => `${input === 'jpeg' ? 'jpg' : input}->${output}`;
const apiPairs = new Set(
  [...matrixBlock.matchAll(/input: InputFormat\.(\w+),\s*output: OutputFormat\.(\w+)/g)].map(
    ([, input, output]) => pair(input.toLowerCase(), output.toLowerCase()),
  ),
);

test('the workspace converter offers exactly the API conversion matrix', () => {
  assert.ok(apiPairs.size > 20, 'could not read CONVERSION_MATRIX from the router source');
  const offered = new Set(
    Object.entries(WORKSPACE_CONVERSIONS).flatMap(([input, options]) =>
      options.map((option) => pair(input, option.target)),
    ),
  );
  assert.deepEqual([...offered].sort(), [...apiPairs].sort());
});

test('file extensions map to source formats', () => {
  assert.equal(detectSourceFormat('Report.PDF'), 'pdf');
  assert.equal(detectSourceFormat('notes.md'), 'markdown');
  assert.equal(detectSourceFormat('page.htm'), 'html');
  assert.equal(detectSourceFormat('photo.jpeg'), 'jpg');
  assert.equal(detectSourceFormat('archive.tar.gz'), null);
  assert.equal(detectSourceFormat('README'), null);
  assert.deepEqual(conversionsFor(null), []);
});

test('web addresses are validated and normalized', () => {
  assert.equal(parseWebUrl('example.com/a'), 'https://example.com/a');
  assert.equal(parseWebUrl('  http://example.com '), 'http://example.com/');
  assert.equal(parseWebUrl('ftp://example.com'), null);
  assert.equal(parseWebUrl('javascript:alert(1)'), null);
  assert.equal(parseWebUrl('not a url'), null);
  assert.equal(parseWebUrl(''), null);
});

test('file sizes are readable', () => {
  assert.equal(formatBytes(0), '0 KB');
  assert.equal(formatBytes(300), '1 KB');
  assert.equal(formatBytes(2.5 * 1024 * 1024), '2.5 MB');
  assert.equal(formatBytes(42 * 1024 * 1024), '42 MB');
});
