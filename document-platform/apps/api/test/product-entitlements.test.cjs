require('reflect-metadata');
const assert = require('node:assert/strict');
const test = require('node:test');
const { ToolsService } = require('../dist/products/docs/tools/tools.service');
const { getOrganizationAccess } = require('../dist/common/organization-access');

test('a tool requires a capability regardless of an organization plan display name', async () => {
  const tools = new ToolsService(null);
  tools.getToolBySlug = async () => ({
    name: 'Fixture tool', anonymousEnabled: true, minimumPlan: 'FREE', requiredEntitlement: 'docs.tools.advanced',
    acceptedFormats: ['pdf'], maxFileSizeBytes: 100,
  });
  const access = (granted) => ({ platformRole: 'CUSTOMER', hasEntitlement: async (key) => {
    assert.equal(key, 'docs.tools.advanced');
    return granted;
  } });
  await assert.rejects(tools.validateToolExecution('fixture-tool', null, 10, 'pdf'), /capability/i);
  await assert.rejects(tools.validateToolExecution('fixture-tool', access(false), 10, 'pdf'), /capability/i);
  assert.equal((await tools.validateToolExecution('fixture-tool', access(true), 10, 'pdf')).name, 'Fixture tool');
});

test('the current organization SDK determines upload limits and preserves the anonymous path', async () => {
  const prisma = {
    user: { findFirst: async () => ({ platformRole: 'CUSTOMER' }) },
    organization: { findUnique: async () => ({ plan: null, subscriptions: [] }) },
  };
  const calls = [];
  const sdk = { entitlements: {
    has: async (orgId, key) => (calls.push([orgId, key]), true),
    limit: async (orgId, key) => (calls.push([orgId, key]), 37),
  } };
  const access = await getOrganizationAccess(prisma, 'user-test', 'org-test', sdk);
  assert.equal(await access.uploadLimitBytes({}), 37 * 1024 * 1024);
  assert.deepEqual(calls.sort(), [['org-test', 'docs.max_file_mb'], ['org-test', 'docs.upload.expanded']]);
});

test('an explicit legacy capability denial takes precedence over a default tool grant', async () => {
  const prisma = {
    user: { findFirst: async () => ({ platformRole: 'CUSTOMER' }) },
    organization: { findUnique: async () => ({
      plan: { entitlementsJson: { 'docs.access': false } }, subscriptions: [],
    }) },
  };
  const access = await getOrganizationAccess(prisma, 'user-test', 'org-test');
  assert.equal(await access.hasEntitlement('docs.access'), false);
});
