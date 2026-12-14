const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, test } = require('node:test');
const { ConfigService } = require('@nestjs/config');
const { PrismaClient } = require('@prisma/client');
const { AccessService } = require('../dist/access/access.service');
const { AccessCacheService } = require('../dist/access/access-cache.service');
const { CeilingService } = require('../dist/access/ceiling.service');
const { AuditService } = require('../dist/audit/audit.service');
const { SaasEntitlementsService } = require('../dist/saas-plans/saas-entitlements.service');
const { FeatureFlagsService } = require('../dist/feature-flags/feature-flags.service');
const { GrantService } = require('../dist/tenancy/grant.service');
const { TenantAppsService } = require('../dist/access/tenant-apps.service');
const { TenantProvisioningService } = require('../dist/tenancy/tenant-provisioning.service');
const { AccessExpiryService } = require('../dist/tenancy/access-expiry.service');

const prisma = new PrismaClient();
const config = new ConfigService({ ACCESS_GRANT_CASCADE: 'true', FEATURE_INVOICING: 'true' });
const access = new AccessService(prisma,
  new CeilingService(new FeatureFlagsService(config), new SaasEntitlementsService(prisma), config),
  new AccessCacheService({ isEnabled: () => false }, config));
const audit = new AuditService(prisma);
const grants = new GrantService(prisma, access, audit, config);
const appsService = new TenantAppsService(audit);
const provision = new TenantProvisioningService(appsService, audit);
const expiry = new AccessExpiryService(prisma, grants, audit, appsService);

after(() => prisma.$disconnect());

async function user(label) {
  return prisma.user.create({ data: { email: `expiry-${label}-${randomUUID()}@fixture.invalid`, passwordHash: 'fixture' } });
}

test('expiry removes due tenant and platform grants, follows their cascades, and marks app expiry once', async () => {
  const [owner, grantor, recipient] = await Promise.all(['owner', 'grantor', 'recipient'].map(user));
  const { organization } = await prisma.$transaction((tx) =>
    provision.provision(tx, { name: 'Grant expiry fixture', ownerUserId: owner.id }));
  const organizationId = organization.id;
  const actor = await access.resolve(owner.id, organizationId);
  const [source, target] = await Promise.all([grantor, recipient].map(({ id }) =>
    prisma.organizationMember.create({ data: { organizationId, userId: id } })));
  const delegate = await grants.createRole(actor, { name: 'Expiry delegate', permissionKeys: ['invoice.documents.issue'] });
  const due = new Date(Date.now() - 86_400_000);
  const future = new Date(Date.now() + 86_400_000);
  const tenantGrant = await prisma.memberRole.create({ data: { membershipId: source.id, roleId: delegate.id, expiresAt: due } });
  const dependent = await prisma.memberRole.create({ data: {
    membershipId: target.id, roleId: delegate.id, grantedByUserId: grantor.id,
  } });
  const override = await prisma.memberPermissionOverride.create({ data: {
    membershipId: source.id, permissionKey: 'invoice.contacts.read', effect: 'ALLOW', expiresAt: due,
  } });
  const untouched = await prisma.memberPermissionOverride.create({ data: {
    membershipId: source.id, permissionKey: 'invoice.items.read', effect: 'ALLOW', expiresAt: future,
  } });
  const role = await prisma.role.create({ data: {
    key: `expiry-${randomUUID()}`, name: 'Expiry staff', scope: 'PLATFORM',
    permissions: { create: { permissionKey: 'platform.catalog.read' } },
  } });
  const platform = await prisma.platformRoleAssignment.create({ data: { userId: grantor.id, roleId: role.id, expiresAt: due } });
  const delegatedPlatform = await prisma.platformRoleAssignment.create({ data: {
    userId: recipient.id, roleId: role.id, grantedByUserId: grantor.id,
  } });
  const impersonation = await prisma.impersonationSession.create({ data: {
    actorUserId: owner.id, targetUserId: grantor.id, organizationId, reason: 'Fixture expired session', expiresAt: due,
  } });
  const app = await prisma.tenantApp.update({
    where: { organizationId_appKey: { organizationId, appKey: 'blog' } }, data: { expiresAt: due },
  });

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('tenant-grant-expiry'))`;
    assert.equal((await expiry.run()).skipped, true);
  });

  const changes = await expiry.run();
  assert.equal(changes.skipped, false);
  assert.ok(changes.roles >= 1 && changes.overrides >= 1 && changes.platform >= 1 && changes.impersonations >= 1);
  const countById = (model, ...ids) => model.count({ where: { id: { in: ids } } });
  assert.equal(await countById(prisma.memberRole, tenantGrant.id, dependent.id), 0);
  assert.equal(await countById(prisma.memberPermissionOverride, override.id), 0);
  assert.equal(await countById(prisma.memberPermissionOverride, untouched.id), 1);
  assert.equal(await countById(prisma.platformRoleAssignment, platform.id, delegatedPlatform.id), 0);
  assert.ok((await prisma.impersonationSession.findUnique({ where: { id: impersonation.id } })).endedAt);
  const countAppEvents = () => prisma.auditLog.count({ where: { action: 'tenant.app.expired', resourceId: app.id } });
  assert.equal(await countAppEvents(), 1);
  const beforeRetry = await prisma.organization.findUnique({ where: { id: organizationId } });
  await expiry.run();
  assert.equal(await countAppEvents(), 1);
  assert.equal((await prisma.organization.findUnique({ where: { id: organizationId } })).accessVersion, beforeRetry.accessVersion);
});
