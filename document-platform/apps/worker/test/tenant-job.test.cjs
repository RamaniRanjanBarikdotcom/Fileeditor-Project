const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DelayedError } = require('bullmq');
const { deferInactiveConversion } = require('../dist/tenant-job');

test('a suspended or deleting tenant delays its job without consuming a conversion retry', async () => {
  const calls = [];
  const job = { moveToDelayed: async (timestamp, token) => { calls.push({ timestamp, token }); } };
  for (const status of ['SUSPENDED', 'PENDING_DELETION']) {
    await assert.rejects(() => deferInactiveConversion(status, job, 'fixture-lock'), DelayedError);
  }
  assert.equal(calls.length, 2);
  assert.ok(calls[0].timestamp > Date.now());
  assert.equal(calls[0].token, 'fixture-lock');
});

test('an active workspace can process its conversion immediately', async () => {
  const job = { moveToDelayed: async () => assert.fail('active conversion was delayed') };
  await deferInactiveConversion('ACTIVE', job, 'fixture-lock');
});
