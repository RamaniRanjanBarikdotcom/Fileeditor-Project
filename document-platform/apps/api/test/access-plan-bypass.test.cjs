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

test('the internal anonymous conversion principal keeps its quota without being authenticated', async () => {
  const { ConversionsService } = require('../dist/conversions/conversions.service');
  const transaction = {
    $executeRaw: async () => {},
    tool: { findFirst: async () => ({ id: 'fixture-tool', maxFileSizeBytes: 1000n, costUnits: 1 }) },
    organization: { findUnique: async () => ({
      subscriptions: [], plan: { maxFileSizeBytes: 1000n, monthlyOpsLimit: 2 },
    }) },
    user: { findFirst: async () => ({ id: 'internal', status: 'INACTIVE' }) },
    usageRecord: { aggregate: async () => ({ _sum: { units: 1 } }) },
    quotaReservation: {
      updateMany: async () => {},
      aggregate: async () => ({ _sum: { unitsReserved: 0 } }),
      create: async () => ({ id: 'reservation' }),
    },
    conversionJob: { create: async ({ data }) => data },
    conversionEvent: { create: async () => {} },
    outboxEvent: { create: async () => ({ id: 'outbox' }) },
  };
  const prisma = {
    storedFile: { findFirst: async () => ({
      id: 'file', status: 'READY', extension: 'pdf', sizeBytes: 100n, storageKey: 'inputs/fixture',
    }) },
    $transaction: (work) => work(transaction),
  };
  const unreachable = () => assert.fail('An internal anonymous account must never receive a quota bypass');
  const service = new ConversionsService(
    prisma, null, null, null, null, null, null, null,
    { publish: async (id) => assert.equal(id, 'outbox') }, null, { canBypassLimits: unreachable },
  );

  const lastValue = process.env.REDIS_ENABLED;
  process.env.REDIS_ENABLED = 'true';
  try {
    const input = { sourceFileId: 'file', targetFormat: 'pdf', settings: { pdfOperation: 'pdf.compress' } };
    const job = await service.createConversion('internal', 'anonymous-workspace', input, {}, 'compress-pdf');
    assert.equal(job.status, 'QUEUED');
    transaction.usageRecord.aggregate = async () => ({ _sum: { units: 2 } });
    await assert.rejects(service.createConversion('internal', 'anonymous-workspace', input, {}, 'compress-pdf'),
      (error) => error.getStatus() === 403 && /Monthly conversion quota reached/.test(error.message));
  } finally {
    if (lastValue === undefined) delete process.env.REDIS_ENABLED;
    else process.env.REDIS_ENABLED = lastValue;
  }
});
