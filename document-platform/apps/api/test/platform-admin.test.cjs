const assert = require('node:assert/strict');
const test = require('node:test');
const { AdminService, assertPlatformAdmin } = require('../dist/core/admin/admin.service');

test('platform admin role comes from the verified actor and is required on every action', () => {
  assert.throws(() => assertPlatformAdmin({ userId: 'member', platformRole: 'CUSTOMER', roles: ['ADMIN'] }), { status: 403 });
  assert.throws(() => assertPlatformAdmin(undefined), { status: 403 });
  assert.equal(assertPlatformAdmin({ userId: 'operator', platformRole: 'ADMIN' }), 'operator');
});

test('a read-only support view is scoped and audited with the operator identity before data access', async () => {
  const queries = [];
  const prisma = {
    organization: { findUnique: async (query) => {
      assert.deepEqual(query.where, { id: 'org-a' });
      return { id: 'org-a', name: 'Example' };
    } },
    auditLog: { create: async ({ data }) => queries.push(['audit', data]) },
    conversionJob: { findMany: async ({ where }) => {
      queries.push(['jobs', where]);
      return [];
    } },
  };
  const service = new AdminService(prisma, {
    db: { platformSubscription: { findMany: async () => [] }, platformUsageCounter: { findMany: async () => [] } },
    withOrganization: async (_orgId, fn) => fn({}),
    effective: async () => [],
    balance: async () => 0,
  }, {});
  const view = await service.lookup({ userId: 'operator', platformRole: 'ADMIN' }, 'org-a', true);
  assert.equal(view.readOnly, true);
  assert.equal(queries[0][1].action, 'support.impersonation.read');
  assert.equal(queries[0][1].userId, 'operator');
  assert.equal(queries[0][1].organizationId, 'org-a');
  assert.equal(queries[1][1].organizationId, 'org-a');
});

test('customer roles and an impersonation flag do not authorize administrative writes', async () => {
  const service = new AdminService({}, {}, {});
  await assert.rejects(service.act({ userId: 'member', platformRole: 'CUSTOMER' }, 'org-a', { action: 'disable' }), { status: 403 });
  await assert.rejects(service.act({ userId: 'operator', platformRole: 'ADMIN' }, 'org-a', { action: 'disable' }, true), { status: 403 });
});

test('catalog and Blog Studio role guards run after their scoped JWT authentication', () => {
  const { GUARDS_METADATA, MODULE_METADATA } = require('@nestjs/common/constants');
  const { PlatformRolesGuard } = require('../dist/common/guards/platform-roles.guard');
  const { JwtAuthGuard } = require('@docconv/platform-sdk');
  const { AppModule } = require('../dist/app.module');
  const { ProductsController } = require('../dist/core/catalog/products.controller');
  const { BlogStudioController } = require('../dist/products/blog-studio/blog-studio.controller');
  const guards = (target) => Reflect.getMetadata(GUARDS_METADATA, target) ?? [];
  assert.ok(!Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AppModule).some(({ useClass }) => useClass === PlatformRolesGuard));
  assert.deepEqual(guards(ProductsController.prototype.createProduct), [JwtAuthGuard, PlatformRolesGuard]);
  assert.ok(guards(BlogStudioController).includes(JwtAuthGuard));
  assert.ok(guards(BlogStudioController.prototype.adminOverview).includes(PlatformRolesGuard));
});
