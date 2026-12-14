const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, before, test } = require('node:test');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const api = process.env.E2E_API_URL || process.env.API_URL || 'http://localhost:4201/api/v1';
const origin = process.env.E2E_ORIGIN || process.env.ORIGIN || 'http://localhost:5173';
const password = 'Switch-fixture-password-51!';
let one;
let two;
let other;
let staff;
let attached;

function claims(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}
async function call(path, { method, token, cookie, body } = {}) {
  const headers = { Origin: origin };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const options = { method, headers };
  if (body !== undefined) {
    options.method ??= 'POST';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(api + path, options);
  const payload = await response.json();
  return { status: response.status, data: payload.data, payload, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

async function register(label) {
  const email = `${label}-${randomUUID()}@fixture.invalid`;
  const result = await call('/auth/register', { body: { email, password } });
  assert.equal(result.status, 201);
  const token = result.data.accessToken;
  return { email, token, cookie: result.cookie, userId: claims(token).sub, organizationId: claims(token).orgId };
}

before(async () => {
  [one, two, other, staff] = await Promise.all(['one', 'two', 'other', 'staff'].map(register));
  const memberRole = await prisma.role.findFirstOrThrow({
    where: { organizationId: null, scope: 'TENANT', key: 'member', isSystem: true },
  });
  attached = await prisma.organizationMember.create({
    data: { organizationId: two.organizationId, userId: one.userId, memberRoles: { create: { roleId: memberRole.id } } },
  });
});
after(() => prisma.$disconnect());

test('registration creates the tenant, owner grant, default apps and ACCESS audit atomically', async () => {
  const organization = await prisma.organization.findUniqueOrThrow({
    where: { id: one.organizationId },
    include: { tenantApps: true, members: { include: { memberRoles: { include: { role: true } } } } },
  });
  assert.equal(organization.ownerUserId, one.userId);
  assert.ok(organization.tenantApps.some(({ appKey, source }) => appKey === 'invoice' && source === 'DEFAULT'));
  assert.equal(organization.members[0].memberRoles[0].role.key, 'owner');
  const event = await prisma.auditLog.findFirstOrThrow({ where: {
    organizationId: one.organizationId, action: 'tenant.created', category: 'ACCESS',
  } });
  assert.equal(event.userId, one.userId);
  assert.equal(event.afterJson.ownerUserId, one.userId);
});

test('manual provisioning persists an explicit empty app selection', async () => {
  const { TenantProvisioningService } = require('../dist/tenancy/tenant-provisioning.service');
  const { TenantAppsService } = require('../dist/access/tenant-apps.service');
  const { AuditService } = require('../dist/audit/audit.service');
  const provisioning = new TenantProvisioningService(new TenantAppsService(), new AuditService(prisma));
  const result = await prisma.$transaction((tx) => provisioning.provision(tx, {
    name: 'Manual workspace fixture', ownerUserId: one.userId, apps: [],
  }));
  const rows = await prisma.tenantApp.findMany({ where: { organizationId: result.organization.id } });
  assert.ok(rows.length > 0);
  assert.ok(rows.every(({ source, status }) => source === 'MANUAL' && status === 'DISABLED'));
});

test('switching is scoped to memberships and persists only for the issuing device', async () => {
  const path = '/auth/switch-tenant';
  const unauthorized = await call(path, { token: one.token, body: { organizationId: other.organizationId } });
  assert.equal(unauthorized.status, 403, JSON.stringify(unauthorized.payload));
  const secondDevice = await call('/auth/login', { body: { email: one.email, password } });
  assert.equal(secondDevice.status, 200);
  const switchResult = await call(path, { token: one.token, body: { organizationId: two.organizationId } });
  assert.equal(switchResult.status, 200, JSON.stringify(switchResult.payload));
  assert.equal(claims(switchResult.data.accessToken).orgId, two.organizationId);
  assert.equal(switchResult.data.access.tenant.id, two.organizationId);

  const original = await call('/auth/refresh', { method: 'POST', cookie: one.cookie });
  const second = await call('/auth/refresh', { method: 'POST', cookie: secondDevice.cookie });
  assert.equal(original.status, 200, JSON.stringify(original.payload));
  assert.equal(second.status, 200);
  assert.equal(claims(original.data.accessToken).orgId, two.organizationId);
  assert.equal(claims(second.data.accessToken).orgId, one.organizationId);
  await prisma.organizationMember.update({ where: { id: attached.id }, data: { status: 'SUSPENDED' } });
  const fallback = await call('/auth/refresh', { method: 'POST', cookie: original.cookie });
  assert.equal(fallback.status, 200);
  assert.equal(claims(fallback.data.accessToken).orgId, one.organizationId);
  await prisma.organizationMember.delete({ where: { id: attached.id } });
  const orphaned = await call('/me/access', { token: original.data.accessToken });
  assert.equal(orphaned.status, 200, JSON.stringify(orphaned.payload));
  assert.equal(orphaned.data.tenant, null);
  const recovered = await call(path, { token: original.data.accessToken, body: { organizationId: one.organizationId } });
  assert.equal(recovered.status, 200);
  assert.equal(recovered.data.access.tenant.id, one.organizationId);
});

test('super admin can enter a tenant without membership and gets an audit record, with system tenants excluded', async () => {
  await prisma.user.update({
    where: { id: staff.userId }, data: { isSuperAdmin: true, accessVersion: { increment: 1 } },
  });
  const result = await call('/auth/switch-tenant', { token: staff.token, body: { organizationId: two.organizationId } });
  assert.equal(result.status, 200, JSON.stringify(result.payload));
  assert.equal(result.data.access.tenant.id, two.organizationId);
  assert.equal(result.data.access.isSuperAdmin, true);
  const event = await prisma.auditLog.findFirstOrThrow({ where: {
    organizationId: two.organizationId, userId: staff.userId, action: 'platform.tenant.entered', category: 'ACCESS',
  } });
  assert.equal(event.afterJson.organizationId, two.organizationId);
  const system = await prisma.organization.findUniqueOrThrow({ where: { slug: 'internal-anonymous-tools' } });
  assert.equal((await call('/auth/switch-tenant', {
    token: result.data.accessToken, body: { organizationId: system.id },
  })).status, 403);
});
