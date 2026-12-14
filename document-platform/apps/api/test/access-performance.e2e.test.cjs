const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { after, test } = require('node:test');
const { ConfigService } = require('@nestjs/config');
const { PrismaClient } = require('@prisma/client');
const { PrismaService } = require('../dist/common/prisma.service');
const { RequestContext } = require('../dist/access/request-context');
const { AccessService } = require('../dist/access/access.service');
const { AccessCacheService } = require('../dist/access/access-cache.service');
const { CeilingService } = require('../dist/access/ceiling.service');
const { FeatureFlagsService } = require('../dist/feature-flags/feature-flags.service');
const { SaasEntitlementsService } = require('../dist/saas-plans/saas-entitlements.service');

assert.ok(process.env.DATABASE_MIGRATION_URL, 'fixture owner connection required');
assert.equal(process.env.RLS_ENABLED, 'true', 'measure the deployed RLS query path');
const fixture = new PrismaClient({ datasourceUrl: process.env.DATABASE_MIGRATION_URL });
const app = new PrismaService();
const config = new ConfigService({ FEATURE_INVOICING: 'true' });
const access = new AccessService(app, new CeilingService(new FeatureFlagsService(config), new SaasEntitlementsService(app), config),
  new AccessCacheService({ isEnabled: () => false }, config));
after(() => Promise.all([fixture.$disconnect(), app.$disconnect()]));

test('cold PostgreSQL resolution remains below 25 ms at p95 with RLS enabled', async () => {
  const member = await fixture.organizationMember.findFirstOrThrow({
    where: { status: 'ACTIVE', user: { status: 'ACTIVE', isSuperAdmin: false },
      organization: { status: 'ACTIVE', tenantApps: { some: { appKey: 'invoice', status: 'ENABLED', expiresAt: null } } },
      memberRoles: { some: { expiresAt: null, role: { key: 'owner', isSystem: true, deletedAt: null } } } },
    select: { organizationId: true, userId: true },
  });
  const times = await RequestContext.runWithDatabaseScope({ tenantId: member.organizationId }, async () => {
    const resolve = () => access.resolveUncached(member.userId, member.organizationId);
    for (let index = 0; index < 10; index += 1) await resolve();
    const samples = [];
    for (let index = 0; index < 100; index += 1) {
      const started = performance.now();
      const context = await resolve();
      samples.push(performance.now() - started);
      assert.equal(context.organizationId, member.organizationId);
      assert.equal(access.can('invoice.documents.read', context), true);
    }
    return samples.sort((a, b) => a - b);
  });
  const coldP95Ms = times[Math.floor(times.length * 0.95)];
  console.log(JSON.stringify({ sampleCount: times.length, coldP95Ms, rls: true }));
  assert.ok(coldP95Ms < 25, `cold p95 ${coldP95Ms}ms exceeds 25ms`);
});
