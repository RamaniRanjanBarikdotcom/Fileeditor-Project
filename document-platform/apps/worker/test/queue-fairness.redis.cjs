const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const test = require('node:test');
const { DelayedError, Queue, QueueEvents, Worker } = require('bullmq');
const Redis = require('ioredis');
const { acquireQueueLease, releaseQueueLease, queuePriority } = require('@docconv/shared-types');

test('a burst of 1000 jobs leaves capacity for a second tenant', async () => {
  const address = new URL(process.env.PLATFORM_REDIS_TEST_URL);
  assert.equal(address.hostname, '127.0.0.1');
  const redis = new Redis(address.href, { maxRetriesPerRequest: null });
  const name = `fairness-${randomUUID()}`;
  const queue = new Queue(name, { connection: redis });
  const events = new QueueEvents(name, { connection: redis });
  let active = 0;
  let peak = 0;
  const worker = new Worker(name, async (job, token) => {
    const lease = await acquireQueueLease(redis, name, job.data.orgId, 1, 5000);
    if (!lease) {
      await job.moveToDelayed(Date.now() + 100, token);
      throw new DelayedError();
    }
    try {
      if (job.data.orgId === 'burst') {
        active++;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 150));
        active--;
      }
    } finally {
      await releaseQueueLease(redis, lease);
    }
  }, { connection: redis, concurrency: 8, autorun: false });
  try {
    await events.waitUntilReady();
    await queue.addBulk(Array.from({ length: 1000 }, () => ({ name: 'run', data: { orgId: 'burst' }, opts: { priority: queuePriority(0) } })));
    const started = performance.now();
    const quiet = await queue.add('run', { orgId: 'quiet' }, { priority: queuePriority(0) });
    void worker.run();
    const maxWait = Number(process.env.QUEUE_FAIRNESS_WAIT_MS || 5000);
    await quiet.waitUntilFinished(events, maxWait);
    const elapsed = performance.now() - started;
    assert.ok(elapsed < maxWait);
    assert.equal(peak, 1);
    console.log(`Quiet tenant finished in ${elapsed.toFixed(0)} ms with ${maxWait} ms configured.`);
    assert.ok(queuePriority(5) < queuePriority(0));
  } finally {
    await worker.close();
    await events.close();
    await queue.obliterate({ force: true });
    await queue.close();
    await redis.quit();
  }
});
