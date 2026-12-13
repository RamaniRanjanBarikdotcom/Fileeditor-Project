const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ToolsService } = require('../dist/tools/tools.service');

const premiumTool = {
  slug: 'premium-fixture',
  name: 'Premium fixture',
  isPublished: true,
  minimumPlan: 'PRO',
  anonymousEnabled: false,
  acceptedFormats: ['pdf'],
  maxFileSizeBytes: 1000n,
};

test('authenticated tool validation uses the bypass permission and retains technical checks', async () => {
  let granted = false;
  const tools = new ToolsService({
    tool: { findUnique: async () => premiumTool },
    user: { findFirst: async () => ({ id: 'actor', platformRole: 'ADMIN' }) },
    organization: { findUnique: async () => ({ subscriptions: [], plan: { tier: 'FREE' } }) },
  }, {
    canBypassLimits: async (userId, organizationId) => {
      assert.equal(userId, 'actor');
      assert.equal(organizationId, 'workspace');
      return granted;
    },
  });

  const ordinary = await tools.getAuthenticatedAccess('actor', 'workspace');
  assert.equal(ordinary.bypassLimits, false);
  await assert.rejects(tools.validateToolExecution(premiumTool.slug, ordinary.tier, 100, 'pdf', ordinary.bypassLimits),
    (error) => error.getStatus() === 403);

  granted = true;
  const staff = await tools.getAuthenticatedAccess('actor', 'workspace');
  assert.equal(staff.bypassLimits, true);
  assert.equal((await tools.validateToolExecution(premiumTool.slug, staff.tier, 100, 'pdf', staff.bypassLimits)).slug, premiumTool.slug);
  await assert.rejects(tools.validateToolExecution(premiumTool.slug, staff.tier, 1001, 'pdf', staff.bypassLimits),
    (error) => error.getStatus() === 400);
  await assert.rejects(tools.validateToolExecution(premiumTool.slug, null, 100, 'pdf'),
    (error) => error.getStatus() === 403);
});
