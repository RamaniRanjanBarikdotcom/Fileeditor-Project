const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, before, test } = require('node:test');
const { ConfigService } = require('@nestjs/config');
const { PrismaClient } = require('@prisma/client');
const { AccessService } = require('../dist/access/access.service');
const { AccessCacheService } = require('../dist/access/access-cache.service');
const { CeilingService } = require('../dist/access/ceiling.service');
const { TenantAppsService } = require('../dist/access/tenant-apps.service');
const { AuditService } = require('../dist/audit/audit.service');
const { FeatureFlagsService } = require('../dist/feature-flags/feature-flags.service');
const { SaasEntitlementsService } = require('../dist/saas-plans/saas-entitlements.service');
const { GrantService } = require('../dist/tenancy/grant.service');

const prisma = new PrismaClient();
const config = new ConfigService({ FEATURE_INVOICING: 'true', ACCESS_GRANT_CASCADE: 'true' });
const access = new AccessService(prisma,
  new CeilingService(new FeatureFlagsService(config), new SaasEntitlementsService(prisma), config),
  new AccessCacheService({ isEnabled: () => false }, config));
const service = new GrantService(prisma, access, new AuditService(prisma), config);
const issue = 'invoice.documents.void';
const assign = 'tenant.members.assign_roles';
const invite = 'tenant.members.invite';
let org;
let owner;
let ownerRole;
let grantor;
let recipient;
let downstream;
let independent;
let elevatedRole;

const code = (expected) => (error) => error.getResponse().code === expected;
const subject = (userId) => access.resolve(userId, org.id);

async function fixtureUser(prefix, legacyRole = 'MEMBER') {
  const user = await prisma.user.create({
    data: { email: `grant-${prefix}-${randomUUID()}@fixture.invalid`, passwordHash: 'fixture-no-login' },
  });
  if (!org) return { userId: user.id };
  return prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: legacyRole } });
}

before(async () => {
  const ownerUser = await fixtureUser('owner');
  ownerRole = await prisma.role.findFirstOrThrow({ where: {
    organizationId: null, scope: 'TENANT', key: 'owner', isSystem: true,
  } });
  org = await prisma.$transaction(async (tx) => {
    const organization = await tx.organization.create({ data: {
      name: 'Delegation fixture', slug: `grant-fixture-${randomUUID()}`, ownerUserId: ownerUser.userId,
      members: { create: { userId: ownerUser.userId, role: 'OWNER', memberRoles: { create: { roleId: ownerRole.id } } } },
    } });
    await new TenantAppsService().provisionDefaults(tx, organization.id);
    return organization;
  });
  owner = await subject(ownerUser.userId);
  [grantor, recipient, downstream, independent] = await Promise.all(
    ['grantor', 'recipient', 'downstream', 'independent'].map((label) => fixtureUser(label)),
  );
  elevatedRole = await service.createRole(owner, {
    name: 'Delegate invoice void', permissionKeys: [issue, assign, invite],
  });
});

after(() => prisma.$disconnect());

test('role assignment cascades to dependent grants in the same transaction', async () => {
  await service.replaceRoles(owner, grantor.id, [elevatedRole.id]);
  await service.replaceRoles(await subject(grantor.userId), recipient.id, [elevatedRole.id]);
  await service.replaceRoles(await subject(recipient.userId), downstream.id, [elevatedRole.id]);
  assert.equal(access.can(issue, await subject(downstream.userId)), true);

  await service.replaceRoles(owner, grantor.id, []);
  assert.equal(access.can(issue, await subject(recipient.userId)), false);
  assert.equal(access.can(issue, await subject(downstream.userId)), false);
  const events = await prisma.auditLog.findMany({ where: { organizationId: org.id, action: 'access.role.revoked_by_cascade' } });
  assert.equal(events.length, 2);
  for (const event of events) {
    assert.equal(event.category, 'ACCESS');
    assert.ok(event.beforeJson.membershipId);
    assert.equal(event.afterJson, null);
  }
});

test('a DENY removes dependent ALLOW grants and ceiling changes preserve grants', async () => {
  await service.replaceRoles(owner, grantor.id, [elevatedRole.id]);
  await service.replaceOverrides(await subject(grantor.userId), recipient.id, [{ permissionKey: issue, effect: 'ALLOW' }]);
  assert.equal(access.can(issue, await subject(recipient.userId)), true);
  const app = { organizationId: org.id, appKey: 'invoice' };
  await prisma.$transaction([
    prisma.tenantApp.update({ where: { organizationId_appKey: app }, data: { status: 'DISABLED' } }),
    prisma.organization.update({ where: { id: org.id }, data: { accessVersion: { increment: 1 } } }),
  ]);
  assert.equal(access.can(issue, await subject(recipient.userId)), false);
  assert.equal(await prisma.memberPermissionOverride.count({ where: { membershipId: recipient.id, permissionKey: issue } }), 1);
  await prisma.$transaction([
    prisma.tenantApp.update({ where: { organizationId_appKey: app }, data: { status: 'ENABLED' } }),
    prisma.organization.update({ where: { id: org.id }, data: { accessVersion: { increment: 1 } } }),
  ]);
  assert.equal(access.can(issue, await subject(recipient.userId)), true);
  await service.replaceOverrides(owner, grantor.id, [{ permissionKey: issue, effect: 'DENY' }]);
  assert.equal(await prisma.memberPermissionOverride.count({ where: { membershipId: recipient.id, permissionKey: issue } }), 0);
});

test('an invite drops roles its inviter has lost and rejects excessive grants at creation', async () => {
  const actor = await subject(grantor.userId);
  await assert.rejects(prisma.$transaction((tx) =>
    service.inviteRoleIds(tx, actor, org.id, [elevatedRole.id])), code('PERMISSION_DELEGATION_EXCEEDED'));
  assert.deepEqual(await prisma.$transaction((tx) =>
    service.inviteRoleIds(tx, actor, org.id, [elevatedRole.id], true)), {
    accepted: [], dropped: [elevatedRole.id],
  });
  await service.replaceOverrides(owner, grantor.id, []);
  const current = await subject(grantor.userId);
  assert.deepEqual(await prisma.$transaction((tx) =>
    service.inviteRoleIds(tx, current, org.id, [elevatedRole.id])), {
    accepted: [elevatedRole.id], dropped: [],
  });
});

test('suspension or removal of the grantor preserves previously issued grants', async () => {
  await service.replaceRoles(await subject(grantor.userId), recipient.id, [elevatedRole.id]);
  await service.setMemberStatus(owner, grantor.id, 'SUSPENDED');
  await prisma.$transaction(async (tx) => {
    await service.lockTenant(tx, org.id);
    assert.equal(await service.cascadeFrom(org.id, grantor.userId, tx), 0);
  });
  assert.equal(access.can(issue, await subject(recipient.userId)), true);
  await service.removeMember(owner, grantor.id);
  await prisma.$transaction(async (tx) => {
    await service.lockTenant(tx, org.id);
    assert.equal(await service.cascadeFrom(org.id, grantor.userId, tx), 0);
  });
  assert.equal(access.can(issue, await subject(recipient.userId)), true);
});

test('editing a role respects the cascade flag and rolls back when the audit write fails', async () => {
  const actor = await fixtureUser('cascade-configuration');
  const target = await fixtureUser('cascade-recipient');
  const role = await service.createRole(owner, { name: 'Temporary delegation', permissionKeys: [issue, assign] });
  const delegated = await service.createRole(owner, { name: 'Temporary recipient', permissionKeys: [issue] });
  await service.replaceRoles(owner, actor.id, [role.id]);
  await service.replaceRoles(await subject(actor.userId), target.id, [delegated.id]);
  const audit = new AuditService(prisma);
  const rollback = new GrantService(prisma, access, {
    record: async (event, tx) => {
      await audit.record(event, tx);
      if (event.action === 'access.role.edited') throw new Error('fixture-audit-rollback');
    },
  }, config);
  const count = () => prisma.auditLog.count({ where: { action: 'access.role.edited', resourceId: role.id } });
  await assert.rejects(rollback.updateRole(owner, role.id, { permissionKeys: [assign] }), /fixture-audit-rollback/);
  assert.equal(await count(), 0);
  assert.equal(access.can(issue, await subject(actor.userId)), true);
  assert.equal(access.can(issue, await subject(target.userId)), true);

  const disabled = new GrantService(prisma, access, audit, new ConfigService({ ACCESS_GRANT_CASCADE: 'false' }));
  await disabled.updateRole(owner, role.id, { permissionKeys: [assign] });
  assert.equal(await count(), 1);
  assert.equal(access.can(issue, await subject(actor.userId)), false);
  assert.equal(access.can(issue, await subject(target.userId)), true);

  await service.updateRole(owner, role.id, { permissionKeys: [issue, assign] });
  await service.updateRole(owner, role.id, { permissionKeys: [assign] });
  assert.equal(access.can(issue, await subject(target.userId)), false);
});

test('the last owner cannot be removed or suspended, and another permanent owner permits departure', async () => {
  await assert.rejects(service.removeMember(owner, owner.membershipId, true), code('LAST_OWNER'));
  await assert.rejects(service.setMemberStatus(owner, owner.membershipId, 'SUSPENDED'), code('LAST_OWNER'));
  await service.replaceRoles(owner, independent.id, [ownerRole.id]);
  await service.removeMember(owner, owner.membershipId, true);
  assert.ok((await subject(independent.userId)).roleKeys.includes('owner'));
});
