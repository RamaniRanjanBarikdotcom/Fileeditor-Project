const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { deflateRawSync } = require('node:zlib');
const { validateFile, validateFilename, validateZipSafety } = require('../dist');

function zip(entries) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const key = Buffer.from(name);
    const data = Buffer.from(content);
    const compressed = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(key.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(key.length, 28);
    central.writeUInt32LE(offset, 42);
    parts.push(local, key, compressed);
    directory.push(central, key);
    offset += local.length + key.length + compressed.length;
  }
  const central = Buffer.concat(directory);
  const trailer = Buffer.alloc(22);
  trailer.writeUInt32LE(0x06054b50, 0);
  trailer.writeUInt16LE(entries.length, 8);
  trailer.writeUInt16LE(entries.length, 10);
  trailer.writeUInt32LE(central.length, 12);
  trailer.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, central, trailer]);
}

test('rejects executable content renamed as a PDF, malformed PDF and script SVG', () => {
  const cases = [
    ['fake.pdf', Buffer.from('MZ\0\0'), 'INVALID_FILE_SIGNATURE'],
    ['broken.pdf', Buffer.from('%PDF-1.7\nnot a document'), 'INVALID_FILE_SIGNATURE'],
    ['script.svg', Buffer.from('<svg><script>void(0)</script></svg>'), 'UNSUPPORTED_FORMAT'],
  ];
  for (const [name, buffer, code] of cases) {
    assert.ok(validateFile(name, buffer).errors.some((error) => error.code === code), name);
  }
  const fixtureDir = path.resolve(__dirname, '../../../tests/fixtures/pdf');
  for (const name of ['basic.pdf', 'encrypted-aes256.pdf']) {
    assert.equal(validateFile(name, readFileSync(path.join(fixtureDir, name))).valid, true, name);
  }
});

test('rejects high-ratio DOCX and XLSX archives and Office macros', () => {
  for (const [name, entry] of [['huge.docx', 'word/document.xml'], ['huge.xlsx', 'xl/workbook.xml']]) {
    assert.match(validateFile(name, zip([[entry, Buffer.alloc(128 * 1024)]])).errors[0].message, /compression ratio/i);
  }
  const document = ['word/document.xml', '<document/>'];
  assert.equal(validateFile('plain.docx', zip([document])).valid, true);
  for (const extra of [
    ['word/vbaProject.bin', 'synthetic macro marker'],
    ['[Content_Types].xml', '<Override ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/>'],
  ]) {
    const result = validateFile('disguised.docx', zip([document, extra]));
    assert.equal(result.valid, false);
    assert.match(result.errors[0].message, /macros/);
  }
});

test('rejects unsafe filenames and oversized files', () => {
  assert.equal(validateFilename('../../etc/passwd.docx').valid, false);
  assert.equal(validateZipSafety(zip([['../outside.txt', 'example']])).valid, false);
  assert.ok(validateFile('large.txt', Buffer.alloc(16), 8).errors.some((error) => error.code === 'FILE_TOO_LARGE'));
});
