const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, before, test } = require('node:test');
const bcrypt = require('bcrypt');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const api = process.env.E2E_API_URL || process.env.API_URL || 'http://localhost:4201/api/v1';
const origin = process.env.E2E_ORIGIN || process.env.ORIGIN || 'http://localhost:5173';
const password = 'Tenant-fixture-strong-82!';
let owner;
let admin;
let member;
let outsider;
let ownerMembershipId;
let viewerRoleId;
let adminRoleId;

async function call(actor, path, { method, body, headers: extra } = {}) {
  const headers = { Origin: origin, ...extra };
  if (actor) headers.Authorization = `Bearer ${actor.token}`;
  const options = { headers, method };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
    options.method ??= 'POST';
  }
  const response = await fetch(`${api}${path}`, options);
  const payload = response.headers.get('content-type')?.includes('json') ? await response.json() : await response.text();
  return { status: response.status, body: payload, data: payload?.data, response };
}

function principal(token) {
  const { sub, orgId } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
  return { token, userId: sub, organizationId: orgId };
}

async function register(label) {
  const created = await call(null, '/auth/register', { body: {
    email: `${label}-${randomUUID()}@fixture.invalid`, password, organizationName: 'Delegation API fixture',
  } });
  assert.equal(created.status, 201);
  return principal(created.data.accessToken);
}

async function makeMember(roleName) {
  const role = await prisma.role.findFirstOrThrow({ where: {
    organizationId: null, scope: 'TENANT', key: roleName, isSystem: true,
  } });
  const email = `member-${randomUUID()}@fixture.invalid`;
  const user = await prisma.user.create({
    data: { email, passwordHash: await bcrypt.hash(password, 4), emailVerifiedAt: new Date() },
  });
  const membership = await prisma.organizationMember.create({
    data: { organizationId: owner.organizationId, userId: user.id, role: roleName.toUpperCase(),
      memberRoles: { create: { roleId: role.id } } },
  });
  const result = await call(null, '/auth/login', { body: { email, password } });
  assert.equal(result.status, 200);
  return { ...principal(result.data.accessToken), membershipId: membership.id, email };
}

before(async () => {
  owner = await register('tenant-owner');
  outsider = await register('tenant-outsider');
  [admin, member] = await Promise.all([makeMember('admin'), makeMember('member')]);
  ownerMembershipId = (await prisma.organizationMember.findUniqueOrThrow({ where: {
    organizationId_userId: { organizationId: owner.organizationId, userId: owner.userId },
  } })).id;
  adminRoleId = (await prisma.role.findFirstOrThrow({ where: {
    organizationId: null, scope: 'TENANT', isSystem: true, key: 'admin',
  } })).id;
  viewerRoleId = (await prisma.role.findFirstOrThrow({ where: {
    organizationId: null, scope: 'TENANT', isSystem: true, key: 'viewer',
  } })).id;
});
after(() => prisma.$disconnect());

test('tenant reads use the signed workspace and scope direct member IDs', async () => {
  const scoped = await call(owner, '/tenant', { headers: { 'X-Organization-Id': outsider.organizationId } });
  assert.equal(scoped.status, 200, JSON.stringify(scoped.body));
  assert.equal(scoped.data.id, owner.organizationId);
  assert.equal((await call(outsider, `/tenant/members/${member.membershipId}`)).status, 404);
  for (const path of ['/tenant/apps', '/tenant/members', '/tenant/roles', '/tenant/permissions']) {
    assert.equal((await call(owner, path)).status, 200, path);
  }
  const effective = await call(member, `/tenant/members/${member.membershipId}/effective-permissions`);
  assert.equal(effective.status, 200);
  assert.ok(effective.data.permissions.includes('invoice.documents.read'));
  assert.equal('explanation' in effective.data, false);
});

test('delegation rejects unheld permissions, self-assignment and changing someone above you', async () => {
  const override = await call(owner, `/tenant/members/${admin.membershipId}/overrides`, {
    method: 'PUT', body: { items: [{ permissionKey: 'invoice.documents.void', effect: 'DENY' }] },
  });
  assert.equal(override.status, 200, JSON.stringify(override.body));
  const excessive = await call(admin, '/tenant/roles', { body: {
    name: 'Excessive invoice privilege', permissionKeys: ['invoice.documents.void'],
  } });
  assert.equal(excessive.status, 403);
  assert.equal(excessive.body.code, 'PERMISSION_DELEGATION_EXCEEDED');
  assert.deepEqual(excessive.body.missing, ['invoice.documents.void']);
  const own = await call(member, `/tenant/members/${member.membershipId}/roles`, {
    method: 'PUT', body: { roleIds: [adminRoleId] },
  });
  assert.equal(own.status, 403);
  assert.equal(own.body.code, 'SELF_ASSIGNMENT_FORBIDDEN');
  const outranks = await call(admin, `/tenant/members/${ownerMembershipId}/roles`, {
    method: 'PUT', body: { roleIds: [viewerRoleId] },
  });
  assert.equal(outranks.status, 403);
  assert.equal(outranks.body.code, 'TARGET_OUTRANKS_ACTOR');
  const departure = await call(owner, '/tenant/leave', { body: {} });
  assert.equal(departure.status, 409);
  assert.equal(departure.body.code, 'LAST_OWNER');
});

test('tenant role changes persist, appear in the audit log, and remain within team scope', async () => {
  const created = await call(owner, '/tenant/roles', { body: {
    name: 'Read invoices', permissionKeys: ['invoice.documents.read'],
  } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const edit = await call(owner, `/tenant/roles/${created.data.id}`, { method: 'PATCH', body: { name: 'Invoice reader' } });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  const grant = await call(owner, `/tenant/members/${member.membershipId}/roles`, {
    method: 'PUT', body: { roleIds: [created.data.id] },
  });
  assert.equal(grant.status, 200, JSON.stringify(grant.body));
  const log = await call(owner, '/tenant/audit-logs?actionPrefix=access.role.&limit=1');
  assert.equal(log.status, 200);
  assert.equal(log.data.items.length, 1);
  assert.ok(log.data.nextCursor);
  const next = await call(owner, `/tenant/audit-logs?actionPrefix=access.role.&limit=1&cursor=${log.data.nextCursor}`);
  assert.equal(next.status, 200);
  assert.notEqual(log.data.items[0].id, next.data.items[0].id);
  const csv = await call(owner, '/tenant/audit-logs/export?actionPrefix=access.role.');
  assert.equal(csv.status, 200);
  assert.match(csv.response.headers.get('content-type'), /text\/csv/);
  assert.match(csv.body, /access\.role\.edited/);
  const grants = await call(owner, `/tenant/members/${ownerMembershipId}/grants`);
  assert.equal(grants.status, 200);
  assert.ok(grants.data.roles.some(({ roleId }) => roleId === created.data.id));
  const ownActivity = await call(owner, '/me/activity?actionPrefix=access.role.');
  assert.equal(ownActivity.status, 200);
  assert.ok(ownActivity.data.items.every(({ userId }) => userId === owner.userId));
  assert.equal((await call(owner, `/tenant/roles/${created.data.id}`, { method: 'DELETE' })).status, 200);
});

test('tenant settings and member lifecycle are restricted to authorized roles', async () => {
  const renamed = await call(owner, '/tenant', { method: 'PATCH', body: { name: 'Renamed tenant fixture' } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.name, 'Renamed tenant fixture');
  const viewer = await makeMember('viewer');
  const base = `/tenant/members/${viewer.membershipId}`;
  assert.equal((await call(viewer, `${base}/suspend`, { body: {} })).status, 403);
  assert.equal((await call(owner, `${base}/suspend`, { body: {} })).status, 201);
  const suspended = await call(viewer, '/tenant/apps');
  assert.equal(suspended.status, 403);
  assert.equal(suspended.body.code, 'MEMBERSHIP_SUSPENDED');
  assert.equal((await call(owner, `${base}/reactivate`, { body: {} })).status, 201);
  assert.equal((await call(viewer, '/tenant/apps')).status, 200);
  assert.equal((await call(owner, base, { method: 'DELETE' })).status, 200);
  assert.equal((await call(owner, base)).status, 404);
});

test('removing issue permission from a custom grantor role revokes the dependent role through the API', async () => {
  const [grantor, target] = await Promise.all([makeMember('member'), makeMember('viewer')]);
  const create = async (name, permissionKeys) => {
    const result = await call(owner, '/tenant/roles', { body: { name, permissionKeys } });
    assert.equal(result.status, 201);
    return result.data.id;
  };
  const grantorRole = await create('Invoice role administrator', ['invoice.documents.issue', 'tenant.members.assign_roles']);
  const recipientRole = await create('Issue invoices', ['invoice.documents.issue']);
  const setRoles = async (actor, membershipId, roleIds) => {
    const result = await call(actor, `/tenant/members/${membershipId}/roles`, { method: 'PUT', body: { roleIds } });
    assert.equal(result.status, 200, JSON.stringify(result.body));
  };
  await setRoles(owner, grantor.membershipId, [grantorRole]);
  await setRoles(owner, target.membershipId, []);
  await setRoles(grantor, target.membershipId, [recipientRole]);
  const effective = `/tenant/members/${target.membershipId}/effective-permissions`;
  assert.ok((await call(owner, effective)).data.permissions.includes('invoice.documents.issue'));
  const edit = await call(owner, `/tenant/roles/${grantorRole}`, {
    method: 'PATCH', body: { permissionKeys: ['tenant.members.assign_roles'] },
  });
  assert.equal(edit.status, 200);
  const denied = await call(owner, effective);
  assert.equal(denied.data.permissions.includes('invoice.documents.issue'), false);
  const events = await call(owner, '/tenant/audit-logs?actionPrefix=access.role.revoked_by_cascade');
  assert.ok(events.data.items.some(({ beforeJson }) => beforeJson.membershipId === target.membershipId));
});

test('ownership transfer requires the current password and tenant deletion keeps data', async () => {
  const credentials = { membershipId: admin.membershipId, password };
  const wrong = await call(owner, '/tenant/ownership-transfer', { body: { ...credentials, password: 'Wrong-fixture-45!' } });
  assert.equal(wrong.status, 403);
  const transfer = await call(owner, '/tenant/ownership-transfer', { body: credentials });
  assert.equal(transfer.status, 201, JSON.stringify(transfer.body));
  const current = await prisma.organization.findUniqueOrThrow({ where: { id: owner.organizationId } });
  assert.equal(current.ownerUserId, admin.userId);
  const remove = await call(admin, '/tenant/delete-request', { body: {} });
  assert.equal(remove.status, 201);
  assert.equal((await call(admin, '/tenant')).status, 403);
  assert.equal((await prisma.organization.findUniqueOrThrow({
    where: { id: owner.organizationId },
  })).status, 'PENDING_DELETION');
});
