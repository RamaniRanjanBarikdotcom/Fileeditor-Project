// Plan §20 security checklist: every HIGH-risk permission route has an allow and a
// deny test (SEC-06), and is_super_admin cannot be set through any API (SEC-05).
// Routes are read from the committed docs/ACCESS_ROUTE_MAP.md, so a new HIGH-risk
// route is covered automatically.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { after, before, test } = require('node:test');
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');
const { ALL_PERMISSIONS } = require('@docconv/app-registry');

const api = process.env.E2E_API_URL || process.env.API_URL || 'http://localhost:4201/api/v1';
const origin = process.env.E2E_ORIGIN || process.env.ORIGIN || 'http://localhost:5173';
const prisma = new PrismaClient();
const password = 'High-risk-fixture-password-54!';
const ACCESS_DENIALS = new Set(['PERMISSION_DENIED', 'APP_DISABLED', 'NOT_IN_TENANT_PLAN', 'IMPERSONATION_BLOCKED']);
const FEATURE_OFF = 'This platform feature is not currently available.';
let owner;
let unprivileged;
let superAdmin;

function highRiskRoutes() {
  const map = readFileSync(resolve(__dirname, '../../../docs/ACCESS_ROUTE_MAP.md'), 'utf8');
  return map.split('\n').flatMap((line) => {
    const match = line.match(/^\| (GET|POST|PUT|PATCH|DELETE) \| `\/api\/v1([^`]+)` \| ([^|]+) \| ([^|]+) \|/);
    if (!match) return [];
    const keys = [...match[4].matchAll(/`([^`]+)`/g)].map(([, key]) => key);
    const high = keys.filter((key) => ALL_PERMISSIONS.get(key)?.risk === 'HIGH');
    if (!high.length) return [];
    assert.match(match[3], /permission \(all\)/, `${match[2]} uses a single-key rule`);
    return [{ method: match[1], template: match[2], key: high[0], scope: ALL_PERMISSIONS.get(high[0]).scope }];
  });
}

function concrete(template) {
  return template.replace(/:productSlug/g, 'invoice-studio').replace(/:appKey/g, 'notes').replace(/:[A-Za-z]+/g, () => randomUUID());
}

async function call(actor, path, method = 'GET', body) {
  const headers = { Origin: origin };
  if (actor) headers.Authorization = `Bearer ${actor.token}`;
  if (method !== 'GET') headers['Content-Type'] = 'application/json';
  const response = await fetch(api + path, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  const text = await response.text();
  let payload = {};
  try { payload = JSON.parse(text); } catch { payload = { text }; }
  return { status: response.status, body: payload };
}

function account(token) {
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
  return { token, userId: claims.sub, organizationId: claims.orgId };
}

async function register(label, extra = {}) {
  const result = await call(null, '/auth/register', 'POST', {
    email: `high-risk-${label}-${randomUUID()}@fixture.invalid`, password, organizationName: `High-risk ${label}`, ...extra,
  });
  return result;
}

before(async () => {
  const [ownerResult, adminResult] = await Promise.all([register('owner'), register('super')]);
  assert.equal(ownerResult.status, 201, JSON.stringify(ownerResult.body));
  owner = account(ownerResult.body.data.accessToken);
  superAdmin = account(adminResult.body.data.accessToken);
  await prisma.user.update({ where: { id: superAdmin.userId }, data: { isSuperAdmin: true, accessVersion: { increment: 1 } } });
  // A member with no roles holds no tenant and no platform permission at all.
  const email = `high-risk-none-${randomUUID()}@fixture.invalid`;
  await prisma.user.create({ data: {
    email, passwordHash: await bcrypt.hash(password, 4),
    memberships: { create: { organizationId: owner.organizationId } },
  } });
  unprivileged = account((await call(null, '/auth/login', 'POST', { email, password })).body.data.accessToken);
  const enabled = await call(superAdmin, `/platform/tenants/${owner.organizationId}/apps/notes`, 'PUT',
    { status: 'ENABLED', reason: 'High-risk route fixture' });
  assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
});

after(() => prisma.$disconnect());

test('every HIGH-risk route denies a caller without the key and admits a caller holding it', async (t) => {
  const routes = highRiskRoutes();
  const keys = new Set(routes.map(({ key }) => key));
  for (const [key, permission] of ALL_PERMISSIONS) {
    if (permission.risk === 'HIGH' && !permission.deprecated && !keys.has(key)) t.diagnostic(`${key}: no HTTP route`);
  }
  assert.ok(routes.length >= 50, `expected the full HIGH-risk route inventory, found ${routes.length}`);
  // The workspace deletion request is the only allowed call with a lasting effect, so it runs last.
  routes.sort((left, right) => Number(left.key === 'tenant.delete') - Number(right.key === 'tenant.delete'));
  const gated = [];
  for (const route of routes) {
    const path = concrete(route.template);
    const label = `${route.method} ${route.template} (${route.key})`;
    const deny = await call(unprivileged, path, route.method);
    const allow = await call(route.scope === 'PLATFORM' ? superAdmin : owner, path, route.method);
    if (deny.status === 404 && deny.body.message === FEATURE_OFF) {
      // A deployment flag switches the route off for everyone before any permission check.
      assert.equal(allow.status, 404, label);
      assert.equal(allow.body.message, FEATURE_OFF, label);
      gated.push(label);
      continue;
    }
    assert.equal(deny.status, 403, `${label} deny: ${JSON.stringify(deny.body)}`);
    assert.equal(deny.body.code, 'PERMISSION_DENIED', label);
    assert.equal(deny.body.permission, route.key, label);
    assert.notEqual(allow.status, 401, `${label} allow: ${JSON.stringify(allow.body)}`);
    assert.ok(!(allow.status === 403 && ACCESS_DENIALS.has(allow.body.code)), `${label} allow: ${JSON.stringify(allow.body)}`);
  }
  for (const label of gated) t.diagnostic(`deployment flag off for every caller: ${label}`);
  const deletion = await prisma.organization.findUniqueOrThrow({ where: { id: owner.organizationId } });
  assert.equal(deletion.status, 'PENDING_DELETION', 'the owner passed the tenant.delete guard');
});

test('no API request can set is_super_admin', async () => {
  const registered = await register('escalate', { isSuperAdmin: true, is_super_admin: true });
  assert.equal(registered.status, 400, JSON.stringify(registered.body));

  const fresh = account((await register('target')).body.data.accessToken);
  for (const [method, path, body] of [
    ['PATCH', '/users/profile', { isSuperAdmin: true }],
    ['PATCH', '/users/profile', { is_super_admin: true }],
    ['PATCH', `/platform/tenants/${fresh.organizationId}`, { name: 'Renamed', isSuperAdmin: true }],
    ['PUT', `/platform/staff/${fresh.userId}/roles`, { roleIds: [], isSuperAdmin: true }],
  ]) {
    const actor = path.startsWith('/platform') ? superAdmin : fresh;
    const result = await call(actor, path, method, body);
    assert.equal(result.status, 400, `${method} ${path}: ${JSON.stringify(result.body)}`);
  }
  const user = await prisma.user.findUniqueOrThrow({ where: { id: fresh.userId } });
  assert.equal(user.isSuperAdmin, false);
  assert.equal((await call(fresh, '/me/access')).body.data.isSuperAdmin, false);
});
