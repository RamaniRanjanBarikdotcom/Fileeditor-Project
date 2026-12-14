const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { Reflector } = require('@nestjs/core');
const { ConfigService } = require('@nestjs/config');
const { AccessService } = require('../dist/access/access.service');
const { PermissionGuard } = require('../dist/access/guards/permission.guard');
const { TenantContextGuard } = require('../dist/access/guards/tenant-context.guard');
const { AUTHENTICATED_PRINCIPAL } = require('../dist/access/guards/access-request');
const { Public, RequirePermission, RequireAnyPermission } = require('../dist/access/decorators');
const { RequestContext } = require('../dist/access/request-context');
const { validateEnvironment } = require('../dist/common/env.validator');

const issue = 'invoice.documents.issue';
const voidInvoice = 'invoice.documents.void';
const context = {
  userId: 'fixture-user', organizationId: 'fixture-org', isSuperAdmin: false, roleKeys: ['member'],
  apps: new Set(['invoice']), ceiling: new Set([issue, voidInvoice]), tenantPermissions: new Set([issue]),
  platformPermissions: new Set(), versions: { user: 1, tenant: 2, manifest: 'fixture' },
};
const errorCode = (code) => (error) => error.getResponse().code === code;

async function fixture({ mode = 'enforce', decorator, access = context, req = {} } = {}, run) {
  const handler = () => undefined;
  if (decorator) decorator({ handler }, 'handler', { value: handler });
  const request = { method: 'POST', route: { path: '/api/v1/fixture/:id' }, get: () => randomUUID(), ...req };
  const response = new Map();
  const reply = { setHeader: (key, value) => response.set(key, value) };
  const execution = {
    getHandler: () => handler,
    getClass: () => class Controller {},
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => reply }),
  };
  const writes = [];
  const audit = { enqueue: (data) => { writes.push(data); } };
  const config = new ConfigService({ ACCESS_ENFORCEMENT: mode });
  const reflector = new Reflector();
  const guard = new PermissionGuard(reflector, config, new AccessService(), {}, audit);
  let result;
  RequestContext.middleware(request, reply, () => {
    RequestContext.get().access = access;
    result = run({ guard, execution, request, response, writes, config, reflector });
  });
  await result;
}

test('enforce denies routes that lack an access rule', () => fixture({}, async ({ guard, execution, writes }) => {
  await assert.rejects(guard.canActivate(execution), errorCode('ROUTE_HAS_NO_ACCESS_RULE'));
  assert.equal(writes.length, 1);
}));

test('shadow reports access denial without changing the response', () => fixture({
  mode: 'shadow', decorator: RequirePermission(voidInvoice),
}, async ({ guard, execution, writes }) => {
  assert.equal(await guard.canActivate(execution), true);
  assert.equal(writes[0].action, 'access.denied');
  assert.equal(writes[0].metadataJson.shadow, true);
  assert.equal(writes[0].metadataJson.path, '/api/v1/fixture/:id');
  assert.equal(writes[0].metadataJson.code, 'PERMISSION_DENIED');
}));

test('off mode bypasses new guards', () => fixture({
  mode: 'off', decorator: RequirePermission(voidInvoice),
}, async ({ guard, execution, writes }) => {
  assert.equal(await guard.canActivate(execution), true);
  assert.equal(writes.length, 0);
}));

test('permission rules honor all versus any and public endpoints', async () => {
  for (const decorator of [Public(), RequirePermission(issue), RequireAnyPermission(issue, voidInvoice)]) {
    await fixture({ decorator }, async ({ guard, execution, writes }) => {
      assert.equal(await guard.canActivate(execution), true);
      assert.equal(writes.length, 0);
    });
  }
  await fixture({ decorator: RequirePermission(issue, voidInvoice) }, async ({ guard, execution }) => {
    await assert.rejects(guard.canActivate(execution), errorCode('PERMISSION_DENIED'));
  });
});

test('tenant guard uses the verified JWT tenant and returns access version', async () => {
  const jwt = { userId: 'fixture-user', orgId: 'fixture-org', isSuperAdmin: false, accessVersion: 1 };
  await fixture({ decorator: RequirePermission(issue), req: {
    [AUTHENTICATED_PRINCIPAL]: jwt,
    headers: { 'x-organization-id': 'another-tenant' },
    params: { organizationId: 'another-tenant' },
    body: { organizationId: 'another-tenant' },
  } }, async ({ execution, response, config, reflector }) => {
    const tenantGuard = new TenantContextGuard(reflector, config, {
      resolve: async (userId, organizationId) => {
        assert.equal(userId, jwt.userId);
        assert.equal(organizationId, jwt.orgId);
        return context;
      },
    });
    assert.equal(await tenantGuard.canActivate(execution), true);
    assert.equal(response.get('X-Access-Version'), '1.2');
    assert.equal(RequestContext.access(), context);
  });
});

test('boot defaults to enforce and rejects non-enforce modes in every environment', () => {
  const env = { DATABASE_URL: 'postgresql://localhost/fixture', REDIS_ENABLED: 'false' };
  assert.throws(() => validateEnvironment({ ...env, ACCESS_ENFORCEMENT: 'invalid' }), /ACCESS_ENFORCEMENT/);
  const { getEnforcement } = require('../dist/access/guards/access-request');
  assert.equal(getEnforcement({ get: (_key, fallback) => fallback }), 'enforce');
  for (const mode of ['off', 'shadow']) {
    for (const NODE_ENV of ['development', 'production', 'test']) {
      assert.throws(() => validateEnvironment({ ...env, NODE_ENV, ACCESS_ENFORCEMENT: mode }), /ACCESS_ENFORCEMENT/);
    }
  }
});

test('boot rejects invalid invitation lifetimes', () => {
  const env = { DATABASE_URL: 'postgresql://localhost/fixture', REDIS_ENABLED: 'false' };
  for (const INVITE_EXPIRY_DAYS of ['-1', '0', '0.5', 'Infinity', '', '100000001']) {
    assert.throws(() => validateEnvironment({ ...env, INVITE_EXPIRY_DAYS }), /INVITE_EXPIRY_DAYS/);
  }
  assert.doesNotThrow(() => validateEnvironment({ ...env, INVITE_EXPIRY_DAYS: '3' }));
  assert.doesNotThrow(() => validateEnvironment(env));
});

test('authentication validation rejects a token issued before revocation', async () => {
  const { AuthService } = require('../dist/auth/auth.service');
  const user = {
    id: 'fixture-user', status: 'ACTIVE', email: 'user@fixture.invalid', platformRole: 'CUSTOMER',
    isSuperAdmin: false, accessVersion: 2, tokensValidAfter: new Date(2_000),
  };
  const auth = new AuthService({ user: { findUnique: async () => user } });
  await assert.rejects(auth.validateUser({ sub: user.id, iat: 1 }), errorCode('SESSION_REVOKED'));
  const principal = await auth.validateUser({ sub: user.id, iat: 3, orgId: 'fixture-org' });
  assert.equal(principal.orgId, 'fixture-org');
  assert.equal(principal.accessVersion, 2);
});

test('impersonation requires an active matching session and a non-staff target', async () => {
  const { AuthService } = require('../dist/auth/auth.service');
  const target = {
    id: 'target', email: 'target@fixture.invalid', status: 'ACTIVE', platformRole: 'CUSTOMER',
    isSuperAdmin: false, accessVersion: 1, tokensValidAfter: null,
  };
  const actor = { ...target, id: 'actor', isSuperAdmin: true };
  const expiresAt = new Date(Date.now() + 60_000);
  let validSession = true;
  let staffAssignments = 0;
  const auth = new AuthService({
    user: { findUnique: async ({ where }) => where.id === 'target' ? target : actor },
    impersonationSession: { findFirst: async ({ where }) => {
      assert.equal(where.id, 'session');
      assert.equal(where.actorUserId, actor.id);
      assert.equal(where.targetUserId, target.id);
      assert.equal(where.organizationId, 'fixture-org');
      assert.equal(where.endedAt, null);
      assert.ok(where.expiresAt.gt instanceof Date);
      return validSession ? { id: 'session', actorUserId: actor.id, expiresAt } : null;
    } },
    platformRoleAssignment: { count: async () => staffAssignments },
  });
  const claims = { sub: target.id, orgId: 'fixture-org', iat: 1, imp: { sid: 'session', act: actor.id } };
  assert.deepEqual((await auth.validateUser(claims)).impersonation, { sessionId: 'session', actorUserId: actor.id, expiresAt });
  staffAssignments = 1;
  await assert.rejects(auth.validateUser(claims), errorCode('SESSION_REVOKED'));
  staffAssignments = 0;
  validSession = false;
  await assert.rejects(auth.validateUser(claims), errorCode('SESSION_REVOKED'));
});
