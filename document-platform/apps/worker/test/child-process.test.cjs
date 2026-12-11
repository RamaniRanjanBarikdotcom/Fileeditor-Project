const assert = require('node:assert/strict');
const { mkdtemp, stat, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { runChildProcess } = require('../dist/child-process');

test('deadline kills the child before cleanup can continue', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'docconv-timeout-check-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const marker = path.join(directory, 'survived');
  await assert.rejects(runChildProcess(process.execPath, [
    '-e',
    'setTimeout(() => require("fs").writeFileSync(process.argv[1], "still running"), 2000)',
    marker,
  ], { timeout: 300 }), /timed out/);
  await assert.rejects(stat(marker), { code: 'ENOENT' });
});
