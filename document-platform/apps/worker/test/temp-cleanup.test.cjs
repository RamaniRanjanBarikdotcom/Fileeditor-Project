const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { text } = require('node:stream/consumers');
const test = require('node:test');
const { PandocAdapter } = require('../dist/adapters/pandoc');

test('conversion temp directories are removed on success, failure and timeout', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'docconv-cleanup-fixture-'));
  const bin = path.join(root, 'bin');
  const temp = path.join(root, 'temp');
  await fs.mkdir(bin);
  await fs.mkdir(temp);
  const previous = Object.fromEntries(['PATH', 'TMPDIR', 'DOC_TEST_RESULT', 'CONVERSION_TIMEOUT_MS']
    .map((name) => [name, process.env[name]]));
  t.after(async () => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await fs.rm(root, { recursive: true, force: true });
  });
  await fs.writeFile(path.join(bin, 'pandoc'), [
    '#!/bin/sh',
    'while [ "$1" != --output ]; do shift; done',
    'output="$2"',
    'case "$DOC_TEST_RESULT" in',
    '  success) printf "fixture" > "$output" ;;',
    '  failure) exit 1 ;;',
    '  timeout) exec sleep 5 ;;',
    'esac',
    '',
  ].join('\n'), { mode: 0o700 });
  process.env.PATH = `${bin}${path.delimiter}${previous.PATH}`;
  process.env.TMPDIR = temp;
  const pandoc = new PandocAdapter();
  for (const mode of ['success', 'failure', 'timeout']) {
    process.env.DOC_TEST_RESULT = mode;
    process.env.CONVERSION_TIMEOUT_MS = mode === 'timeout' ? '100' : '5000';
    const conversion = pandoc.convert(Readable.from(['sample']), 'txt', 'html');
    if (mode === 'success') assert.equal(await text(await conversion), 'fixture');
    else await assert.rejects(conversion, mode === 'failure' ? /exited with code 1/ : /timed out/);
    assert.deepEqual(await fs.readdir(temp), [], mode);
  }
});
