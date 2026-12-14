const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, before, test } = require('node:test');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const api = process.env.E2E_API_URL || process.env.API_URL || 'http://localhost:4201/api/v1';
const origin = process.env.E2E_ORIGIN || process.env.ORIGIN || 'http://localhost:5173';
const password = 'Platform-fixture-password-54!';
let owner;
let other;
let superAdmin;
let support;
let delegate;
let member;
let ownerMembership;
let memberRole;

async function request(actor, path, method = 'GET', body) {
  const headers = { Origin: origin };
  if (actor) headers.Authorization = `Bearer ${actor.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const options = { method, headers };
  if (body !== undefined) options.body = JSON.stringify(body);
  const response = await fetch(api + path, options);
  const payload = await response.json();
  return { status: response.status, payload, data: payload.data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

async function expect(actor, path, method = 'GET', body, status = 200) {
  const result = await request(actor, path, method, body);
  assert.equal(result.status, status, JSON.stringify(result.payload));
  return result;
}

async function register(label) {
  const email = `platform-${label}-${randomUUID()}@fixture.invalid`;
  const { data, cookie } = await expect(null, '/auth/register', 'POST', { email, password, organizationName: email }, 201);
  const token = data.accessToken;
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
  return { email, token, cookie, userId: claims.sub, organizationId: claims.orgId };
}

before(async () => {
  [owner, other, superAdmin, support, delegate] = await Promise.all(
    ['owner', 'other', 'super', 'support', 'delegate'].map(register),
  );
  const supportRole = await prisma.role.findFirstOrThrow({ where: { scope: 'PLATFORM', key: 'support', isSystem: true } });
  const manageRole = await prisma.role.create({
    data: { scope: 'PLATFORM', key: `fixture-${randomUUID()}`, name: 'Fixture tenant delegate',
      permissions: { create: [{ permissionKey: 'platform.tenant_members.manage' }, { permissionKey: 'platform.tenant_members.read' }] } },
  });
  await prisma.$transaction([
    prisma.user.update({ where: { id: superAdmin.userId }, data: { isSuperAdmin: true, accessVersion: { increment: 1 } } }),
    prisma.platformRoleAssignment.create({ data: { userId: support.userId, roleId: supportRole.id } }),
    prisma.platformRoleAssignment.create({ data: { userId: delegate.userId, roleId: manageRole.id } }),
  ]);
  const [ownerRecord, defaultRole] = await Promise.all([
    prisma.organizationMember.findFirstOrThrow({ where: { organizationId: owner.organizationId, userId: owner.userId } }),
    prisma.role.findFirstOrThrow({ where: { scope: 'TENANT', key: 'member', isSystem: true } }),
  ]);
  ownerMembership = ownerRecord;
  memberRole = defaultRole;
  member = await prisma.organizationMember.create({ data: {
    organizationId: owner.organizationId, userId: other.userId, memberRoles: { create: { roleId: memberRole.id } },
  } });
});
after(() => prisma.$disconnect());

test('platform tenant reads require platform permissions and support cannot mutate', async () => {
  const path = `/platform/tenants/${owner.organizationId}`;
  const reads = ['/platform/tenants', path, `${path}/apps`, `${path}/ceiling`, `${path}/members`,
    `${path}/members/${member.id}/effective-permissions`, '/platform/apps', '/platform/permissions'];
  for (const route of reads) {
    assert.equal((await expect(owner, route, 'GET', undefined, 403)).payload.code, 'PERMISSION_DENIED');
    await expect(support, route);
  }
  await expect(owner, '/platform/feature-flags', 'GET', undefined, 403);
  await expect(support, '/platform/feature-flags', 'GET', undefined, 403);
  await expect(superAdmin, '/platform/feature-flags');
  for (const [route, method, body] of [
    ['/platform/tenants', 'POST', { name: 'Denied', ownerUserId: owner.userId }],
    [path, 'PATCH', { name: 'Denied' }],
    [`${path}/suspend`, 'POST', { reason: 'Denied' }],
    [`${path}/reactivate`, 'POST', { reason: 'Denied' }],
    [`${path}/delete-request`, 'POST', { reason: 'Denied' }],
    [`${path}/apps/invoice`, 'PUT', { status: 'DISABLED', reason: 'Denied' }],
    [`${path}/permission-overrides`, 'PUT', { items: [] }],
    [`${path}/members/${member.id}/roles`, 'PUT', { roleIds: [] }],
  ]) {
    await expect(support, route, method, body, 403);
  }
  const queried = await expect(support, `/platform/tenants?search=${encodeURIComponent(owner.email)}&status=ACTIVE&app=invoice`);
  assert.deepEqual(queried.data.items.map(({ id }) => id), [owner.organizationId]);
  const detail = (await expect(support, path)).data;
  assert.equal(detail.id, owner.organizationId);
  assert.ok(detail.members.items.some(({ id }) => id === member.id));
  const explanation = (await expect(support, `${path}/members/${member.id}/effective-permissions`)).data;
  assert.ok(explanation.explanation.some(({ key, allowed }) => key === 'invoice.businesses.read' && allowed));
  await expect(support, `${path}/members/${randomUUID()}/effective-permissions`, 'GET', undefined, 404);
  const system = await prisma.organization.findUniqueOrThrow({ where: { slug: 'internal-anonymous-tools' } });
  await expect(superAdmin, `/platform/tenants/${system.id}`, 'GET', undefined, 404);
});

test('platform provisioning, rename and deletion request preserve data and audit changes', async () => {
  const created = await expect(superAdmin, '/platform/tenants', 'POST', { name: 'Provisioned fixture', ownerUserId: owner.userId, apps: [] }, 201);
  const id = created.data.id;
  const path = `/platform/tenants/${id}`;
  assert.equal(created.data.ownerUserId, owner.userId);
  await expect(superAdmin, path, 'PATCH', { name: 'Renamed fixture' });
  assert.equal((await expect(support, path)).data.name, 'Renamed fixture');
  await expect(superAdmin, `${path}/delete-request`, 'POST', { reason: 'Deletion request fixture' }, 201);
  assert.equal((await expect(support, path)).data.status, 'PENDING_DELETION');
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: id } }), 1);
  const audit = await prisma.auditLog.findFirstOrThrow({ where: {
    organizationId: id, action: 'platform.tenant.delete_requested', category: 'ACCESS',
  } });
  assert.equal(audit.beforeJson.status, 'ACTIVE');
  assert.equal(audit.afterJson.status, 'PENDING_DELETION');
  assert.equal(audit.actorType, 'SUPER_ADMIN');
});

test('platform app and override changes take effect immediately and keep role grants', async () => {
  const path = `/platform/tenants/${owner.organizationId}`;
  const invoice = '/invoicing/businesses';
  await expect(owner, invoice);
  const roleCount = await prisma.memberRole.count({ where: { membershipId: ownerMembership.id } });
  const original = await prisma.organization.findUniqueOrThrow({ where: { id: owner.organizationId } });
  await expect(superAdmin, `${path}/apps/invoice`, 'PUT', { status: 'DISABLED', reason: 'Fixture disable' });
  const denial = await expect(owner, invoice, 'GET', undefined, 403);
  assert.equal(denial.payload.code, 'APP_DISABLED');
  await expect(other, '/invoicing/businesses');
  await expect(superAdmin, `${path}/apps/invoice`, 'PUT', { status: 'ENABLED', reason: 'Fixture re-enable' });
  await expect(owner, invoice);
  await expect(superAdmin, `${path}/permission-overrides`, 'PUT', { items: [
    { permissionKey: 'invoice.businesses.read', effect: 'DENY', reason: 'Restriction fixture' },
  ] });
  await expect(owner, invoice, 'GET', undefined, 403);
  assert.ok(!(await expect(support, `${path}/ceiling`)).data.permissions.includes('invoice.businesses.read'));
  await expect(superAdmin, `${path}/permission-overrides`, 'PUT', { items: [] });
  await expect(owner, invoice);
  assert.equal(await prisma.memberRole.count({ where: { membershipId: ownerMembership.id } }), roleCount);
  const updated = await prisma.organization.findUniqueOrThrow({ where: { id: owner.organizationId } });
  assert.ok(updated.accessVersion >= original.accessVersion + 4);
  const events = await prisma.auditLog.findMany({ where: {
    organizationId: owner.organizationId, action: { in: ['platform.tenant.app_changed', 'platform.tenant.overrides_replaced'] },
  } });
  assert.equal(events.length, 4);
  assert.ok(events.every(({ category, beforeJson, afterJson }) => category === 'ACCESS' && beforeJson !== null && afterJson !== null));
});

test('platform delegation works without membership and still protects the last permanent owner', async () => {
  const path = `/platform/tenants/${owner.organizationId}`;
  await expect(delegate, `${path}/members/${member.id}/roles`, 'PUT', { roleIds: [memberRole.id] });
  const result = await expect(delegate, `${path}/members/${ownerMembership.id}/roles`, 'PUT', { roleIds: [] }, 409);
  assert.equal(result.payload.code, 'LAST_OWNER');
  const event = await prisma.auditLog.findFirstOrThrow({ where: {
    organizationId: owner.organizationId, userId: delegate.userId, action: 'access.member.roles_replaced',
    resourceId: member.id, category: 'ACCESS',
  } });
  assert.ok(event.beforeJson && event.afterJson);
});

test('suspension blocks tenant operations on the next request and leaves billing readable', async () => {
  const path = `/platform/tenants/${owner.organizationId}`;
  const entered = await expect(superAdmin, '/auth/switch-tenant', 'POST', { organizationId: owner.organizationId });
  const activeStaff = { token: entered.data.accessToken };
  await expect(superAdmin, `${path}/suspend`, 'POST', { reason: 'Suspension fixture' }, 201);
  try {
    for (const actor of [owner, activeStaff]) {
      const result = await expect(actor, '/tenant', 'GET', undefined, 403);
      assert.equal(result.payload.code, 'TENANT_SUSPENDED');
      await expect(actor, '/me/access');
      await expect(actor, '/blog-studio/subscription');
    }
    await expect(support, path);
    await expect(activeStaff, path);
  } finally {
    await expect(activeStaff, `${path}/reactivate`, 'POST', {}, 201);
  }
  await expect(owner, '/tenant');
});

test('platform tenant writes use the stricter named throttle', async () => {
  const path = `/platform/tenants/${owner.organizationId}`;
  const body = { name: 'Throttled fixture' };
  const responses = [];
  for (let index = 0; index < 11; index += 1) {
    responses.push((await request(superAdmin, path, 'PATCH', body)).status);
  }
  assert.ok(responses.includes(200));
  assert.equal(responses.at(-1), 429);
});
