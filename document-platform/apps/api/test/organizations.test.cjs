require('reflect-metadata');
const assert = require('node:assert/strict');
const test = require('node:test');
const { AuthService } = require('../dist/core/auth/auth.service');
const { FeatureFlagsService } = require('../dist/core/feature-flags/feature-flags.service');

test('signup creates a personal organization and its owner membership in one transaction', async () => {
  const membership = [];
  const jwt = [];
  const prisma = {
    user: { findUnique: async () => null },
    refreshSession: { create: async () => undefined },
    $transaction: async (operation) => operation({
      user: { create: async ({ data }) => ({ id: 'user-test', ...data }) },
      organization: { create: async ({ data }) => {
        assert.equal(data.name, 'Personal Workspace');
        assert.equal(data.ownerUserId, 'user-test');
        return { id: 'org-test' };
      } },
      organizationMember: { create: async ({ data }) => membership.push(data) },
    }),
  };
  const auth = new AuthService(prisma, { sign: (payload) => (jwt.push(payload), 'fixture-token') });
  const session = await auth.register({ email: 'test@example.test', password: 'fixture-password' });
  assert.deepEqual(membership, [{ userId: 'user-test', organizationId: 'org-test', role: 'OWNER' }]);
  assert.equal(session.user.defaultOrganizationId, 'org-test');
  assert.equal(jwt[0].orgId, 'org-test');
});

test('an existing token uses the current organization role and loses access after membership is revoked', async () => {
  let currentRole = 'VIEWER';
  const prisma = { user: { findUnique: async ({ select }) => {
    assert.equal(select.memberships.where.organizationId, 'org-test');
    return {
      id: 'user-test', email: 'test@example.test', status: 'ACTIVE', platformRole: 'CUSTOMER',
      memberships: currentRole ? [{ role: currentRole }] : [],
    };
  } } };
  const auth = new AuthService(prisma);
  assert.deepEqual((await auth.validateUser({ sub: 'user-test', orgId: 'org-test' })).roles, ['VIEWER']);
  currentRole = undefined;
  assert.equal(await auth.validateUser({ sub: 'user-test', orgId: 'org-test' }), null);
});

test('team capabilities are opt-in', () => {
  assert.equal(new FeatureFlagsService({ get: () => undefined }).getFlags().teamsEnabled, false);
  assert.equal(new FeatureFlagsService({ get: (key) => key === 'FEATURE_TEAMS' ? 'true' : undefined }).getFlags().teamsEnabled, true);
});
