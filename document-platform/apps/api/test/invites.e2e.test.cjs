const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { after, before, test } = require('node:test');
const { PrismaClient } = require('@prisma/client');
const { ConfigService } = require('@nestjs/config');
const { AccessService } = require('../dist/access/access.service');
const { AccessCacheService } = require('../dist/access/access-cache.service');
const { CeilingService } = require('../dist/access/ceiling.service');
const { AuditService } = require('../dist/audit/audit.service');
const { FeatureFlagsService } = require('../dist/feature-flags/feature-flags.service');
const { SaasEntitlementsService } = require('../dist/saas-plans/saas-entitlements.service');
const { GrantService } = require('../dist/tenancy/grant.service');
const { InvitesService } = require('../dist/tenancy/invites.service');

const prisma = new PrismaClient();
const config = new ConfigService({ ACCESS_GRANT_CASCADE: 'true', FEATURE_INVOICING: 'true' });
const access = new AccessService(prisma,
  new CeilingService(new FeatureFlagsService(config), new SaasEntitlementsService(prisma), config),
  new AccessCacheService({ isEnabled: () => false }, config));
const audit = new AuditService(prisma);
const grants = new GrantService(prisma, access, audit, config);
const messages = [];
const invites = new InvitesService(prisma, access, grants, audit, {
  assertConfigured() {},
  webUrl: () => 'http://127.0.0.1:5173',
  sendText: async (email, subject, text) => { messages.push({ email, subject, text }); },
}, config);

const shortInvites = new InvitesService(prisma, access, grants, audit, {
  assertConfigured() {},
  webUrl: () => 'http://127.0.0.1:5173',
  sendText: async (email, subject, text) => { messages.push({ email, subject, text }); },
}, new ConfigService({ INVITE_EXPIRY_DAYS: '3' }));

const api = process.env.E2E_API_URL || process.env.API_URL || 'http://localhost:4201/api/v1';
const origin = process.env.E2E_ORIGIN || process.env.ORIGIN || 'http://localhost:5173';
const password = 'Invite-fixture-strong-26!';
let owner;
let ownerToken;
let memberRoleId;

async function call(path, { token, body } = {}) {
  const headers = { Origin: origin };
  if (token) headers.Authorization = `Bearer ${token}`;
  const options = { headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.method = 'POST';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(`${api}${path}`, options);
  const payload = await response.json();
  return { status: response.status, data: payload.data, payload };
}

function deliveredToken(email) {
  const message = messages.findLast((entry) => entry.email === email);
  assert.ok(message, 'invitation email reached the fixture transport');
  const url = /http:\/\/127\.0\.0\.1:5173\/invite\/([\w-]{43})/.exec(message.text);
  assert.ok(url, 'email contains the single-use invitation link');
  return url[1];
}

async function registered(email, inviteToken) {
  const result = await call('/auth/register', { body: { email, password, inviteToken } });
  assert.equal(result.status, 201, JSON.stringify(result.payload));
  return result.data;
}

before(async () => {
  const data = await registered(`invite-owner-${randomUUID()}@fixture.invalid`);
  ownerToken = data.accessToken;
  const claims = JSON.parse(Buffer.from(ownerToken.split('.')[1], 'base64url'));
  owner = await access.resolve(claims.sub, claims.orgId);
  memberRoleId = (await prisma.role.findFirstOrThrow({ where: {
    organizationId: null, scope: 'TENANT', key: 'member', isSystem: true,
  } })).id;
});
after(() => prisma.$disconnect());

test('invites store only a hash, expose a public preview, and rotate on resend or revoke', async () => {
  const email = `invite-preview-${randomUUID()}@fixture.invalid`;
  const created = await invites.create(owner, { email, roleIds: [memberRoleId] });
  const raw = deliveredToken(email);
  const stored = await prisma.organizationInvite.findUniqueOrThrow({ where: { id: created.id } });
  assert.equal(stored.tokenHash, createHash('sha256').update(raw).digest('hex'));
  assert.match(messages.findLast((entry) => entry.email === email).text, /within 7 days/);
  assert.ok(stored.expiresAt > new Date());
  assert.doesNotMatch(JSON.stringify(created), new RegExp(raw));
  const listing = await call('/tenant/invites', { token: ownerToken });
  assert.equal(listing.status, 200);
  assert.doesNotMatch(JSON.stringify(listing.data), /tokenHash/);
  assert.equal((await call(`/invites/${raw}`)).status, 200);
  await invites.resend(owner, created.id);
  const rotated = deliveredToken(email);
  assert.notEqual(rotated, raw);
  assert.equal((await call(`/invites/${raw}`)).status, 404);
  assert.equal((await call(`/invites/${rotated}`)).status, 200);
  await invites.revoke(owner, created.id);
  assert.equal((await call(`/invites/${rotated}`)).status, 404);
});

test('configured lifetime applies to the stored link and email on creation and resend', async () => {
  const email = `invite-expiry-${randomUUID()}@fixture.invalid`;
  const lifetime = 3 * 86_400_000;
  const createdAfter = Date.now();
  const created = await shortInvites.create(owner, { email, roleIds: [memberRoleId] });
  assert.ok(created.expiresAt.getTime() >= createdAfter + lifetime);
  assert.ok(created.expiresAt.getTime() <= Date.now() + lifetime);
  assert.match(messages.findLast((entry) => entry.email === email).text, /within 3 days/);
  const resentAfter = Date.now();
  const resent = await shortInvites.resend(owner, created.id);
  assert.ok(resent.expiresAt.getTime() >= resentAfter + lifetime);
  assert.ok(resent.expiresAt.getTime() <= Date.now() + lifetime);
  assert.match(messages.findLast((entry) => entry.email === email).text, /within 3 days/);
});

test('accept requires the verified invited email and consumes a link only once', async () => {
  const email = `invite-existing-${randomUUID()}@fixture.invalid`;
  const user = await registered(email);
  await invites.create(owner, { email, roleIds: [memberRoleId] });
  const token = deliveredToken(email);
  const path = `/invites/${token}/accept`;
  assert.equal((await call(path, { token: ownerToken, body: {} })).status, 403);
  assert.equal((await call(path, { token: user.accessToken, body: {} })).status, 403);
  await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });
  const attempts = await Promise.all([
    call(path, { token: user.accessToken, body: {} }), call(path, { token: user.accessToken, body: {} }),
  ]);
  assert.deepEqual(attempts.map(({ status }) => status).sort((a, b) => a - b), [201, 404]);
  const accepted = attempts.find(({ status }) => status === 201);
  assert.equal(accepted.data.organizationId, owner.organizationId);
  assert.deepEqual(accepted.data.roleIds, [memberRoleId]);
});

test('registration from a link creates only the invited membership and drops roles the inviter lost', async () => {
  const cap = 'invoice.documents.void';
  const role = await grants.createRole(owner, { name: 'Invited invoice access', permissionKeys: [cap] });
  const inviterRole = await grants.createRole(owner, {
    name: 'Fixture inviter', permissionKeys: [cap, 'tenant.members.invite', 'tenant.members.assign_roles'],
  });
  const inviter = await prisma.user.create({
    data: { email: `inviter-${randomUUID()}@fixture.invalid`, passwordHash: 'no-login-fixture' },
  });
  const membership = await prisma.organizationMember.create({
    data: { organizationId: owner.organizationId, userId: inviter.id,
      memberRoles: { create: { roleId: inviterRole.id } } },
  });
  const email = `invite-register-${randomUUID()}@fixture.invalid`;
  await invites.create(await access.resolve(inviter.id, owner.organizationId), { email, roleIds: [role.id] });
  const raw = deliveredToken(email);
  await grants.replaceOverrides(owner, membership.id, [{ permissionKey: cap, effect: 'DENY' }]);
  const different = await call('/auth/register', { body: {
    email: `invite-wrong-${randomUUID()}@fixture.invalid`, password, inviteToken: raw,
  } });
  assert.equal(different.status, 403);
  const data = await registered(email, raw);
  assert.equal(data.user.defaultOrganizationId, owner.organizationId);
  assert.deepEqual(data.invitation.droppedRoleIds, [role.id]);
  const user = await prisma.user.findUniqueOrThrow({ where: { email }, include: { memberships: { include: { memberRoles: true } } } });
  assert.ok(user.emailVerifiedAt);
  assert.equal(user.memberships.length, 1);
  assert.equal(user.memberships[0].organizationId, owner.organizationId);
  assert.equal(user.memberships[0].memberRoles.length, 0);
  assert.equal(await prisma.organization.count({ where: { ownerUserId: user.id } }), 0);
  assert.equal((await call(`/invites/${raw}`)).status, 404);
  assert.ok(await prisma.auditLog.count({ where: { organizationId: owner.organizationId, action: 'access.invite.accepted' } }) > 0);
});

test('expired invitations stay hidden and malformed registration tokens never create a workspace', async () => {
  const token = randomBytes(32).toString('base64url');
  const email = `invite-expired-${randomUUID()}@fixture.invalid`;
  await prisma.organizationInvite.create({ data: {
    organizationId: owner.organizationId, email, invitedByUserId: owner.userId, roleIds: [memberRoleId],
    tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() - 1),
  } });
  assert.equal((await call(`/invites/${token}`)).status, 404);
  assert.equal((await call('/auth/register', { body: { email, password, inviteToken: token } })).status, 404);
  assert.equal((await call('/auth/register', { body: { email, password, inviteToken: '' } })).status, 400);
  assert.equal(await prisma.user.count({ where: { email } }), 0);
});

test('daily invitation cap counts persisted sends and rejects before delivery', async () => {
  const count = await prisma.auditLog.count({ where: {
    organizationId: owner.organizationId, action: { in: ['access.invite.created', 'access.invite.resent'] },
  } });
  await prisma.auditLog.createMany({ data: Array.from({ length: 50 - count }, () => ({
    organizationId: owner.organizationId, category: 'ACCESS', action: 'access.invite.created',
  })) });
  const delivered = messages.length;
  await assert.rejects(invites.create(owner, { email: `invite-cap-${randomUUID()}@fixture.invalid`, roleIds: [] }),
    (error) => error.getStatus() === 429);
  assert.equal(messages.length, delivered);
});
