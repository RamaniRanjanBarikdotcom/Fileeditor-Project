require('reflect-metadata');
const assert = require('node:assert/strict');
const test = require('node:test');
const { AnonymousClaimService } = require('../dist/products/docs/tools/anonymous-claim.service');
const { AnonymousQuotaService } = require('../dist/products/docs/tools/anonymous-quota.service');
const { AuthController } = require('../dist/core/auth/auth.controller');

const quota = new AnonymousQuotaService(null, { get: () => 'synthetic-claim-key' });
const cookie = { apptoolkitlab_anon_id: quota.createSignedCookieValue('device-test') };

test('anonymous claims require a signed cookie and update the job and its files together', async () => {
  const updates = [];
  const updateMany = (model) => async (args) => updates.push([model, args]);
  const prisma = {
    $transaction: async (operation) => operation({
      $queryRaw: async (sql, ownerHash) => {
        assert.match(sql.join(' '), /FOR UPDATE/);
        assert.match(ownerHash, /^[a-f0-9]{64}$/);
        return [{ id: 'job', source_file_id: 'input', output_file_id: 'output', organization_id: 'anon-org', user_id: 'anon-user' }];
      },
      conversionJob: { updateMany: updateMany('job') },
      storedFile: { updateMany: updateMany('file') },
      quotaReservation: { updateMany: updateMany('quota') },
      usageRecord: { updateMany: updateMany('usage') },
    }),
  };
  const service = new AnonymousClaimService(prisma, quota, { get: () => 'true' });
  assert.equal(await service.claim({ apptoolkitlab_anon_id: 'device-test.invalid' }, 'user', 'org'), 0);
  assert.deepEqual(updates, []);
  assert.equal(await service.claim(cookie, 'user', 'org'), 1);
  assert.deepEqual(updates.map(([model]) => model), ['job', 'file', 'quota', 'usage']);
  assert.equal(updates[0][1].data.anonymousOwnerHash, null);
  assert.deepEqual(updates[1][1].where, { id: { in: ['input', 'output'] }, organizationId: 'anon-org', userId: 'anon-user' });
  assert.deepEqual(updates[1][1].data, { organizationId: 'org', userId: 'user' });
});

test('register invokes the claim port with the new workspace and the same browser cookie', async () => {
  const seen = [];
  const auth = { register: async () => ({
    accessToken: 'test', refreshToken: 'refresh', user: { id: 'user', defaultOrganizationId: 'org' },
  }) };
  const controller = new AuthController(auth, {
    claim: async (...args) => (seen.push(args), 2),
  });
  const reply = await controller.register({}, { cookies: cookie, headers: {} }, { cookie() {}, clearCookie() {} });
  assert.deepEqual(seen, [[cookie, 'user', 'org']]);
  assert.equal(reply.data.claimedJobs, 2);
});
