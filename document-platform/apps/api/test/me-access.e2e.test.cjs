const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, before, test } = require('node:test');
const bcrypt = require('bcrypt');
const { PrismaClient } = require('@prisma/client');
const { JwtService } = require('@nestjs/jwt');

const apiUrl = process.env.E2E_API_URL || process.env.API_URL || 'http://localhost:4201/api/v1';
const origin = process.env.ORIGIN || 'http://localhost:5173';
const prisma = new PrismaClient();
const password = 'Fixture-access-pass-40!';
const users = new Map();
let organizationId;

async function call(path, { token, body, method, headers: extraHeaders } = {}) {
  const headers = { Origin: origin, ...extraHeaders };
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${apiUrl}${path}`, {
    method: method ?? (body ? 'POST' : 'GET'), headers, ...(body && { body: JSON.stringify(body) }),
  });
  return { response, data: await response.json() };
}

before(async () => {
  const suffix = randomUUID();
  const owner = await call('/auth/register', {
    body: { email: `owner-${suffix}@fixture.invalid`, password, organizationName: 'Access acceptance' },
  });
  assert.equal(owner.response.status, 201, JSON.stringify(owner.data));
  organizationId = owner.data.data.user.defaultOrganizationId;
  users.set('owner', owner.data.data.accessToken);
  const passwordHash = await bcrypt.hash(password, 4);
  for (const key of ['admin', 'member', 'viewer']) {
    const email = `${key}-${suffix}@fixture.invalid`;
    const role = await prisma.role.findFirstOrThrow({
      where: { key, organizationId: null, scope: 'TENANT', isSystem: true },
      select: { id: true },
    });
    await prisma.user.create({
      data: {
        email, passwordHash,
        memberships: {
          create: {
            organizationId,
            memberRoles: { create: { roleId: role.id } },
          },
        },
      },
    });
    const login = await call('/auth/login', { body: { email, password } });
    assert.equal(login.response.status, 200, JSON.stringify(login.data));
    users.set(key, login.data.data.accessToken);
  }
});
after(() => prisma.$disconnect());

test('access requires an authenticated session', async () => {
  assert.equal((await call('/me/access')).response.status, 401);
  assert.equal((await call('/me/tenants')).response.status, 401);
});

for (const [key, canIssue, canVoid, canManageBlog, canTransfer] of [
  ['owner', true, true, true, true],
  ['admin', true, true, true, false],
  ['member', true, false, false, false],
  ['viewer', false, false, false, false],
]) {
  test(`me/access preserves the ${key} role capabilities`, async () => {
    const requestId = randomUUID();
    const { response, data } = await call('/me/access', {
      token: users.get(key), headers: { 'X-Request-Id': requestId, 'X-Organization-Id': randomUUID() },
    });
    assert.equal(response.status, 200, JSON.stringify(data));
    const access = data.data;
    const claims = JSON.parse(Buffer.from(users.get(key).split('.')[1], 'base64url').toString('utf8'));
    assert.equal(claims.orgId, organizationId);
    assert.equal('permissions' in claims, false);
    assert.equal('platformPermissions' in claims, false);
    assert.equal(access.tenant.id, organizationId);
    assert.deepEqual(access.roles, [key]);
    assert.equal(access.isSuperAdmin, false);
    assert.deepEqual(access.platformPermissions, []);
    assert.ok(access.apps.some((app) => app.key === 'invoice'));
    assert.ok(access.permissions.includes('invoice.documents.read'));
    assert.ok(access.permissions.includes('blog.generate'));
    assert.equal(access.permissions.includes('invoice.documents.issue'), canIssue);
    assert.equal(access.permissions.includes('invoice.documents.void'), canVoid);
    assert.equal(access.permissions.includes('blog.settings.manage'), canManageBlog);
    assert.equal(access.permissions.includes('tenant.ownership.transfer'), canTransfer);
    assert.equal(response.headers.get('x-request-id'), requestId);
    assert.equal(response.headers.get('x-access-version'), `${access.versions.user}.${access.versions.tenant}`);
  });
}

test('me/tenants shows active memberships and tenant status', async () => {
  const { response, data } = await call('/me/tenants', { token: users.get('viewer') });
  assert.equal(response.status, 200, JSON.stringify(data));
  assert.deepEqual(data.data.map(({ id, status }) => ({ id, status })), [{ id: organizationId, status: 'ACTIVE' }]);
});


test('registration and profile updates reject super-admin flags', async () => {
  const register = await call('/auth/register', {
    body: { email: `privilege-${randomUUID()}@fixture.invalid`, password, isSuperAdmin: true },
  });
  assert.equal(register.response.status, 400, JSON.stringify(register.data));
  const update = await call('/users/profile', {
    method: 'PATCH', token: users.get('viewer'), body: { isSuperAdmin: true },
  });
  assert.equal(update.response.status, 400, JSON.stringify(update.data));
  const { response, data } = await call('/me/access', { token: users.get('viewer') });
  assert.equal(response.status, 200, JSON.stringify(data));
  assert.equal(data.data.isSuperAdmin, false);
});

test('conversion and blog quotas follow the platform permission on the existing session', async () => {
  const token = users.get('owner');
  const jwt = new JwtService({ secret: process.env.E2E_API_JWT_SECRET || 'local-development-secret-change-before-production' });
  const claims = jwt.decode(token);
  assert.equal(Object.hasOwn(claims, 'platformRole'), false);
  const userId = claims.sub;
  const permissionKey = 'platform.limits.bypass';
  const quota = async (path, bearer = token) => {
    const { response, data } = await call(path, { token: bearer });
    assert.equal(response.status, 200, JSON.stringify(data));
    return data.data;
  };

  const legacyToken = await jwt.signAsync({ ...claims, platformRole: 'ADMIN' });
  assert.equal((await quota('/tools/quota/anonymous', legacyToken)).unlimited, false);
  assert.equal((await quota('/blog-studio/usage', legacyToken)).unlimited, false);

  const role = await prisma.$transaction(async (tx) => {
    const created = await tx.role.create({
      data: {
        key: `quota-fixture-${randomUUID()}`, name: 'Fixture quota support', scope: 'PLATFORM',
        permissions: { create: { permissionKey } },
        platformAssignments: { create: { userId } },
      },
    });
    await tx.user.update({ where: { id: userId }, data: { accessVersion: { increment: 1 } } });
    return created;
  });
  try {
    assert.equal((await quota('/tools/quota/anonymous')).unlimited, true);
    const usage = await quota('/blog-studio/usage');
    assert.equal(usage.unlimited, true);
    assert.ok(usage.blogLimit > 1);
    const persisted = await prisma.saasUsageWindow.findFirstOrThrow({
      where: { organizationId }, select: { blogLimit: true, creditLimit: true },
    });
    assert.deepEqual(persisted, { blogLimit: 1, creditLimit: 25 });
  } finally {
    await prisma.$transaction([
      prisma.platformRoleAssignment.delete({ where: { userId_roleId: { userId, roleId: role.id } } }),
      prisma.user.update({ where: { id: userId }, data: { accessVersion: { increment: 1 } } }),
    ]);
  }
  assert.equal((await quota('/tools/quota/anonymous')).unlimited, false);
  assert.equal((await quota('/blog-studio/usage')).unlimited, false);
});
