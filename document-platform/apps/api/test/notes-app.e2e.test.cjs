// ACC-802: the Team Notes proof app works end to end through the generic access
// framework (menus come from the manifest; permissions, roles, audit and tenant
// enable/disable are exercised here) without any change to the access core.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { after, before, test } = require('node:test');
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');

const api = process.env.E2E_API_URL || process.env.API_URL || 'http://localhost:4201/api/v1';
const origin = process.env.E2E_ORIGIN || process.env.ORIGIN || 'http://localhost:5173';
const prisma = new PrismaClient();
const password = 'Notes-fixture-password-54!';
let owner;
let other;
let superAdmin;
let member;
let viewer;
let ownerNote;

async function call(actor, path, method = 'GET', body) {
  const headers = { Origin: origin };
  if (actor) headers.Authorization = `Bearer ${actor.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(api + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}

async function expect(actor, path, method, body, status = 200) {
  const result = await call(actor, path, method, body);
  assert.equal(result.status, status, `${method ?? 'GET'} ${path}: ${JSON.stringify(result.body)}`);
  return result.body;
}

function account(token) {
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
  return { token, userId: claims.sub, organizationId: claims.orgId };
}

async function register(label) {
  const { data } = await expect(null, '/auth/register', 'POST', {
    email: `notes-${label}-${randomUUID()}@fixture.invalid`, password, organizationName: `Notes ${label} fixture`,
  }, 201);
  return account(data.accessToken);
}

async function addMember(organizationId, key, passwordHash) {
  const email = `notes-${key}-${randomUUID()}@fixture.invalid`;
  const role = await prisma.role.findFirstOrThrow({ where: { key, organizationId: null, scope: 'TENANT', isSystem: true } });
  await prisma.user.create({ data: {
    email, passwordHash,
    memberships: { create: { organizationId, memberRoles: { create: { roleId: role.id } } } },
  } });
  const { data } = await expect(null, '/auth/login', 'POST', { email, password });
  const actor = account(data.accessToken);
  const membership = await prisma.organizationMember.findUniqueOrThrow({
    where: { organizationId_userId: { organizationId, userId: actor.userId } },
  });
  return { ...actor, membershipId: membership.id };
}

async function setApp(organizationId, status, reason) {
  await expect(superAdmin, `/platform/tenants/${organizationId}/apps/notes`, 'PUT', { status, reason });
}

async function denied(actor, path, method, body, code, permission) {
  const result = await call(actor, path, method, body);
  assert.equal(result.status, 403, `${method ?? 'GET'} ${path}: ${JSON.stringify(result.body)}`);
  assert.equal(result.body.code, code);
  if (permission) assert.equal(result.body.permission, permission);
}

before(async () => {
  [owner, other, superAdmin] = await Promise.all(['owner', 'other', 'super'].map(register));
  await prisma.user.update({ where: { id: superAdmin.userId }, data: { isSuperAdmin: true, accessVersion: { increment: 1 } } });
  const passwordHash = await bcrypt.hash(password, 4);
  [member, viewer] = await Promise.all(['member', 'viewer'].map((key) => addMember(owner.organizationId, key, passwordHash)));
});

after(() => prisma.$disconnect());

test('the app is listed in the catalog and off for new workspaces until a platform admin enables it', async () => {
  const { data: apps } = await expect(superAdmin, '/platform/apps');
  const notes = apps.find((app) => app.key === 'notes');
  assert.ok(notes, 'catalog sync registered the notes app');
  assert.equal(notes.defaultEnabled, false);
  const { data: permissions } = await expect(superAdmin, '/platform/permissions');
  assert.deepEqual(
    permissions.filter(({ key }) => key.startsWith('notes.')).map(({ key }) => key).sort(),
    ['notes.notes.delete', 'notes.notes.manage', 'notes.notes.read'],
  );

  await denied(owner, '/notes', 'GET', undefined, 'APP_DISABLED');
  const access = await expect(owner, '/me/access');
  assert.ok(!access.data.apps.some(({ key }) => key === 'notes'));
  assert.ok(!access.data.permissions.includes('notes.notes.read'));

  await Promise.all([owner.organizationId, other.organizationId].map((id) => setApp(id, 'ENABLED', 'ACC-802 proof')));
  const enabled = await expect(member, '/me/access');
  assert.ok(enabled.data.apps.some(({ key }) => key === 'notes'));
  assert.ok(enabled.data.permissions.includes('notes.notes.manage'));
  assert.ok(!enabled.data.permissions.includes('notes.notes.delete'));
});

test('template defaults apply: members write, viewers read, only bundles hold the HIGH-risk delete', async () => {
  ownerNote = (await expect(owner, '/notes', 'POST', { title: 'Owner agenda', body: 'Plan the release.' }, 201)).data;
  const memberNote = (await expect(member, '/notes', 'POST', { title: 'Member note' }, 201)).data;
  await expect(member, `/notes/${memberNote.id}`, 'PATCH', { body: 'Edited by the member.' });

  const listed = await expect(viewer, '/notes');
  assert.deepEqual(new Set(listed.data.map(({ id }) => id)), new Set([ownerNote.id, memberNote.id]));
  await expect(viewer, `/notes/${ownerNote.id}`);
  await denied(viewer, '/notes', 'POST', { title: 'Viewer note' }, 'PERMISSION_DENIED', 'notes.notes.manage');
  await denied(viewer, `/notes/${ownerNote.id}`, 'PATCH', { title: 'Viewer edit' }, 'PERMISSION_DENIED', 'notes.notes.manage');

  await denied(member, `/notes/${memberNote.id}`, 'DELETE', undefined, 'PERMISSION_DENIED', 'notes.notes.delete');
  await expect(owner, `/notes/${memberNote.id}`, 'DELETE');
  await expect(owner, `/notes/${memberNote.id}`, 'GET', undefined, 404);
});

test('a custom role delegates the HIGH-risk delete permission to a member', async () => {
  const keep = (await expect(member, '/notes', 'POST', { title: 'Delete me with a role' }, 201)).data;
  const role = (await expect(owner, '/tenant/roles', 'POST', {
    name: `Notes moderator ${randomUUID().slice(0, 8)}`, permissionKeys: ['notes.notes.read', 'notes.notes.delete'],
  }, 201)).data;
  const memberRole = await prisma.role.findFirstOrThrow({ where: { key: 'member', organizationId: null, scope: 'TENANT' } });
  await expect(owner, `/tenant/members/${member.membershipId}/roles`, 'PUT', { roleIds: [memberRole.id, role.id] });
  await expect(member, `/notes/${keep.id}`, 'DELETE');
  await expect(owner, `/tenant/members/${member.membershipId}/roles`, 'PUT', { roleIds: [memberRole.id] });
});

test('notes are tenant-isolated: another workspace gets 404 for every id-based route', async () => {
  const path = `/notes/${ownerNote.id}`;
  await expect(other, path, 'GET', undefined, 404);
  await expect(other, path, 'PATCH', { title: 'Cross-tenant edit' }, 404);
  await expect(other, path, 'DELETE', undefined, 404);
  assert.ok(!(await expect(other, '/notes')).data.some(({ id }) => id === ownerNote.id));
  assert.equal((await expect(owner, path)).data.title, 'Owner agenda');
});

test('mutations and denials are audited in the tenant log', async () => {
  let rows = [];
  for (let attempt = 0; attempt < 20 && rows.length < 2; attempt += 1) {
    rows = await prisma.auditLog.findMany({ where: {
      organizationId: owner.organizationId, appKey: 'notes',
      OR: [{ category: 'ACTIVITY', action: 'notes.notes.manage' }, { category: 'DENIED', permissionKey: 'notes.notes.delete' }],
    } });
    if (rows.length < 2) await sleep(250);
  }
  assert.ok(rows.some((row) => row.category === 'ACTIVITY' && row.userId === owner.userId), 'owner write audited');
  assert.ok(rows.some((row) => row.category === 'DENIED' && row.userId === member.userId), 'member denial audited');
  const { data } = await expect(owner, '/tenant/audit-logs?appKey=notes');
  assert.ok(data.items.some((row) => row.action === 'notes.notes.manage'));
});

test('disabling the app blocks it on the next request and re-enabling restores data and grants', async () => {
  await setApp(owner.organizationId, 'DISABLED', 'ACC-802 disable');
  await denied(member, '/notes', 'GET', undefined, 'APP_DISABLED');
  await denied(owner, `/notes/${ownerNote.id}`, 'GET', undefined, 'APP_DISABLED');
  await setApp(owner.organizationId, 'ENABLED', 'ACC-802 restore');
  assert.equal((await expect(member, `/notes/${ownerNote.id}`)).data.title, 'Owner agenda');
  await expect(member, '/notes', 'POST', { title: 'Back again' }, 201);
});
