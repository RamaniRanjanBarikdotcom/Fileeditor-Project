const assert = require('node:assert/strict');
const test = require('node:test');
const { claimConversion, transitionConversion, conversionOutputKey } = require('../dist/job-state');

test('only one delivery claims a job and terminal jobs cannot be redelivered', async () => {
  const job = { id: 'job', status: 'QUEUED', attemptCount: 0, startedAt: null };
  const store = {
    conversionJob: {
      async updateMany({ where, data }) {
        const matches = where.id === job.id && where.status.in.includes(job.status)
          && (where.attemptCount === undefined || where.attemptCount === job.attemptCount);
        if (!matches) return { count: 0 };
        job.status = data.status;
        if (data.startedAt) job.startedAt = data.startedAt;
        if (data.attemptCount) job.attemptCount += data.attemptCount.increment;
        return { count: 1 };
      },
    },
  };
  const started = new Date();
  assert.deepEqual(await Promise.all([
    claimConversion(store, job.id, 0, started),
    claimConversion(store, job.id, 0, started),
  ]), [true, false]);
  assert.equal(job.attemptCount, 1);
  assert.equal(await transitionConversion(store, { id: job.id }, 'COMPLETED'), false);
  assert.equal(await transitionConversion(store, { id: job.id }, 'OUTPUT_VALIDATION'), true);
  assert.equal(await transitionConversion(store, { id: job.id }, 'COMPLETED'), true);
  assert.equal(await claimConversion(store, job.id, 1, started), false);
  assert.equal(await transitionConversion(store, { id: job.id }, 'FAILED'), false);
  assert.equal(await transitionConversion(store, { id: job.id }, 'CANCELLED'), false);
});

test('output object keys are repeatable for an attempt and distinct across attempts', () => {
  const job = { id: 'job', organizationId: 'org', userId: 'user', targetFormat: 'markdown', attemptCount: 1 };
  assert.equal(conversionOutputKey(job), conversionOutputKey({ ...job }));
  assert.notEqual(conversionOutputKey(job), conversionOutputKey({ ...job, attemptCount: 2 }));
  assert.match(conversionOutputKey(job), /\.md$/);
});

test('anonymous output retains its storage path after transfer to a personal workspace', () => {
  const job = {
    id: 'job', organizationId: 'anonymous', userId: 'guest', targetFormat: 'pdf', attemptCount: 1,
    outputStoragePrefix: 'organizations/anonymous/users/guest/outputs',
  };
  assert.equal(conversionOutputKey({ ...job, organizationId: 'personal', userId: 'customer' }), conversionOutputKey(job));
});
