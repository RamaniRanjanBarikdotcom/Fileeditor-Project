require('reflect-metadata');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { PrismaClient } = require('@prisma/client');
const { AnonymousClaimService, anonymousOwnerHash } = require('../dist/products/docs/tools/anonymous-claim.service');

const databaseUrl = new URL(process.env.PLATFORM_DB_TEST_URL);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(databaseUrl.hostname));
assert.match(databaseUrl.pathname, /platform_plan_test/);

test('concurrent signup claims transfer each live conversion and its child data at most once', async () => {
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl.toString() });
  const uuid = randomUUID();
  const users = [];
  const orgs = [];
  const files = [];
  const jobs = [];
  try {
    for (const name of ['guest', 'account-a', 'account-b']) {
      const user = await prisma.user.create({ data: { email: `${name}-${uuid}@example.test`, passwordHash: 'fixture' } });
      users.push(user.id);
      const org = await prisma.organization.create({ data: { slug: `${name}-${uuid}`, name, ownerUserId: user.id } });
      orgs.push(org.id);
    }
    const owner = { organizationId: orgs[0], userId: users[0] };
    for (const [device, expiresAt] of [
      ['claim-device', new Date(Date.now() + 30_000)],
      ['claim-device', new Date(Date.now() - 30_000)],
      ['different-device', new Date(Date.now() + 30_000)],
    ]) {
      const source = await prisma.storedFile.create({
        data: { ...owner, originalFilename: 'fixture.txt', storageKey: randomUUID(), sizeBytes: 1, extension: 'txt', mimeType: 'text/plain' },
      });
      files.push(source.id);
      const job = await prisma.conversionJob.create({
        data: { ...owner, anonymousOwnerHash: anonymousOwnerHash(device), sourceFileId: source.id, sourceFormat: 'txt', targetFormat: 'pdf', expiresAt },
      });
      jobs.push(job.id);
      await prisma.conversionEvent.create({ data: { conversionJobId: job.id, eventType: 'FIXTURE' } });
    }

    const claims = new AnonymousClaimService(prisma, { readAnonId: () => 'claim-device' }, { get: () => 'true' });
    const transferred = await Promise.all([
      claims.claim({}, users[1], orgs[1]),
      claims.claim({}, users[2], orgs[2]),
    ]);
    assert.deepEqual([...transferred].sort(), [0, 1]);
    const winner = transferred.indexOf(1) + 1;
    assert.equal(await prisma.conversionJob.count({ where: { id: jobs[0], organizationId: orgs[winner], anonymousOwnerHash: null } }), 1);
    assert.equal(await prisma.conversionJob.count({ where: { id: { in: jobs.slice(1) }, organizationId: owner.organizationId } }), 2);
    assert.equal(await prisma.storedFile.count({ where: { id: files[0], organizationId: orgs[winner] } }), 1);
    assert.equal(await prisma.conversionEvent.count({ where: { conversionJobId: jobs[0], organizationId: orgs[winner] } }), 1);
  } finally {
    await prisma.conversionJob.deleteMany({ where: { id: { in: jobs } } });
    await prisma.storedFile.deleteMany({ where: { id: { in: files } } });
    await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  }
});
