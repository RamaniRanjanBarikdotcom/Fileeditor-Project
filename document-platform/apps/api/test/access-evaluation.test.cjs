const assert = require('node:assert/strict');
const { test } = require('node:test');
const { MANIFEST_HASH } = require('@docconv/app-registry');
const { AccessService, tenantGrants } = require('../dist/access/access.service');
const { calculateCeiling } = require('../dist/access/ceiling.service');
const { AccessCacheService } = require('../dist/access/access-cache.service');
const { validateEnvironment } = require('../dist/common/env.validator');

const issue = 'invoice.documents.issue';
const voidInvoice = 'invoice.documents.void';
const purchasing = 'invoice.purchases.manage';
const apiKeys = 'tenant.api_keys.manage';
const transfer = 'tenant.ownership.transfer';
const checkout = 'blog.billing.checkout';
const platformRead = 'platform.tenants.read';
const platformWrite = 'platform.tenants.suspend';
const appKeys = new Set(['core', 'invoice']);
const grants = new Set([issue, transfer, voidInvoice]);
const role = (bundle, keys = []) => ({ bundle, permissionKeys: keys });
const allow = (permissionKey) => ({ permissionKey, effect: 'ALLOW' });
const deny = (permissionKey) => ({ permissionKey, effect: 'DENY' });

for (const [title, roles, overrides, expected] of [
  ['no assignments', [], [], []],
  ['owner includes nongrantable access', [role('ALL_IN_CEILING')], [], [issue, transfer, voidInvoice]],
  ['admin excludes nongrantable access', [role('ALL_GRANTABLE_IN_CEILING')], [], [issue, voidInvoice]],
  ['member gets explicit template access', [role('NONE', [issue])], [], [issue]],
  ['viewer with empty template gets no implicit writes', [role('NONE')], [], []],
  ['custom role gets its keys', [role('NONE', [issue, voidInvoice])], [], [issue, voidInvoice]],
  ['multiple roles union their grants', [role('NONE', [issue]), role('NONE', [voidInvoice])], [], [issue, voidInvoice]],
  ['role outside ceiling cannot grant access', [role('NONE', [purchasing])], [], []],
  ['platform key cannot leak into tenant grants', [role('NONE', [platformRead])], [], []],
  ['unknown key cannot leak into tenant grants', [role('NONE', ['unknown'])], [], []],
  ['allow override adds a permission', [], [allow(issue)], [issue]],
  ['deny override removes a permission', [role('NONE', [issue])], [deny(issue)], []],
  ['deny overrides allow', [], [allow(issue), deny(issue)], []],
  ['deny applies to owner bundle', [role('ALL_IN_CEILING')], [deny(voidInvoice)], [issue, transfer]],
  ['tenant ceiling bounds override', [], [allow(purchasing)], []],
  ['denying absent permission is harmless', [role('NONE', [issue])], [deny(voidInvoice)], [issue]],
  ['nongrantable explicit role entry has no effect', [role('NONE', [transfer])], [], []],
  ['nongrantable member allowance has no effect', [], [allow(transfer)], []],
]) {
  test(`tenant grants: ${title}`, () => {
    assert.deepEqual(tenantGrants(grants, roles, overrides), new Set(expected));
  });
}

for (const [title, input, key, expected] of [
  ['allowed app enables ordinary permissions', {}, issue, true],
  ['disabled app excludes all its permissions', { apps: new Set(['core']) }, issue, false],
  ['disabled app cannot be reenabled by permission override', { apps: new Set(['core']), overrides: [allow(issue)] }, issue, false],
  ['tenant denies an enabled permission', { overrides: [deny(issue)] }, issue, false],
  ['platform keys are excluded', {}, platformRead, false],
  ['plan permission is unavailable without feature', {}, purchasing, false],
  ['plan permission enabled by the plan feature', { features: new Map([['invoice', new Set(['purchasing'])]]) }, purchasing, true],
  ['same feature in other app does not enable purchase permission', { features: new Map([['blog', new Set(['purchasing'])]]) }, purchasing, false],
  ['explicit tenant allow overrides the plan ceiling', { overrides: [allow(purchasing)] }, purchasing, true],
  ['core permissions in ceiling include owner-only keys', {}, transfer, true],
  ['API keys are off when deployment flag is off', {}, apiKeys, false],
  ['API key override cannot enable the deployment flag', { overrides: [allow(apiKeys)] }, apiKeys, false],
  ['deployment can make API keys available', { apiKeysEnabled: true }, apiKeys, true],
]) {
  test(`tenant ceiling: ${title}`, () => {
    assert.equal(calculateCeiling({
      apps: appKeys, features: new Map(), overrides: [], apiKeysEnabled: false, ...input,
    }).has(key), expected);
  });
}

const access = new AccessService();
function context(changes = {}) {
  return {
    userId: 'user',
    organizationId: 'tenant',
    isSuperAdmin: false,
    roleKeys: ['member'],
    apps: appKeys,
    ceiling: new Set([issue]),
    tenantPermissions: new Set([issue]),
    platformPermissions: new Set(),
    versions: { user: 1, tenant: 1, manifest: MANIFEST_HASH },
    ...changes,
  };
}

for (const [title, key, ctx, expected] of [
  ['member allowed invoice issue', issue, context(), true],
  ['member denied invoice void', voidInvoice, context(), false],
  ['tenant permission requires tenant', issue, context({ organizationId: null }), false],
  ['member denied platform read', platformRead, context(), false],
  ['support can read but not suspend', platformWrite, context({ platformPermissions: new Set([platformRead]) }), false],
  ['support can read without a tenant', platformRead, context({ organizationId: null, platformPermissions: new Set([platformRead]) }), true],
  ['super admin bypasses platform assignments', platformWrite, context({ isSuperAdmin: true }), true],
  ['super admin cannot use disabled app', issue, context({ isSuperAdmin: true, apps: new Set(['core']) }), false],
  ['super admin bypasses tenant permission list', voidInvoice, context({ isSuperAdmin: true }), true],
  ['super admin respects the API key flag', apiKeys, context({ isSuperAdmin: true, apiKeysEnabled: false }), false],
  ['super admin may manage enabled API keys', apiKeys, context({ isSuperAdmin: true, apiKeysEnabled: true }), true],
  ['suspended membership cannot use prior permissions', issue, context({ memberStatus: 'SUSPENDED' }), false],
  ['suspended tenant blocks invoice actions', issue, context({ tenantStatus: 'SUSPENDED' }), false],
  ['suspended tenant leaves billing readable', 'tenant.billing.read', context({
    tenantStatus: 'SUSPENDED', tenantPermissions: new Set(['tenant.billing.read']),
  }), true],
  ['impersonation blocks sensitive action', checkout, context({
    apps: new Set(['blog']), tenantPermissions: new Set([checkout]), impersonation: { sessionId: 'session', actorUserId: 'actor' },
  }), false],
  ['impersonation can use target permissions', issue, context({ impersonation: { sessionId: 'session', actorUserId: 'actor' } }), true],
  ['system context is restricted to tenant actions', platformRead, context({ actorType: 'SYSTEM' }), false],
]) {
  test(`permission check: ${title}`, () => assert.equal(access.can(key, ctx), expected));
}

test('unknown permission throws even without a request context', () => {
  assert.throws(() => access.can('invoice.documents.typo'), /unknown permission/i);
});

test('denial reasons distinguish app, plan, and permission gates', () => {
  assert.equal(access.reasonFor(context({ apps: new Set() }), [issue]), 'APP_DISABLED');
  assert.equal(access.reasonFor(context(), [purchasing]), 'NOT_IN_TENANT_PLAN');
  assert.equal(access.reasonFor(context(), [voidInvoice]), 'PERMISSION_DENIED');
  assert.throws(() => access.assert(voidInvoice, context()), (error) => error.getResponse().code === 'PERMISSION_DENIED');
});

test('cache key includes both versions, manifest and flags', () => {
  const first = AccessCacheService.key('u', 'org', 1, 1, MANIFEST_HASH, 'flags');
  for (const args of [
    ['other', 'org', 1, 1, MANIFEST_HASH, 'flags'], ['u', 'other', 1, 1, MANIFEST_HASH, 'flags'],
    ['u', 'org', 2, 1, MANIFEST_HASH, 'flags'], ['u', 'org', 1, 2, MANIFEST_HASH, 'flags'],
    ['u', 'org', 1, 1, 'new-manifest', 'flags'], ['u', 'org', 1, 1, MANIFEST_HASH, 'new-flags'],
  ]) assert.notEqual(first, AccessCacheService.key(...args));
});

test('redis cache serializes sets and clamps TTL to the first expiry', async () => {
  let data;
  const redis = {
    isEnabled: () => true,
    set: async (_key, value, ttl) => { data = { value, ttl }; },
    get: async () => data?.value,
  };
  const cache = new AccessCacheService(redis, { get: () => '300' });
  await cache.set('cache', context(), Date.now() + 5_900);
  assert.equal(data.ttl, 5);
  assert.deepEqual(await cache.get('cache'), context());
});

test('expired entries are never returned and LRU evicts the least-recently used entry', async () => {
  const cache = new AccessCacheService({ isEnabled: () => false }, { get: () => '300' });
  await cache.set('expired', context(), Date.now() - 1);
  assert.equal(await cache.get('expired'), undefined);
  for (let index = 0; index < 5_000; index += 1) {
    await cache.set(String(index), context());
  }
  assert.ok(await cache.get('0'));
  await cache.set('new', context());
  assert.equal(await cache.get('1'), undefined);
  assert.ok(await cache.get('0'));
});

test('default access denies known actions without a request context', () => {
  assert.equal(access.can(issue), false);
  assert.equal(access.isSuperAdmin(), false);
  assert.throws(() => access.assert(issue), (error) => error.getResponse().code === 'AUTH_REQUIRED');
});


test('boot configuration rejects malformed access cache TTLs', () => {
  const env = { DATABASE_URL: 'postgresql://localhost/fixture', REDIS_ENABLED: 'false' };
  assert.doesNotThrow(() => validateEnvironment({ ...env, ACCESS_CACHE_TTL_SECONDS: '120' }));
  for (const value of ['0', '-1', '0.5', 'not-a-number']) {
    assert.throws(() => validateEnvironment({ ...env, ACCESS_CACHE_TTL_SECONDS: value }), /ACCESS_CACHE_TTL_SECONDS/);
  }
});
