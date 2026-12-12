const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { dirname } = require('node:path');
const { Readable } = require('node:stream');
const test = require('node:test');
const { spoolValidatedText } = require('../dist/output-validator');

test('spooled output remains a stream and the temporary directory is removed on disposal', async () => {
  const output = await spoolValidatedText(Readable.from(['alpha', ' beta']), 10);
  try {
    assert.equal(output.sizeBytes, 10);
    assert.equal(await fs.readFile(output.filename, 'utf8'), 'alpha beta');
  } finally {
    await output.dispose();
  }
  await assert.rejects(fs.stat(dirname(output.filename)), { code: 'ENOENT' });
});

test('spooled text rejects empty, binary, oversize and cancelled streams', async () => {
  await assert.rejects(spoolValidatedText(Readable.from([]), 64), /empty output/);
  await assert.rejects(spoolValidatedText(Readable.from([Buffer.from([65, 0])]), 64), /binary null/);
  await assert.rejects(spoolValidatedText(Readable.from(['toolong']), 2), /size limit/);
  await assert.rejects(spoolValidatedText(Readable.from(['data']), 64, AbortSignal.abort()), /abort/i);
});
