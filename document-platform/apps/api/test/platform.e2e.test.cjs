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

test('account administration honors permissions and revokes old access and refresh tokens', async () => {
  const target = await register('session-revocation');
  const path = `/platform/users/${target.userId}`;
  await expect(owner, '/platform/users', 'GET', undefined, 403);
  const users = await expect(support, `/platform/users?search=${encodeURIComponent(target.email)}`);
  assert.deepEqual(users.data.items.map(({ id }) => id), [target.userId]);
  const user = await expect(support, path);
  assert.equal(user.data.id, target.userId);
  assert.equal(JSON.stringify(user.data).includes('passwordHash'), false);
  assert.equal(JSON.stringify(user.data).includes('tokenHash'), false);
  for (const action of ['suspend', 'reactivate', 'sign-out']) {
    await expect(support, `${path}/${action}`, 'POST', { reason: 'Fixture request' }, 403);
  }
  await expect(superAdmin, `${path}/sign-out`, 'POST', {}, 201);
  const access = await expect(target, '/me/access', 'GET', undefined, 401);
  assert.equal(access.payload.code, 'SESSION_REVOKED');
  const refresh = await fetch(`${api}/auth/refresh`, { method: 'POST', headers: { Origin: origin, Cookie: target.cookie } });
  assert.equal(refresh.status, 401);
  const next = await expect(null, '/auth/login', 'POST', { email: target.email, password }, 200);
  await expect({ token: next.data.accessToken }, '/me/access');
  await expect(superAdmin, `${path}/suspend`, 'POST', { reason: 'Suspension fixture' }, 201);
  await expect({ token: next.data.accessToken }, '/me/access', 'GET', undefined, 401);
  await expect(superAdmin, `${path}/reactivate`, 'POST', {}, 201);
  const reactivated = await expect(null, '/auth/login', 'POST', { email: target.email, password }, 200);
  await expect({ token: reactivated.data.accessToken }, '/me/access');
});

test('platform staff can delegate their own grantable keys to other users only', async () => {
  const target = await register('staff-recipient');
  const manager = await register('staff-manager');
  const path = '/platform/roles';
  const assign = (id) => `/platform/staff/${id}/roles`;
  const created = await expect(superAdmin, path, 'POST', {
    name: 'Staff provisioner fixture', permissionKeys: ['platform.staff.manage', 'platform.staff.read', 'platform.catalog.read'],
  }, 201);
  await expect(superAdmin, assign(manager.userId), 'PUT', { roleIds: [created.data.id] });
  await expect(manager, path);
  await expect(support, path, 'GET', undefined, 403);
  await expect(support, path, 'POST', { name: 'Denied fixture', permissionKeys: [] }, 403);
  const rejected = await expect(manager, path, 'POST', {
    name: 'Escalation fixture', permissionKeys: ['platform.impersonate', 'platform.tenant_apps.manage', 'invoice.documents.read'],
  }, 403);
  assert.equal(rejected.payload.code, 'PERMISSION_DELEGATION_EXCEEDED');
  const role = await expect(manager, path, 'POST', { name: 'Catalog reader fixture', permissionKeys: ['platform.catalog.read'] }, 201);
  const rolePath = `${path}/${role.data.id}`;
  await expect(manager, rolePath);
  await expect(support, rolePath, 'PATCH', { name: 'Denied fixture' }, 403);
  await expect(support, rolePath, 'DELETE', undefined, 403);
  await expect(manager, assign(manager.userId), 'PUT', { roleIds: [role.data.id] }, 403);
  await expect(support, assign(target.userId), 'PUT', { roleIds: [role.data.id] }, 403);
  await expect(manager, assign(target.userId), 'PUT', { roleIds: [created.data.id] });
  await expect(manager, assign(target.userId), 'PUT', { roleIds: [role.data.id] });
  await expect(target, '/platform/apps');
  await expect(manager, rolePath, 'PATCH', { name: 'Catalog fixture revised' });
  await expect(superAdmin, `${path}/${created.data.id}`, 'PATCH', {
    permissionKeys: ['platform.staff.manage', 'platform.staff.read'],
  });
  await expect(target, '/platform/apps', 'GET', undefined, 403);
  await expect(superAdmin, rolePath, 'DELETE');
  const event = await prisma.auditLog.findFirstOrThrow({ where: { action: 'access.platform_role.revoked_by_cascade', beforeJson: { path: ['recipientUserId'], equals: target.userId } } });
  assert.equal(event.category, 'ACCESS');
});

test('role templates require super-admin access and preserve non-grantable keys', async () => {
  const path = '/platform/role-templates/viewer';
  await expect(support, path, 'PATCH', { permissionKeys: [] }, 403);
  await expect(superAdmin, path, 'PATCH', { permissionKeys: ['tenant.ownership.transfer'] }, 403);
  const role = await prisma.role.findFirstOrThrow({ where: { key: 'viewer', isSystem: true }, include: { permissions: true } });
  const keys = role.permissions.map(({ permissionKey }) => permissionKey);
  const response = await expect(superAdmin, path, 'PATCH', { permissionKeys: keys });
  assert.deepEqual([...response.data.permissionKeys].sort(), keys.sort());
});

test('platform audit read and export have distinct permissions and audit access', async () => {
  const action = `fixture-audit-${randomUUID()}`;
  const secret = `fixture-secret-${randomUUID()}`;
  await prisma.auditLog.createMany({ data: [owner, other].map((actor) => ({
    action, category: 'ACCESS', userId: actor.userId, organizationId: actor.organizationId,
    metadataJson: { authorization: secret },
  })) });
  await expect(owner, '/platform/audit-logs', 'GET', undefined, 403);
  const list = `/platform/audit-logs?actionPrefix=${action}`;
  const { data: first } = await expect(support, `${list}&limit=1`);
  assert.equal(first.items.length, 1);
  assert.equal(JSON.stringify(first.items).includes(secret), false);
  assert.ok(first.nextCursor);
  const { data: second } = await expect(support, `${list}&limit=1&cursor=${encodeURIComponent(first.nextCursor)}`);
  assert.equal(second.items.length, 1);
  assert.notEqual(second.items[0].organizationId, first.items[0].organizationId);
  const scoped = await expect(support, `${list}&organizationId=${owner.organizationId}`);
  assert.deepEqual(scoped.data.items.map(({ organizationId }) => organizationId), [owner.organizationId]);
  await expect(support, `/platform/audit-logs/export?actionPrefix=${action}`, 'GET', undefined, 403);
  const csv = await fetch(`${api}/platform/audit-logs/export?actionPrefix=${action}`, {
    headers: { Origin: origin, Authorization: `Bearer ${superAdmin.token}` },
  });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const body = await csv.text();
  assert.ok(body.includes(owner.organizationId) && body.includes(other.organizationId));
  assert.equal(body.includes(secret), false);
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const count = await prisma.auditLog.count({ where: { OR: [
      { action: 'platform.audit.viewed', userId: support.userId },
      { action: 'platform.audit.exported', userId: superAdmin.userId },
    ] } });
    if (count >= 4) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail('Audit viewing and export events were not flushed.');
});

test('system log views are read-only and omit provider and job secrets', async () => {
  const fixtureId = randomUUID();
  const secret = `fixture-secret-${randomUUID()}`;
  await prisma.webhookEvent.create({ data: { provider: 'STRIPE', eventId: fixtureId, eventType: 'fixture.event',
    payloadJson: { apiKey: secret, cardNumber: secret } } });
  await prisma.outboxEvent.create({ data: { aggregateType: 'fixture', aggregateId: fixtureId, eventType: 'fixture.failed',
    status: 'FAILED', payloadJson: { password: secret }, lastError: secret } });
  await prisma.auditLog.create({ data: { organizationId: owner.organizationId, userId: owner.userId,
    action: 'BLOG_FIXTURE_FAILED', resourceType: 'BlogGenerationJob', metadataJson: { prompt: secret } } });
  const records = {};
  for (const key of ['conversion-events', 'webhook-events', 'outbox', 'queues', 'blog-logs']) {
    const path = `/platform/system/${key}`;
    await expect(owner, path, 'GET', undefined, 403);
    const response = await expect(support, path);
    assert.equal(JSON.stringify(response.data).includes(secret), false);
    records[key] = response.data;
    await expect(support, path, 'POST', {}, 404);
  }
  assert.ok(records['webhook-events'].items.some(({ eventId }) => eventId === fixtureId));
  assert.ok(records.outbox.items.some(({ aggregateId }) => aggregateId === fixtureId));
  assert.ok(records['blog-logs'].items.some(({ organizationId }) => organizationId === owner.organizationId));
  assert.equal(records.queues.enabled, process.env.REDIS_ENABLED !== 'false');
});

test('impersonation uses target access, denies sensitive actions, and can end its own session', async () => {
  const target = await register('impersonated-owner');
  const path = '/platform/impersonations';
  const body = { targetUserId: target.userId, organizationId: target.organizationId, reason: 'Support incident fixture', minutes: 2 };
  await expect(support, path, 'GET', undefined, 403);
  await expect(support, path, 'POST', body, 403);
  await expect(superAdmin, path, 'POST', { ...body, reason: '  ' }, 400);
  await expect(superAdmin, path, 'POST', { ...body, minutes: 61 }, 400);
  await expect(superAdmin, path, 'POST', { ...body, targetUserId: support.userId, organizationId: support.organizationId }, 403);
  await expect(superAdmin, path, 'POST', { ...body, targetUserId: superAdmin.userId, organizationId: superAdmin.organizationId }, 403);
  await expect(superAdmin, path, 'POST', { ...body, organizationId: other.organizationId }, 404);
  const started = await expect(superAdmin, path, 'POST', body, 201);
  assert.equal(started.cookie, undefined);
  assert.equal(started.data.refreshToken, undefined);
  const claims = JSON.parse(Buffer.from(started.data.accessToken.split('.')[1], 'base64url'));
  assert.equal(claims.sub, target.userId);
  assert.equal(claims.imp.act, superAdmin.userId);
  assert.equal(claims.sid, undefined);
  assert.equal(claims.exp - claims.iat, 120);
  const actor = { token: started.data.accessToken };
  const access = await expect(actor, '/me/access');
  assert.equal(access.data.user.id, target.userId);
  assert.equal(access.data.isSuperAdmin, false);
  assert.ok(access.data.permissions.includes('tenant.settings.update'));
  assert.equal(access.data.permissions.includes('tenant.billing.manage'), false);
  const renamed = await expect(actor, '/tenant', 'PATCH', { name: 'Support updated fixture' });
  assert.equal(renamed.data.name, 'Support updated fixture');
  for (const [route, method, payload] of [
    ['/users/profile', 'PATCH', { firstName: 'Denied' }],
    ['/auth/reset-password', 'POST', { token: 'fixture-invalid-token', newPassword: password }],
    ['/auth/switch-tenant', 'POST', { organizationId: other.organizationId }],
    ['/saas/invoice-studio/cancel', 'POST', {}],
  ]) {
    const result = await expect(actor, route, method, payload, 403);
    assert.equal(result.payload.code, 'IMPERSONATION_BLOCKED');
  }
  const refresh = await fetch(`${api}/auth/refresh`, { method: 'POST', headers: {
    Origin: origin, Authorization: `Bearer ${actor.token}`, Cookie: superAdmin.cookie,
  } });
  assert.equal(refresh.status, 403);
  await expect(actor, `${path}/${randomUUID()}/end`, 'POST', {}, 403);
  const event = await prisma.auditLog.findFirstOrThrow({ where: {
    organizationId: target.organizationId, userId: target.userId, action: 'tenant.settings.updated',
  } });
  assert.equal(event.impersonatorUserId, superAdmin.userId);
  const business = await expect(actor, '/invoicing/businesses', 'POST', { name: 'Impersonation fixture', country: 'US' }, 201);
  const productAudit = await prisma.auditLog.findFirstOrThrow({ where: {
    organizationId: target.organizationId, userId: target.userId, resourceId: business.data.id,
  } });
  assert.equal(productAudit.impersonatorUserId, superAdmin.userId);
  const visible = await expect(target, '/tenant/audit-logs?impersonationOnly=true');
  assert.ok(visible.data.items.some(({ actorType, impersonatorUserId }) => actorType === 'SUPER_ADMIN' && impersonatorUserId === superAdmin.userId));
  const list = await expect(superAdmin, `${path}?organizationId=${target.organizationId}&active=true`);
  assert.deepEqual(list.data.items.map(({ id }) => id), [claims.imp.sid]);
  await expect(actor, `${path}/${claims.imp.sid}/end`, 'POST', {}, 201);
  await expect(actor, '/me/access', 'GET', undefined, 401);
  const expiring = await expect(superAdmin, path, 'POST', body, 201);
  await prisma.impersonationSession.update({ where: { id: expiring.data.session.id }, data: { expiresAt: new Date(0) } });
  const elapsed = await expect({ token: expiring.data.accessToken }, '/me/access', 'GET', undefined, 401);
  assert.equal(elapsed.payload.code, 'SESSION_REVOKED');
  await expect(superAdmin, `${path}/${expiring.data.session.id}/end`, 'POST', {}, 201);
});
