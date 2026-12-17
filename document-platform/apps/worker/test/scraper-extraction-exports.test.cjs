const assert = require('node:assert/strict');
const test = require('node:test');
const XLSX = require('sheetjs-style');
const { extractionExports, spreadsheetText, cellValue } = require('../dist/scraper/extraction-exports');

const evidence = (id, recordId, field, extra = {}) => ({ id, recordId, field, status: 'observed', engineId: 'html-dom', engineVersion: '1.0.0',
  method: 'html-css', locator: '.x', artifactRef: 'artifact:1', contentHash: `sha256:${'a'.repeat(64)}`, ...extra });
const result = {
  contractVersion: 1, outcome: 'partial', mode: 'extract',
  records: [
    { id: 'c:1', group: 'custom', fields: {
      name: { value: '=HYPERLINK("http://evil.example","x")', status: 'observed', evidenceIds: ['e1'] },
      price: { value: 12.5, status: 'observed', evidenceIds: ['e2'] },
      size: { value: null, status: 'missing', evidenceIds: [] },
      title: { value: ['A', '+B'], status: 'conflict', evidenceIds: ['e3', 'e4'] },
      qty: { value: 'about ten', status: 'invalid', evidenceIds: ['e5'] } } },
    { id: 'p:1', group: 'product', entityType: 'Product', fields: { sku: { value: '@SUM(A1)', status: 'observed', evidenceIds: ['e6'] } } },
  ],
  evidence: [evidence('e1', 'c:1', 'name', { rawValue: '-1+2' }), evidence('e2', 'c:1', 'price'), evidence('e3', 'c:1', 'title'),
    evidence('e4', 'c:1', 'title'), evidence('e5', 'c:1', 'qty'), evidence('e6', 'p:1', 'sku', { locator: '=cmd' })],
  warnings: [], errors: [],
};

test('spreadsheet text is neutralised and bounded', () => {
  for (const value of ['=1+1', '+1', '-1', '@x', '\t=1', ' =1']) assert.equal(spreadsheetText(value).startsWith("'"), true, value);
  assert.equal(spreadsheetText('plain'), 'plain');
  assert.equal(spreadsheetText('x'.repeat(40_000)).length, 32_000);
  assert.equal(cellValue({ value: null, status: 'missing', evidenceIds: [] }), '');
  assert.equal(cellValue({ value: ['A', 'B'], status: 'conflict', evidenceIds: [] }), '[conflict] A | B');
  assert.equal(cellValue({ value: 'x', status: 'invalid', evidenceIds: [] }), '[invalid] x');
  assert.equal(cellValue({ value: 3, status: 'observed', evidenceIds: [] }), 3);
});

test('CSV holds every record with its group; nothing in it can run as a formula', () => {
  const csv = extractionExports(result).find((item) => item.format === 'csv').body;
  assert.equal(csv.charCodeAt(0), 0xfeff);
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^"group","record_id"/);
  for (const cell of lines.slice(1).join(',').match(/"(?:[^"]|"")*"/g)) assert.doesNotMatch(cell.slice(1), /^[=+\-@\t]/, cell);
  assert.match(csv, /\[conflict\] A \| \+B/);
  assert.match(csv, /\[invalid\] about ten/);
});

test('XLSX has a sheet per group and an evidence sheet, with no formulas', () => {
  const xlsx = extractionExports(result).find((item) => item.format === 'xlsx').body;
  const book = XLSX.read(xlsx, { type: 'buffer', cellFormula: true });
  assert.deepEqual(book.SheetNames, ['custom', 'product', 'Evidence']);
  for (const name of book.SheetNames) {
    for (const [ref, cell] of Object.entries(book.Sheets[name])) {
      if (ref.startsWith('!')) continue;
      assert.equal(cell.f, undefined, `${name}!${ref} is a formula`);
      if (typeof cell.v === 'string') assert.doesNotMatch(cell.v, /^[=+\-@]/, `${name}!${ref}`);
    }
  }
  const rows = XLSX.utils.sheet_to_json(book.Sheets.custom);
  assert.equal(rows[0].price, 12.5);
  assert.equal(rows[0].size ?? '', '');
});

test('JSON is the full result, unchanged', () => {
  const json = extractionExports(result).find((item) => item.format === 'json').body;
  assert.deepEqual(JSON.parse(json), result);
});
