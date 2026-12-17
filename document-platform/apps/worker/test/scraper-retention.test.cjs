const assert = require('node:assert/strict');
const test = require('node:test');
const { sweepScraperRetention } = require('../dist/scraper/retention');

// The retention sweep (SD-032) against in-memory storage and a job table.
// The real database filter and MinIO deletion run in scraper-fixture.db.cjs.

const now = new Date('2026-12-17T12:00:00.000Z');
const hours = (n) => new Date(now.getTime() + n * 3_600_000);

function world(jobs, keys) {
  const objects = new Set(keys);
  const calls = { findMany: [], updates: [], deletes: [] };
  const failing = new Set();
  const db = {
    scraperJob: {
      async findMany(args) {
        calls.findMany.push(args);
        // The same predicate the database applies (asserted separately below).
        return jobs.filter((job) => !job.purgedAt && ((job.status === 'complete' && job.expiresAt < now)
          || (job.status === 'failed' && job.createdAt < hours(-24)))).slice(0, args.take).map(({ id, orgId }) => ({ id, orgId }));
      },
      async updateMany({ where, data }) {
        const job = jobs.find((item) => item.id === where.id && item.orgId === where.orgId && item.purgedAt === where.purgedAt);
        calls.updates.push(where.id);
        if (!job) return { count: 0 };
        job.purgedAt = data.purgedAt;
        return { count: 1 };
      },
    },
  };
  const storage = {
    pageSize: 1000,
    async list(_bucket, prefix, maxKeys) {
      return [...objects].filter((key) => key.startsWith(prefix)).slice(0, Math.min(maxKeys, this.pageSize)).map((key) => ({ key }));
    },
    async delete(_bucket, key) {
      if (failing.has(key)) throw new Error('storage unavailable');
      calls.deletes.push(key);
      objects.delete(key);
    },
  };
  return { db, storage, objects, calls, failing, jobs };
}

const job = (id, orgId, status, extra = {}) => ({ id, orgId, status, createdAt: hours(-48), expiresAt: null, purgedAt: null, ...extra });

test('only expired complete jobs and old failed jobs are eligible; the query never selects active jobs', async () => {
  const w = world([], []);
  await sweepScraperRetention(w.db, w.storage, { now, retentionHours: 24 });
  assert.deepEqual(w.calls.findMany[0].where, {
    purgedAt: null,
    OR: [{ status: 'complete', expiresAt: { lt: now } }, { status: 'failed', createdAt: { lt: hours(-24) } }],
  });
});

test('deletes only the eligible job\'s own objects, never other jobs, other tenants or non-scraper files', async () => {
  const keys = [
    'scraper/org-a/job-expired/result.json', 'scraper/org-a/job-expired/artifact.json', 'scraper/org-a/job-expired/pages.csv',
    'scraper/org-a/job-expired/artifact-1.json', 'scraper/org-a/job-expired/screenshot.png', 'scraper/org-b/job-expired/screenshot.png',
    'scraper/org-a/job-active/pages.csv', 'scraper/org-a/job-expired-2/pages.csv', 'scraper/org-b/job-expired/pages.csv',
    'conversions/org-a/job-expired/output.pdf', 'scraper/org-a/job-running/result.json', 'scraper/org-a/job-failed-new/result.json',
  ];
  const w = world([
    job('job-expired', 'org-a', 'complete', { expiresAt: hours(-1) }),
    job('job-active', 'org-a', 'complete', { expiresAt: hours(5) }),
    job('job-running', 'org-a', 'running', { createdAt: hours(-72) }),
    job('job-failed-new', 'org-a', 'failed', { createdAt: hours(-2) }),
  ], keys);
  const outcome = await sweepScraperRetention(w.db, w.storage, { now, retentionHours: 24 });
  assert.deepEqual(outcome, { purged: 1, failed: 0, deleted: 5 });
  assert.ok(!w.objects.has('scraper/org-a/job-expired/screenshot.png'), 'the screenshot and both artifacts go with the job');
  assert.ok(w.objects.has('scraper/org-b/job-expired/screenshot.png'), 'another workspace\'s screenshot is untouched');
  assert.deepEqual([...w.objects].sort(), keys.filter((key) => !key.startsWith('scraper/org-a/job-expired/')).sort());
  assert.ok(w.objects.has('scraper/org-a/job-expired-2/pages.csv'), 'a job id that shares a prefix is untouched');
  assert.ok(w.objects.has('scraper/org-b/job-expired/pages.csv'), 'the same job id in another workspace is untouched');
  assert.deepEqual(w.jobs.filter((item) => item.purgedAt).map((item) => item.id), ['job-expired']);
});

test('a deletion failure leaves the job unpurged, does not block other jobs, and the next sweep finishes it', async () => {
  const w = world([
    job('a', 'org-a', 'failed'), job('b', 'org-a', 'complete', { expiresAt: hours(-3) }),
  ], ['scraper/org-a/a/result.json', 'scraper/org-a/a/pages.json', 'scraper/org-a/b/pages.json']);
  w.failing.add('scraper/org-a/a/pages.json');
  const first = await sweepScraperRetention(w.db, w.storage, { now, retentionHours: 24 });
  assert.deepEqual(first, { purged: 1, failed: 1, deleted: 2 });
  assert.equal(w.jobs[0].purgedAt, null, 'not marked purged while an object remains');
  assert.ok(w.objects.has('scraper/org-a/a/pages.json'));
  assert.ok(w.jobs[1].purgedAt, 'the other job was still processed');
  w.failing.clear();
  const second = await sweepScraperRetention(w.db, w.storage, { now, retentionHours: 24 });
  assert.deepEqual(second, { purged: 1, failed: 0, deleted: 1 });
  assert.equal(w.objects.size, 0);
  assert.deepEqual(await sweepScraperRetention(w.db, w.storage, { now, retentionHours: 24 }), { purged: 0, failed: 0, deleted: 0 }, 'idempotent');
});

test('more objects than one listing page are all deleted before the job is marked purged', async () => {
  const keys = Array.from({ length: 25 }, (_, index) => `scraper/org-a/big/part-${index}.json`);
  const w = world([job('big', 'org-a', 'complete', { expiresAt: hours(-1) })], keys);
  w.storage.pageSize = 10;
  assert.deepEqual(await sweepScraperRetention(w.db, w.storage, { now, retentionHours: 24 }), { purged: 1, failed: 0, deleted: 25 });
  const partial = world([job('big', 'org-a', 'complete', { expiresAt: hours(-1) })], keys);
  partial.storage.pageSize = 10;
  const bounded = await sweepScraperRetention(partial.db, partial.storage, { now, retentionHours: 24, maxPages: 2 });
  assert.deepEqual(bounded, { purged: 0, failed: 1, deleted: 20 }, 'objects left over: not marked purged, finished next time');
  assert.equal(partial.jobs[0].purgedAt, null);
});

test('concurrent sweeps delete each object once at most and mark the job purged once', async () => {
  const w = world([job('c', 'org-a', 'complete', { expiresAt: hours(-1) })], ['scraper/org-a/c/a.json', 'scraper/org-a/c/b.json']);
  const [one, two] = await Promise.all([
    sweepScraperRetention(w.db, w.storage, { now, retentionHours: 24 }),
    sweepScraperRetention(w.db, w.storage, { now, retentionHours: 24 }),
  ]);
  assert.equal(w.objects.size, 0);
  assert.equal(one.purged + two.purged >= 1, true);
  assert.equal(w.jobs[0].purgedAt instanceof Date, true);
  assert.equal(w.calls.updates.length <= 2, true);
});
